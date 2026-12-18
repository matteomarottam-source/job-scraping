"""FastAPI server for the local dashboard.

    uv run jobhunt            # opens http://127.0.0.1:8765

Listens on localhost only. Requests that change something must carry the X-Jobhunt header and a
localhost Host, so a web page open in another tab cannot drive the app (CSRF / DNS rebinding).
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import threading
import webbrowser
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import Body, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from markdown_it import MarkdownIt

from ..jobs import db
from ..jobs.cli import application_dir, job_markdown
from ..jobs.score import assess
from .tasks import ROOT, TaskRunner

STATIC = Path(__file__).parent / "static"
DEFAULT_DB = ROOT / "data" / "jobs.db"
APPS_DIR = ROOT / "output" / "candidature"
PDF_FILES = {"cv": "_CV.pdf", "letter": "_Cover_Letter.pdf"}
TEXT_FILES = ("report", "answers", "outreach")
WEEKLY_TARGET = (15, 20)
PIPELINE = ("shortlisted", "prepared", "applied", "interview", "offer", "rejected")

_md = MarkdownIt("commonmark", {"html": False, "linkify": False}).enable("table")


def create_app(db_path: Path = DEFAULT_DB, runner: TaskRunner | None = None, apps_dir: Path = APPS_DIR) -> FastAPI:
    app = FastAPI(title="jobhunt", docs_url=None, redoc_url=None)
    app.state.runner = runner or TaskRunner()

    def conn():
        return db.connect(db_path)

    @app.middleware("http")
    async def local_only(request: Request, call_next):
        host = (request.headers.get("host") or "").split(":")[0]
        if host not in ("127.0.0.1", "localhost", "testserver"):
            return JSONResponse({"detail": "solo locale"}, status_code=403)
        if request.method not in ("GET", "HEAD") and request.headers.get("x-jobhunt") != "1":
            return JSONResponse({"detail": "header mancante"}, status_code=403)
        return await call_next(request)

    # ---------------------------------------------------------------- helpers
    def package_dir(job_id: int) -> Path | None:
        hits = sorted(apps_dir.glob(f"{job_id}_*"))
        return hits[0] if hits else None

    def package_files(d: Path | None) -> dict:
        if d is None:
            return {}
        files = {}
        for key, suffix in PDF_FILES.items():
            pdf = next(iter(sorted(d.glob(f"*{suffix}"))), None)
            if pdf:
                files[key] = pdf.name
        for key in TEXT_FILES:
            if (d / f"{key}.md").exists():
                files[key] = f"{key}.md"
        return files

    def row_or_404(c, job_id: int):
        r = c.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
        if r is None:
            raise HTTPException(404, f"nessuna offerta con id {job_id}")
        return r

    def summary(r) -> dict:
        locs = json.loads(r["locations"] or "[]")
        return {
            "id": r["id"], "title": r["title"], "company": r["company"], "score": r["score"],
            "level": r["level"], "track": r["track"], "tier": r["tier"],
            "countries": json.loads(r["countries"] or "[]"), "location": locs[0] if locs else "",
            "posted_at": r["posted_at"], "status": r["status"], "flags": json.loads(r["flags"] or "[]"),
            "source": r["source"], "active": bool(r["active"]), "category": r["company_category"],
            "has_description": bool(r["description"]), "first_seen": r["first_seen"],
        }

    # ---------------------------------------------------------------- pages
    @app.get("/", include_in_schema=False)
    def index():
        return FileResponse(STATIC / "index.html")

    app.mount("/static", StaticFiles(directory=STATIC), name="static")

    # ---------------------------------------------------------------- API
    @app.get("/api/meta")
    def meta():
        return {"statuses": db.STATUSES, "pipeline": PIPELINE, "claude": bool(shutil.which("claude")),
                "weekly_target": WEEKLY_TARGET}

    @app.get("/api/stats")
    def stats():
        c = conn()
        by_status = {s: 0 for s in db.STATUSES}
        for r in c.execute("SELECT status, COUNT(*) n FROM jobs WHERE keep=1 AND active=1 GROUP BY status"):
            by_status[r["status"]] = r["n"]
        week_ago = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat(timespec="seconds")
        applied_week = c.execute("SELECT COUNT(DISTINCT job_id) FROM events WHERE status='applied' AND at>=?",
                                 (week_ago,)).fetchone()[0]
        last = c.execute("SELECT * FROM runs ORDER BY id DESC LIMIT 1").fetchone()
        top = c.execute("SELECT COUNT(*) FROM jobs WHERE keep=1 AND active=1 AND status='new' AND score>=70").fetchone()[0]
        return {
            "by_status": by_status, "applied_week": applied_week, "weekly_target": WEEKLY_TARGET,
            "new_top": top,
            "last_run": dict(last) if last else None,
            "total": sum(by_status.values()),
        }

    @app.get("/api/jobs")
    def jobs(q: str = "", status: str = "new", min_score: int = 0, track: str = "", tier: str = "",
             level: str = "", closed: bool = False, sort: str = "score", limit: int = 100, offset: int = 0):
        where, params = ["keep=1"], []
        if status == "pipeline":
            where.append(f"status IN ({','.join('?' * len(PIPELINE))})")
            params += PIPELINE
        elif status != "all":
            where.append("status=?")
            params.append(status)
        if not closed:
            where.append("active=1")
        if min_score:
            where.append("score>=?")
            params.append(min_score)
        for col, val in (("track", track), ("tier", tier), ("level", level)):
            if val:
                where.append(f"{col}=?")
                params.append(val)
        if q.strip():
            for word in q.split():
                where.append("(title LIKE ? OR company LIKE ? OR locations LIKE ?)")
                params += [f"%{word}%"] * 3
        order = {"score": "score DESC, posted_at DESC", "recent": "first_seen DESC, score DESC",
                 "posted": "posted_at DESC, score DESC", "company": "company COLLATE NOCASE, score DESC"}.get(sort)
        if order is None:
            raise HTTPException(400, "ordinamento non valido")
        c = conn()
        sql_where = " AND ".join(where)
        total = c.execute(f"SELECT COUNT(*) FROM jobs WHERE {sql_where}", params).fetchone()[0]
        rows = c.execute(f"SELECT * FROM jobs WHERE {sql_where} ORDER BY {order} LIMIT ? OFFSET ?",
                         [*params, min(limit, 500), offset]).fetchall()
        items = []
        for r in rows:
            item = summary(r)
            item["has_package"] = package_dir(r["id"]) is not None
            items.append(item)
        return {"total": total, "items": items}

    @app.get("/api/jobs/{job_id}")
    def job(job_id: int):
        c = conn()
        r = row_or_404(c, job_id)
        d = package_dir(job_id)
        events = [dict(e) for e in c.execute("SELECT status, at FROM events WHERE job_id=? ORDER BY at", (job_id,))]
        return summary(r) | {
            "url": r["url"], "apply_url": r["apply_url"], "locations": json.loads(r["locations"] or "[]"),
            "description": r["description"] or "", "reasons": json.loads(r["reasons"] or "[]"),
            "rejected": r["rejected"], "notes": r["notes"] or "", "department": r["department"],
            "package": {"dir": str(d) if d else None, "files": package_files(d)}, "events": events,
            "tailor_running": bool(app.state.runner.running("tailor", job_id)),
        }

    @app.patch("/api/jobs/{job_id}")
    def update(job_id: int, body: dict = Body(...)):
        status, notes = body.get("status"), body.get("notes")
        if status is not None and status not in db.STATUSES:
            raise HTTPException(400, "stato non valido")
        if not db.set_status(conn(), job_id, status, notes):
            raise HTTPException(404, "offerta non trovata")
        return job(job_id)

    @app.put("/api/jobs/{job_id}/description")
    def set_description(job_id: int, body: dict = Body(...)):
        text = str(body.get("text") or "").strip()
        if len(text) < 80:
            raise HTTPException(400, "incolla il testo completo dell'annuncio")
        c = conn()
        r = row_or_404(c, job_id)
        j = db.row_to_job(r)
        j.description = text
        db.upsert(c, j, assess(j), r["last_seen"])
        c.commit()
        d = package_dir(job_id)
        if d is not None:  # keep job.md in step for /tailor
            (d / "job.md").write_text(job_markdown(row_or_404(c, job_id)), encoding="utf-8")
        return job(job_id)

    @app.get("/api/jobs/{job_id}/package/{name}")
    def package_text(job_id: int, name: str):
        if name not in TEXT_FILES:
            raise HTTPException(404)
        d = package_dir(job_id)
        path = d / f"{name}.md" if d else None
        if path is None or not path.exists():
            raise HTTPException(404, "file non ancora generato")
        text = path.read_text(encoding="utf-8")
        return {"name": name, "html": _md.render(text), "sections": split_sections(text)}

    @app.get("/api/jobs/{job_id}/file/{kind}")
    def package_pdf(job_id: int, kind: str):
        d = package_dir(job_id)
        name = package_files(d).get(kind) if kind in PDF_FILES else None
        if not name:
            raise HTTPException(404, "PDF non ancora generato")
        return FileResponse(d / name, media_type="application/pdf",
                            headers={"Content-Disposition": f'inline; filename="{name}"'})

    @app.post("/api/jobs/{job_id}/open-folder")
    def open_folder(job_id: int):
        d = package_dir(job_id)
        if d is None:
            raise HTTPException(404, "nessuna cartella")
        opener = "open" if sys.platform == "darwin" else "xdg-open"
        subprocess.Popen([opener, str(d)])
        return {"ok": True}

    @app.post("/api/jobs/{job_id}/tailor")
    def tailor(job_id: int):
        r = row_or_404(conn(), job_id)
        if not r["description"]:
            raise HTTPException(400, "manca la descrizione: incollala prima di preparare il pacchetto")
        if not shutil.which("claude"):
            raise HTTPException(400, "Claude Code non trovato: installa la CLI 'claude'")
        busy = app.state.runner.running("tailor")
        if busy:
            raise HTTPException(409, f"è già in corso: {busy.label}")
        return app.state.runner.start_tailor(job_id).public()

    @app.post("/api/collect")
    def collect(body: dict = Body(default={})):
        if app.state.runner.running("collect"):
            raise HTTPException(409, "una raccolta è già in corso")
        only = body.get("only") if isinstance(body, dict) else None
        if only not in (None, "ats", "jobspy"):
            raise HTTPException(400, "valore non valido")
        return app.state.runner.start_collect(only).public()

    @app.get("/api/tasks")
    def tasks():
        return app.state.runner.list()

    @app.get("/api/tasks/{task_id}")
    def task(task_id: str):
        t = app.state.runner.tasks.get(task_id)
        if t is None:
            raise HTTPException(404)
        return t.public(with_log=True)

    return app


def split_sections(text: str) -> list[dict]:
    """'## Title' blocks of answers.md / outreach.md, so each answer gets its own copy button.

    Lines starting with '>' are notes for the user (shown, never copied). Paragraphs wrapped over
    several lines are joined, so the copied text has no line breaks in the middle of sentences.
    """
    out: list[dict] = []
    title, body, notes = None, [], []

    def flush():
        if title is not None:
            out.append({"title": title, "text": unwrap(body), "note": " ".join(notes)})

    for line in text.splitlines():
        m = re.match(r"^##\s+(.*)", line)
        if m:
            flush()
            title, body, notes = m.group(1).strip(), [], []
        elif title is not None and line.lstrip().startswith(">"):
            notes.append(line.lstrip()[1:].strip())
        elif title is not None:
            body.append(line)
    flush()
    return out


def unwrap(lines: list[str]) -> str:
    paras: list[str] = []
    cur: list[str] = []
    for line in lines + [""]:
        stripped = line.strip()
        is_item = bool(re.match(r"^([-*]|\d+\.)\s", stripped))
        if not stripped or is_item:
            if cur:
                paras.append(" ".join(cur))
                cur = []
            if is_item:
                paras.append(stripped)
            elif paras and paras[-1] != "":
                paras.append("")
        else:
            if paras and re.match(r"^([-*]|\d+\.)\s", paras[-1]) and not cur and line.startswith(" "):
                paras[-1] += " " + stripped     # continuation of a list item
            else:
                cur.append(stripped)
    text = "\n".join(paras).strip()
    return re.sub(r"\n(?=[-*] )", "\n", re.sub(r"\n{2,}", "\n\n", text))


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="jobhunt", description="Dashboard locale delle candidature")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--db", type=Path, default=DEFAULT_DB)
    p.add_argument("--no-browser", action="store_true")
    args = p.parse_args(argv)
    import uvicorn

    url = f"http://127.0.0.1:{args.port}"
    print(f"Dashboard: {url}  (Ctrl+C per chiudere)")
    if not args.no_browser:
        threading.Timer(1.0, webbrowser.open, args=(url,)).start()
    uvicorn.run(create_app(args.db), host="127.0.0.1", port=args.port, log_level="warning")
    return 0


if __name__ == "__main__":
    sys.exit(main())
