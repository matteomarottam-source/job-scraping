"""SQLite storage (data/jobs.db). One row per posting, deduplicated across sources."""

from __future__ import annotations

import json
import re
import sqlite3
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .models import Job
from .score import Assessment

STATUSES = ("new", "shortlisted", "prepared", "applied", "interview", "offer", "rejected", "ignored")

SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY,
    source TEXT NOT NULL,
    source_id TEXT NOT NULL,
    company TEXT NOT NULL,
    company_category TEXT,   -- company type from companies.yaml (ai_lab, scaleup...) or a dedicated search
    sector TEXT,             -- industry, see sectors.py
    title TEXT NOT NULL,
    url TEXT,
    apply_url TEXT,
    locations TEXT,          -- JSON list
    near TEXT,               -- JSON list: the user's places whose search found it
    countries TEXT,          -- JSON list of ISO-2
    tier TEXT,
    remote INTEGER,
    description TEXT,
    department TEXT,
    employment_type TEXT,
    level_hint TEXT,
    level TEXT,
    track TEXT,
    posted_at TEXT,
    score INTEGER,
    keep INTEGER,
    rejected TEXT,
    reasons TEXT,            -- JSON list
    flags TEXT,              -- JSON list
    dup_key TEXT,
    status TEXT NOT NULL DEFAULT 'new',
    notes TEXT,
    first_seen TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    UNIQUE(source, source_id)
);
CREATE INDEX IF NOT EXISTS jobs_dup ON jobs(dup_key);
CREATE INDEX IF NOT EXISTS jobs_score ON jobs(keep, score);
CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY,
    started TEXT, finished TEXT, scope TEXT,
    fetched INTEGER, kept INTEGER, new INTEGER, errors TEXT
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS events (       -- status history, for the weekly application count
    id INTEGER PRIMARY KEY,
    job_id INTEGER NOT NULL REFERENCES jobs(id),
    status TEXT NOT NULL,
    at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_status ON events(status, at);
"""


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _norm(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    text = re.sub(r"\(.*?\)|\b(m|f|w|d|x|div|all genders)\b/?", " ", text)
    text = re.sub(r"\b(gmbh|inc|ltd|sas|s\.?a\.?|ag|bv|plc|llc|se)\b", " ", text)
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def dup_key(job: Job, countries: list[str]) -> str:
    return f"{_norm(job.company)}|{_norm(job.title)}|{countries[0] if countries else ''}"


def connect(path: Path) -> sqlite3.Connection:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA)
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(jobs)")}
    if "sector" not in cols:  # databases created before sectors existed
        conn.execute("ALTER TABLE jobs ADD COLUMN sector TEXT")
    if "near" not in cols:  # databases created before places existed
        conn.execute("ALTER TABLE jobs ADD COLUMN near TEXT")
    conn.execute("CREATE INDEX IF NOT EXISTS jobs_sector ON jobs(sector)")
    return conn


def upsert(conn: sqlite3.Connection, job: Job, a: Assessment, seen_at: str | None = None) -> str:
    """Insert or refresh a posting. Returns 'new', 'updated' or 'duplicate'."""
    seen_at = seen_at or now_iso()
    key = dup_key(job, a.countries)
    row = conn.execute("SELECT id, near FROM jobs WHERE source=? AND source_id=?", (job.source, job.source_id)).fetchone()
    # a posting found near a place once stays near it, whatever search finds it next
    near = list(dict.fromkeys([*json.loads(row["near"] or "[]"), *job.near])) if row else list(job.near)
    if row is None and job.source.startswith(("jobspy", "bundesagentur")):
        # the same posting from a company's own ATS (or another board) wins
        if conn.execute("SELECT 1 FROM jobs WHERE dup_key=? AND source!=?", (key, job.source)).fetchone():
            return "duplicate"
    values = dict(
        company=job.company, company_category=job.company_category, sector=a.sector, title=job.title, url=job.url,
        apply_url=job.apply_url, locations=json.dumps(job.locations, ensure_ascii=False),
        near=json.dumps(near, ensure_ascii=False),
        countries=json.dumps(a.countries), tier=a.tier,
        remote=None if job.remote is None else int(job.remote), description=job.description,
        department=job.department, employment_type=job.employment_type, level_hint=job.level_hint,
        level=a.level, track=a.track, posted_at=job.posted_at, score=a.score, keep=int(a.keep),
        rejected=a.rejected, reasons=json.dumps(a.reasons, ensure_ascii=False),
        flags=json.dumps(a.flags, ensure_ascii=False), dup_key=key, last_seen=seen_at, active=1,
    )
    if row is None:
        values.update(source=job.source, source_id=job.source_id, first_seen=seen_at)
        cols = ", ".join(values)
        conn.execute(f"INSERT INTO jobs ({cols}) VALUES ({', '.join('?' * len(values))})", list(values.values()))
        return "new"
    sets = ", ".join(f"{k}=?" for k in values)
    conn.execute(f"UPDATE jobs SET {sets} WHERE id=?", [*values.values(), row["id"]])
    return "updated"


def set_status(conn: sqlite3.Connection, job_id: int, status: str | None = None,
               notes: str | None = None) -> bool:
    """Change status and/or notes; every status change is logged in `events`."""
    if status is not None and status not in STATUSES:
        raise ValueError(f"unknown status {status!r}")
    row = conn.execute("SELECT status FROM jobs WHERE id=?", (job_id,)).fetchone()
    if row is None:
        return False
    if status is not None and status != row["status"]:
        conn.execute("UPDATE jobs SET status=? WHERE id=?", (status, job_id))
        conn.execute("INSERT INTO events (job_id, status, at) VALUES (?, ?, ?)", (job_id, status, now_iso()))
    if notes is not None:
        conn.execute("UPDATE jobs SET notes=? WHERE id=?", (notes, job_id))
    conn.commit()
    return True


def mark_closed(conn: sqlite3.Connection, source: str, company: str, still_open: set[str]) -> int:
    """Postings of a fully fetched board that disappeared are closed (kept for history)."""
    rows = conn.execute("SELECT id, source_id FROM jobs WHERE source=? AND company=? AND active=1",
                        (source, company)).fetchall()
    gone = [r["id"] for r in rows if r["source_id"] not in still_open]
    conn.executemany("UPDATE jobs SET active=0 WHERE id=?", [(i,) for i in gone])
    return len(gone)


def close_unseen(conn: sqlite3.Connection, source_prefix: str, days: int, now: str | None = None) -> int:
    """Postings found by searches (no full board to compare with) are closed when no search has found
    them for `days` days. Returns how many."""
    now_dt = datetime.strptime(now or now_iso(), "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    cutoff = (now_dt - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")
    cur = conn.execute("UPDATE jobs SET active=0 WHERE active=1 AND (source=? OR source LIKE ?) AND last_seen < ?",
                       (source_prefix, f"{source_prefix}:%", cutoff))
    return cur.rowcount


def row_to_job(r: sqlite3.Row) -> Job:
    return Job(
        source=r["source"], source_id=r["source_id"], company=r["company"], title=r["title"], url=r["url"] or "",
        locations=json.loads(r["locations"] or "[]"), countries=json.loads(r["countries"] or "[]"),
        remote=None if r["remote"] is None else bool(r["remote"]), description=r["description"] or "",
        department=r["department"] or "", employment_type=r["employment_type"] or "",
        level_hint=r["level_hint"] or "", posted_at=r["posted_at"] or "", apply_url=r["apply_url"] or "",
        company_category=r["company_category"] or "", near=json.loads(r["near"] or "[]") if "near" in r.keys() else [],
    )


def get_meta(conn: sqlite3.Connection, key: str, default: str = "") -> str:
    row = conn.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    return row["value"] if row else default


def set_meta(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute("INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                 (key, value))
