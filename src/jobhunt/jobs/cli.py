"""Collect, score and browse job postings.

    uv run jobhunt-jobs collect                 # company ATS boards + JobSpy rotation
    uv run jobhunt-jobs collect --only ats      # only the companies in config/companies.yaml
    uv run jobhunt-jobs collect --everyone      # for jobhunt web: every role and sector, nobody's settings
    uv run jobhunt-jobs list                    # best open matches, not yet handled
    uv run jobhunt-jobs show 42                 # full posting, score reasons and flags
    uv run jobhunt-jobs set 42 shortlisted      # new|shortlisted|prepared|applied|interview|offer|rejected|ignored
    uv run jobhunt-jobs prepare 42              # application folder with job.md (used by /tailor)
    pbpaste | uv run jobhunt-jobs describe 42   # save a description copied from the posting
    uv run jobhunt-jobs discover helsing deepl  # which public ATS board a company uses
    uv run jobhunt-jobs rescore                 # after changing the scoring rules
    uv run jobhunt-jobs export jobs.csv
    uv run jobhunt-jobs web-export              # open postings as static files for jobhunt web
    uv run jobhunt-jobs where                   # where the user's data lives (JSON)
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
import textwrap
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import yaml

from .. import paths
from .. import prefs as prefs_mod
from ..prefs import TRACKS, Prefs, Sectors
from ..prefs import load as load_prefs
from . import db
from .companies import SEARCHED, Company, load_companies
from .http import FetchError
from .score import assess, title_gate
from .sectors import SECTORS
from .sources import bundesagentur
from .sources.ats import FETCHERS, probe
from .sources.jobspy_source import build_queries, build_sector_queries, run_queries, search_config

DEFAULT_DB = paths.db_path()
DEFAULT_COMPANIES = paths.config_file("companies.yaml")
DEFAULT_SEARCH = paths.config_file("search.yaml")


def _fetch_board(c: Company, gate, known: dict, countries: set[str]):
    extra = {"known": known.get(c.ats, {}), "countries": countries} if c.ats in SEARCHED else {}
    try:
        return c, list(FETCHERS[c.ats](c, gate, **extra)), None
    except FetchError as e:
        return c, [], str(e)
    except Exception as e:  # a malformed board must not stop the run
        return c, [], f"{type(e).__name__}: {e}"


def everyone_prefs() -> Prefs:
    """The night collection of jobhunt web serves everyone: every role track passes the title check
    and every sector gets its searches. Nobody's settings.json is read: each browser scores the
    postings with its own preferences afterwards."""
    return Prefs(roles=list(TRACKS), sectors=Sectors(love=list(SECTORS), like=[]))


def cmd_collect(args) -> int:
    if args.everyone:
        prefs_mod.use(everyone_prefs())
    conn = db.connect(args.db)
    started = db.now_iso()
    stats = {"fetched": 0, "kept": 0, "new": 0}
    errors: list[str] = []
    new_ids: list[int] = []

    def gate(title: str, level_hint: str = "") -> bool:
        return title_gate(title, level_hint, any_rank=args.everyone)

    def store(job) -> None:
        stats["fetched"] += 1
        if not job.title or not gate(job.title, job.level_hint):
            return
        old = conn.execute("SELECT near FROM jobs WHERE source=? AND source_id=?", (job.source, job.source_id)).fetchone()
        if old and old["near"]:  # found near one of the user's places by an earlier search
            job.near = list(dict.fromkeys([*json.loads(old["near"]), *job.near]))
        a = assess(job)
        outcome = db.upsert(conn, job, a, started)
        if a.keep:
            stats["kept"] += 1
            if outcome == "new":
                stats["new"] += 1
                new_ids.append(conn.execute("SELECT id FROM jobs WHERE source=? AND source_id=?",
                                            (job.source, job.source_id)).fetchone()["id"])

    p = load_prefs()
    roles = [r for r in p.roles if r in TRACKS] if p.roles else list(TRACKS)
    if args.only in (None, "ats") and not args.company and not roles:
        # the company boards are engineering, tech and business firms: for other jobs they only cost time
        print("Bacheche aziendali saltate: sono aziende tecniche e business, i tuoi ruoli cercano altro.")
    elif args.only in (None, "ats"):
        companies = load_companies(args.companies)
        if args.company:
            companies = [c for c in companies if args.company.lower() in c.name.lower()]
        print(f"Bacheche aziendali: {len(companies)}")
        countries = {*p.countries.first, p.countries.home, *(pl.country for pl in p.places)} - {""}
        known: dict[str, dict] = {ats: {} for ats in SEARCHED}  # what the database has: not fetched again
        for r in conn.execute(f"SELECT * FROM jobs WHERE source IN ({','.join('?' * len(SEARCHED))})", SEARCHED):
            known[r["source"]][r["source_id"]] = db.row_to_job(r)

        def fetch(c: Company):
            return _fetch_board(c, gate, known, countries)

        # One request a second to each host, whatever the threads. All the SmartRecruiters companies share
        # one host, with many requests each: in a pool of their own they do not hold up the others.
        with ThreadPoolExecutor(max_workers=2) as slow, ThreadPoolExecutor(max_workers=12) as ex:
            for done in as_completed([(slow if c.ats == "smartrecruiters" else ex).submit(fetch, c) for c in companies]):
                c, jobs, err = done.result()
                if err:
                    errors.append(f"{c.name} ({c.ats}/{c.token}): {err}")
                    print(f"  ! {c.name}: {err}")
                    continue
                for job in jobs:
                    store(job)
                if c.ats not in SEARCHED:
                    db.mark_closed(conn, c.ats, c.name, {j.source_id for j in jobs})
                conn.commit()

    search_yaml = yaml.safe_load(Path(args.search).read_text(encoding="utf-8")) or {}
    if args.only in (None, "jobspy"):
        cfg = search_yaml.get("jobspy", {})
        cfg = search_config(cfg, load_prefs())
        rotations = [("generiche", build_queries(cfg), args.jobspy_queries or cfg.get("queries_per_run", 10),
                      "jobspy_offset"),
                     ("dei settori che ami", build_sector_queries(cfg),
                      (cfg.get("sectors") or {}).get("per_run", 4), "jobspy_sector_offset")]
        for label, queries, per_run, meta_key in rotations:
            if not queries or not per_run:
                continue
            n = min(per_run, len(queries))
            start = int(db.get_meta(conn, meta_key, "0")) % len(queries)
            batch = [queries[(start + i) % len(queries)] for i in range(n)]
            print(f"JobSpy, ricerche {label}: {start + 1}-{start + n} di {len(queries)} (a rotazione)")
            try:
                for job in run_queries(batch, cfg):
                    store(job)
                conn.commit()
            except RuntimeError as e:
                errors.append(str(e))
                print(f"  ! {e}")
                break
            db.set_meta(conn, meta_key, str((start + n) % len(queries)))

    germany = "DE" in {*p.countries.first, p.countries.home, *(pl.country for pl in p.places)}
    if args.only in (None, "bundesagentur") and roles and germany and "bundesagentur" in search_yaml:
        print(f"Bundesagentur (Germania): ricerche per {len(roles)} ruoli")

        def stored(refnr: str) -> str:
            row = conn.execute("SELECT description FROM jobs WHERE source=? AND source_id=?",
                               (bundesagentur.SOURCE, refnr)).fetchone()
            return row["description"] if row and row["description"] else ""

        try:
            for job in bundesagentur.run(search_yaml["bundesagentur"], roles, gate, stored):
                store(job)
            conn.commit()
        except RuntimeError as e:
            errors.append(str(e))
            print(f"  ! {e}")

    for prefix, days in (search_yaml.get("close_unseen_days") or {}).items():
        if n := db.close_unseen(conn, prefix, days, started):
            print(f"Chiusi {n} annunci di {prefix} che nessuna ricerca ritrova da {days} giorni.")

    conn.execute("INSERT INTO runs(started, finished, scope, fetched, kept, new, errors) VALUES(?,?,?,?,?,?,?)",
                 (started, db.now_iso(), args.only or "all", stats["fetched"], stats["kept"], stats["new"],
                  json.dumps(errors, ensure_ascii=False)))
    conn.commit()
    print(f"\nLetti {stats['fetched']} annunci, {stats['kept']} pertinenti, {stats['new']} nuovi"
          + (f", {len(errors)} errori" if errors else "") + ".")
    if new_ids:
        rows = conn.execute(f"SELECT * FROM jobs WHERE id IN ({','.join('?' * len(new_ids))}) "
                            "ORDER BY score DESC LIMIT 20", new_ids).fetchall()
        print("\nMigliori nuovi:")
        _print_table(rows)
    return 0


def _print_table(rows) -> None:
    if not rows:
        print("  (nessun annuncio)")
        return
    for r in rows:
        countries = ",".join(json.loads(r["countries"] or "[]")[:3]) or "?"
        flags = json.loads(r["flags"] or "[]")
        title = textwrap.shorten(r["title"], 52, placeholder="…")
        company = textwrap.shorten(r["company"], 20, placeholder="…")
        print(f"{r['id']:>5}  {r['score']:>3}  {r['level'][:5]:<5} {r['track']:<10} {r['tier']:<2} "
              f"{countries:<9} {company:<20} {title}")
        if flags:
            print(f"{'':>17}⚑ {'; '.join(flags)}")


def cmd_list(args) -> int:
    conn = db.connect(args.db)
    where, params = ["keep=1", "score>=?"], [args.min_score]
    if not args.closed:
        where.append("active=1")
    if args.status != "all":
        where.append("status=?"); params.append(args.status)
    for col, val in (("track", args.track), ("level", args.level), ("tier", args.tier)):
        if val:
            where.append(f"{col}=?"); params.append(val)
    if args.company:
        where.append("company LIKE ?"); params.append(f"%{args.company}%")
    rows = conn.execute(f"SELECT * FROM jobs WHERE {' AND '.join(where)} "
                        "ORDER BY score DESC, posted_at DESC LIMIT ?", [*params, args.limit]).fetchall()
    total = conn.execute(f"SELECT COUNT(*) FROM jobs WHERE {' AND '.join(where)}", params).fetchone()[0]
    print(f"{'id':>5}  {'pt':>3}  livel tipo       zona paesi     azienda              titolo")
    _print_table(rows)
    print(f"\n{len(rows)} di {total} annunci (filtri: stato={args.status}, punteggio>={args.min_score})")
    return 0


def cmd_show(args) -> int:
    conn = db.connect(args.db)
    r = conn.execute("SELECT * FROM jobs WHERE id=?", (args.id,)).fetchone()
    if r is None:
        print(f"Nessun annuncio con id {args.id}", file=sys.stderr)
        return 1
    print(f"#{r['id']}  {r['title']} — {r['company']}")
    print(f"Fonte: {r['source']} · pubblicato {r['posted_at'] or '?'} · stato {r['status']}"
          + ("" if r["active"] else " · CHIUSO"))
    print(f"Sedi: {'; '.join(json.loads(r['locations'] or '[]')) or '?'}  (zona {r['tier']})")
    print(f"Link: {r['url']}")
    if r["apply_url"] and r["apply_url"] != r["url"]:
        print(f"Candidatura: {r['apply_url']}")
    print(f"\nPunteggio {r['score']} ({r['level']}, {r['track']})" + (f" — scartato: {r['rejected']}" if r["rejected"] else ""))
    for reason in json.loads(r["reasons"] or "[]"):
        print(f"  {reason}")
    flags = json.loads(r["flags"] or "[]")
    if flags:
        print("Attenzione: " + "; ".join(flags))
    if r["notes"]:
        print(f"Note: {r['notes']}")
    desc = r["description"] or "(descrizione non disponibile: apri il link)"
    print("\n" + (desc if args.full else textwrap.shorten(desc.replace("\n", " "), 1500, placeholder=" … [--full]")))
    return 0


def cmd_set(args) -> int:
    conn = db.connect(args.db)
    if not db.set_status(conn, args.id, args.status, args.note):
        print(f"Nessun annuncio con id {args.id}", file=sys.stderr)
        return 1
    print(f"#{args.id} → {args.status}")
    return 0


def _slug(text: str, width: int = 40) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "-", text).strip("-")[:width].strip("-") or "x"


def application_dir(r) -> Path:
    return paths.output_dir() / "candidature" / f"{r['id']}_{_slug(r['company'], 25)}_{_slug(r['title'])}"


def job_markdown(r) -> str:
    """The posting as the /tailor skill reads it."""
    locs = "; ".join(json.loads(r["locations"] or "[]")) or "?"
    lines = [
        f"# {r['title']} — {r['company']}", "",
        f"- id: {r['id']}",
        f"- fonte: {r['source']} · pubblicato: {r['posted_at'] or '?'} · settore: {SECTORS.get(r['sector'] or '', '?')}",
        f"- sedi: {locs} (zona {r['tier']}, paesi {', '.join(json.loads(r['countries'] or '[]')) or '?'})",
        f"- link: {r['url']}",
    ]
    if r["apply_url"] and r["apply_url"] != r["url"]:
        lines.append(f"- candidatura: {r['apply_url']}")
    lines += [f"- punteggio: {r['score']} ({r['level']}, {r['track']})", ""]
    lines += ["## Motivi del punteggio", *[f"- {x}" for x in json.loads(r["reasons"] or "[]")], ""]
    flags = json.loads(r["flags"] or "[]")
    if flags:
        lines += ["## Attenzione", *[f"- {x}" for x in flags], ""]
    lines += ["## Descrizione", "", r["description"] or
              "DESCRIZIONE ASSENTE: incolla qui il testo dell'annuncio preso dal link."]
    return "\n".join(lines) + "\n"


def cmd_prepare(args) -> int:
    conn = db.connect(args.db)
    r = conn.execute("SELECT * FROM jobs WHERE id=?", (args.id,)).fetchone()
    if r is None:
        print(f"Nessun annuncio con id {args.id}", file=sys.stderr)
        return 1
    out = application_dir(r)
    out.mkdir(parents=True, exist_ok=True)
    job_md = out / "job.md"
    if job_md.exists() and not args.force:
        print(f"{job_md} esiste già (uso quello; --force per riscriverlo)", file=sys.stderr)
    else:
        job_md.write_text(job_markdown(r), encoding="utf-8")
    if not r["description"]:
        print("ATTENZIONE: annuncio senza descrizione: va incollata in job.md", file=sys.stderr)
    print(out)
    return 0


def cmd_describe(args) -> int:
    """Save a pasted description (stdin), rescore the posting and refresh its job.md."""
    text = sys.stdin.read().strip()
    if len(text) < 80:
        print("Testo troppo corto: incolla l'annuncio completo", file=sys.stderr)
        return 2
    conn = db.connect(args.db)
    r = conn.execute("SELECT * FROM jobs WHERE id=?", (args.id,)).fetchone()
    if r is None:
        print(f"Nessun annuncio con id {args.id}", file=sys.stderr)
        return 1
    job = db.row_to_job(r)
    job.description = text
    db.upsert(conn, job, assess(job), r["last_seen"])
    conn.commit()
    r = conn.execute("SELECT * FROM jobs WHERE id=?", (args.id,)).fetchone()
    job_md = application_dir(r) / "job.md"
    if job_md.parent.exists():
        job_md.write_text(job_markdown(r), encoding="utf-8")
    print(f"#{args.id}: descrizione salvata, punteggio {r['score']}")
    return 0


def cmd_rescore(args) -> int:
    conn = db.connect(args.db)
    # the company type may have changed in companies.yaml since the posting was stored
    types = {c.name: c.category for c in load_companies(DEFAULT_COMPANIES)}
    n = 0
    for r in conn.execute("SELECT * FROM jobs").fetchall():
        job = db.row_to_job(r)
        if not job.source.startswith("jobspy") and job.company in types:
            job.company_category = types[job.company]
        db.upsert(conn, job, assess(job), r["last_seen"])
        n += 1
    conn.commit()
    print(f"Ricalcolati {n} annunci.")
    for r in conn.execute("SELECT sector, COUNT(*) n FROM jobs WHERE keep=1 AND active=1 GROUP BY 1 ORDER BY 2 DESC"):
        print(f"  {SECTORS.get(r['sector'] or '', r['sector']):<26} {r['n']}")
    return 0


def cmd_discover(args) -> int:
    for slug in args.slugs:
        hits = probe(slug)
        if not hits:
            print(f"{slug}: nessuna bacheca pubblica trovata (prova altre grafie, o lascia fare a JobSpy)")
        for ats, region, n in hits:
            extra = f"\n    region: {region}" if region else ""
            print(f"{slug}: {ats}{' (EU)' if region else ''}, {n} annunci aperti → in companies.yaml:\n"
                  f"  - name: {slug}\n    ats: {ats}\n    token: {slug}{extra}\n    category: ")
    return 0


def cmd_export(args) -> int:
    conn = db.connect(args.db)
    rows = conn.execute("SELECT id, score, status, level, track, tier, countries, company, title, url, "
                        "posted_at, flags FROM jobs WHERE keep=1 AND active=1 ORDER BY score DESC").fetchall()
    with open(args.path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(rows[0].keys() if rows else [])
        w.writerows([tuple(r) for r in rows])
    print(f"{len(rows)} annunci → {args.path}")
    return 0


def cmd_web_export(args) -> int:
    """Static files for jobhunt web. Read-only: the database is opened so that it cannot be changed."""
    import sqlite3

    from .webexport import export
    if not Path(args.db).exists():
        print(f"Database non trovato: {args.db} (usa --db o JOBHUNT_HOME)", file=sys.stderr)
        return 1
    conn = sqlite3.connect(f"file:{Path(args.db).resolve()}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        s = export(conn, args.out)
    finally:
        conn.close()
    print(f"{s['count']} annunci aperti ({s['with_description']} con descrizione) -> {args.out}\n"
          f"  index.json {s['index_bytes'] / 1e3:.0f} kB, jobs/ {s['jobs_bytes'] / 1e6:.1f} MB, "
          f"ultima raccolta {s['updated'] or 'mai'}")
    return 0


def cmd_where(args) -> int:
    """Where the app and the user's data live, for the dashboard and the agent skills."""
    print(json.dumps({"app": str(paths.APP), "home": str(paths.home()), "db": str(args.db),
                      "settings": str(paths.settings_path()), "master": str(paths.master_path()),
                      "output": str(paths.output_dir()), "has_master": paths.master_path().exists()},
                     ensure_ascii=False, indent=2))
    return 0


def cmd_prefs(args) -> int:
    """The user's preferences with every default filled in, and the choices the Settings page offers."""
    from ..prefs import LANGUAGES
    raw = {}
    try:
        raw = json.loads(paths.settings_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    print(json.dumps({"prefs": load_prefs().to_dict(), "saved_by_user": bool(isinstance(raw, dict) and raw.get("saved_by_user")),
                      "tracks": TRACKS, "sectors": SECTORS, "languages": LANGUAGES}, ensure_ascii=False))
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="jobhunt-jobs", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--db", type=Path, default=DEFAULT_DB)
    sub = p.add_subparsers(dest="command", required=True)

    sub.add_parser("where", help="where the user's data lives").set_defaults(func=cmd_where)
    sub.add_parser("prefs", help="the user's preferences, as JSON").set_defaults(func=cmd_prefs)

    c = sub.add_parser("collect", help="fetch new postings")
    c.add_argument("--only", choices=["ats", "jobspy", "bundesagentur"])
    c.add_argument("--company", help="only companies whose name contains this")
    c.add_argument("--companies", type=Path, default=DEFAULT_COMPANIES)
    c.add_argument("--search", type=Path, default=DEFAULT_SEARCH)
    c.add_argument("--jobspy-queries", type=int, help="override queries_per_run")
    c.add_argument("--everyone", action="store_true",
                   help="for jobhunt web: every role track and sector search, ignore settings.json")
    c.set_defaults(func=cmd_collect)

    ls = sub.add_parser("list", help="show the best matches")
    ls.add_argument("--min-score", type=int, default=50)
    ls.add_argument("--status", default="new", choices=[*db.STATUSES, "all"])
    ls.add_argument("--track", choices=list(TRACKS))
    ls.add_argument("--level", choices=["internship", "graduate", "unknown"])
    ls.add_argument("--tier", choices=["A", "B", "C", "IT", "?"])
    ls.add_argument("--company")
    ls.add_argument("--limit", type=int, default=30)
    ls.add_argument("--closed", action="store_true", help="include postings no longer online")
    ls.set_defaults(func=cmd_list)

    s = sub.add_parser("show", help="one posting in full")
    s.add_argument("id", type=int)
    s.add_argument("--full", action="store_true")
    s.set_defaults(func=cmd_show)

    st = sub.add_parser("set", help="change the status of a posting")
    st.add_argument("id", type=int)
    st.add_argument("status", choices=db.STATUSES)
    st.add_argument("--note")
    st.set_defaults(func=cmd_set)

    pr = sub.add_parser("prepare", help="create the application folder for /tailor")
    pr.add_argument("id", type=int)
    pr.add_argument("--force", action="store_true", help="rewrite job.md even if it exists")
    pr.set_defaults(func=cmd_prepare)

    ds = sub.add_parser("describe", help="save a pasted description read from stdin")
    ds.add_argument("id", type=int)
    ds.set_defaults(func=cmd_describe)

    sub.add_parser("rescore", help="recompute scores").set_defaults(func=cmd_rescore)

    d = sub.add_parser("discover", help="find a company's public ATS board")
    d.add_argument("slugs", nargs="+")
    d.set_defaults(func=cmd_discover)

    e = sub.add_parser("export", help="CSV of open relevant postings")
    e.add_argument("path", type=Path)
    e.set_defaults(func=cmd_export)

    w = sub.add_parser("web-export", help="open postings as static files for jobhunt web")
    w.add_argument("--out", type=Path, default=paths.output_dir() / "web",
                   help="folder to (re)write: index.json and jobs/<id>.json")
    w.set_defaults(func=cmd_web_export)

    args = p.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
