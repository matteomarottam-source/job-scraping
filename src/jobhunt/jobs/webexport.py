"""Open postings as static files for jobhunt web.

    OUT/index.json         every open posting, without the description: what the list needs
    OUT/jobs/<id>.json     one posting in full, loaded only when it is opened

Only what the posting itself says goes out, never what belongs to the user who collected it: no
status, notes or history, no score (each browser computes its own from `facts` and its own
preferences, see score.score_facts). The files are written to a temporary folder and swapped in at
the end, so a failed export never leaves half the files behind.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import sqlite3
import tempfile
from dataclasses import asdict
from pathlib import Path

from .. import prefs
from . import db
from .score import SKILL_VOCAB, extract_facts
from .sectors import SECTORS

SCHEMA = 1  # bump when the files change shape, so the web app can tell

SUMMARY_KEYS = ("id", "title", "company", "source", "location", "postedAt", "firstSeen", "hasDescription", "facts")
DETAIL_KEYS = ("id", "title", "company", "source", "url", "applyUrl", "locations", "department", "employmentType",
               "description")


def stable_id(source: str, source_id: str) -> str:
    """Same posting, same id on every night (the database row number is not: it differs per database).
    Hex only, so it is always a safe file name whatever the job board sent."""
    return hashlib.sha256(f"{source}\x1f{source_id}".encode()).hexdigest()[:12]


def _dump(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def build(conn: sqlite3.Connection) -> tuple[dict, dict[str, dict]]:
    """The index and the per-posting files, in memory."""
    summaries, details = [], {}
    for r in conn.execute("SELECT * FROM jobs WHERE active=1 ORDER BY source, source_id"):
        job = db.row_to_job(r)
        jid = stable_id(job.source, job.source_id)
        if jid in details:
            raise RuntimeError(f"due annunci con lo stesso id {jid}: {job.source} {job.source_id}")
        summaries.append({
            "id": jid, "title": job.title, "company": job.company, "source": job.source,
            "location": job.locations[0] if job.locations else "", "postedAt": job.posted_at or None,
            "firstSeen": r["first_seen"], "hasDescription": bool(job.description.strip()),
            "facts": asdict(extract_facts(job)),
        })
        details[jid] = {
            "id": jid, "title": job.title, "company": job.company, "source": job.source, "url": job.url,
            "applyUrl": job.apply_url, "locations": job.locations, "department": job.department,
            "employmentType": job.employment_type, "description": job.description,
        }
    last = conn.execute("SELECT MAX(finished) FROM runs").fetchone()[0]
    # What the settings page offers (tracks, languages, the skills spotted at night) and the starting
    # preferences of someone who has not saved their own yet.
    index = {"schema": SCHEMA, "updated": last, "count": len(summaries), "sectors": SECTORS,
             "skills": SKILL_VOCAB, "tracks": prefs.TRACKS, "languages": prefs.LANGUAGES,
             "defaults": prefs.Prefs().to_dict(), "jobs": summaries}
    return index, details


def export(conn: sqlite3.Connection, out: Path) -> dict:
    """Write OUT (replacing it whole). Returns counts and sizes for the log."""
    index, details = build(conn)
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix=f".{out.name}-", dir=out.parent))
    try:
        (tmp / "jobs").mkdir()
        index_text = _dump(index)
        (tmp / "index.json").write_text(index_text, encoding="utf-8")
        jobs_bytes = 0
        for jid, detail in details.items():
            text = _dump(detail)
            (tmp / "jobs" / f"{jid}.json").write_text(text, encoding="utf-8")
            jobs_bytes += len(text.encode())
        old = out.with_name(f".{out.name}-old")
        if old.exists():
            shutil.rmtree(old)
        if out.exists():
            out.rename(old)
        tmp.rename(out)
        shutil.rmtree(old, ignore_errors=True)
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    return {"count": index["count"], "with_description": sum(j["hasDescription"] for j in index["jobs"]),
            "index_bytes": len(index_text.encode()), "jobs_bytes": jobs_bytes, "updated": index["updated"]}
