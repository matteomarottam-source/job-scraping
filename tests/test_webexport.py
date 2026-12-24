"""jobhunt web: facts/score split and the static export."""

import json
import sqlite3
from dataclasses import asdict
from datetime import date

import pytest

from conftest import AI_PROFILE
from jobhunt import prefs
from jobhunt.jobs import cli, db
from jobhunt.jobs.models import Job
from jobhunt.jobs.score import SKILL_VOCAB, Facts, assess, extract_facts, score_facts
from jobhunt.jobs.webexport import DETAIL_KEYS, SUMMARY_KEYS, export, stable_id

TODAY = date(2026, 12, 18)

FRIEND = prefs.from_dict({
    "roles": ["engineering", "consulting", "operations"], "languages": ["en", "it", "de"], "enrolled": True,
    "start_year": 2026, "duration_months": 3, "countries": {"first": ["DE", "CH"], "also": ["US"], "home": "IT"},
    "sectors": {"love": ["aerospace"], "like": ["energy"]}, "skills": ["matlab", "python"],
})

POSTINGS = [
    ("AI Engineer Intern", "Python, LLM, RAG, evaluation. 6 months, starting March 2027.", ["Berlin, Germany"]),
    ("Senior ML Engineer", "", ["Paris"]),
    ("Machine Learning Intern", "You must be currently enrolled. 3+ years of experience required. "
     "Fluent German is required. We do not offer visa sponsorship.", ["London, UK"]),
    ("Machine Learning Engineer", "Ideal for recent graduates. Python.", ["Remote - EMEA"]),
    ("Data Science Intern", "", ["Milan, Italy"]),
    ("Mechanical Engineering Intern", "CAD, MATLAB. Summer internship 2026, 3 months. Fluent Portuguese.", ["Munich"]),
    ("Praktikum KI", "Wir suchen dich für unser Team und die Entwicklung von KI mit Python. " * 6, ["Zürich"]),
    ("Strategy Consultant Graduate", "PhD candidate required. Unpaid. 2 years of experience.", ["New York, NY"]),
    ("Werkstudent Data Analytics", "SQL, pandas, a/b test. Native Spanish speaker.", ["Hamburg"]),
]


def job(title, desc="", locs=("Berlin, Germany",), **kw):
    return Job(source=kw.pop("source", "greenhouse"), source_id=kw.pop("source_id", title), company="Acme",
               title=title, url="https://x", locations=list(locs), description=desc,
               posted_at=kw.pop("posted_at", "2026-06-10"), **kw)


@pytest.mark.parametrize("p", [prefs.from_dict(AI_PROFILE), FRIEND], ids=["default", "friend"])
@pytest.mark.parametrize("title, desc, locs", POSTINGS)
def test_facts_through_json_give_the_same_score(p, title, desc, locs):
    """What the browser gets (facts as JSON) must score exactly like the local app does."""
    j = job(title, desc, locs)
    sent = json.loads(json.dumps(asdict(extract_facts(j))))  # as exported: vocabulary skills only
    online = score_facts(Facts(**sent), TODAY, p)
    assert asdict(online) == asdict(assess(j, TODAY, p))


def test_skills_outside_the_vocabulary_count_only_locally():
    p = prefs.from_dict({"skills": ["python", "obscure-tool"]})
    j = job("AI Engineer Intern", "Python and obscure-tool.")
    assert "obscure-tool" not in SKILL_VOCAB
    assert "obscure-tool" in extract_facts(j, p.skills).skills
    assert "obscure-tool" not in extract_facts(j).skills


def _db(tmp_path):
    conn = db.connect(tmp_path / "jobs.db")
    for title, desc, locs in POSTINGS[:3]:
        j = job(title, desc, locs)
        db.upsert(conn, j, assess(j, TODAY), "2026-12-01T08:00:00Z")
    gone = job("Closed Intern", "Python")
    db.upsert(conn, gone, assess(gone, TODAY))
    conn.execute("UPDATE jobs SET active=0 WHERE title='Closed Intern'")
    conn.execute("UPDATE jobs SET status='applied', notes='PRIVATE NOTE' WHERE title='AI Engineer Intern'")
    db.set_status(conn, 1, "interview")
    conn.execute("INSERT INTO runs (started, finished) VALUES ('2026-12-01T07:00:00Z', '2026-12-01T08:00:00Z')")
    conn.commit()
    return conn


def test_export_files_and_nothing_personal(tmp_path):
    conn = _db(tmp_path)
    out = tmp_path / "web"
    stats = export(conn, out)
    index = json.loads((out / "index.json").read_text())
    assert stats["count"] == index["count"] == 3 and index["updated"] == "2026-12-01T08:00:00Z"
    assert {j["title"] for j in index["jobs"]} == {t for t, _, _ in POSTINGS[:3]}  # closed one left out
    for s in index["jobs"]:
        assert tuple(sorted(s)) == tuple(sorted(SUMMARY_KEYS))
        assert s["id"] == stable_id("greenhouse", s["title"])
        detail = json.loads((out / "jobs" / f"{s['id']}.json").read_text())
        assert tuple(sorted(detail)) == tuple(sorted(DETAIL_KEYS))
    assert sorted(p.name for p in (out / "jobs").iterdir()) == sorted(f"{j['id']}.json" for j in index["jobs"])
    everything = (out / "index.json").read_text() + "".join(p.read_text() for p in (out / "jobs").iterdir())
    for private in ("PRIVATE NOTE", "interview", '"status"', '"notes"', '"score"', '"reasons"', '"flags"'):
        assert private not in everything
    assert "Python, LLM" not in (out / "index.json").read_text()  # descriptions only in jobs/
    # the settings page's choices, and the code's defaults (never the collector's own settings.json)
    assert index["tracks"] == prefs.TRACKS and index["languages"] == prefs.LANGUAGES
    assert index["defaults"] == prefs.Prefs().to_dict()


def test_export_is_repeatable_and_drops_closed_postings(tmp_path):
    conn = _db(tmp_path)
    out = tmp_path / "web"
    export(conn, out)
    first = {p.name: p.read_bytes() for p in out.rglob("*.json")}
    export(conn, out)
    assert {p.name: p.read_bytes() for p in out.rglob("*.json")} == first  # same database, same bytes
    conn.execute("UPDATE jobs SET active=0 WHERE title='Senior ML Engineer'")
    export(conn, out)
    gone = stable_id("greenhouse", "Senior ML Engineer")
    assert not (out / "jobs" / f"{gone}.json").exists()
    assert [p.name for p in tmp_path.iterdir() if p.name.startswith(".web")] == []  # no temporary leftovers


def test_same_posting_in_several_cities_is_one_offer(tmp_path):
    """One opening published once per city is one offer with every city; postings that only look
    alike (other text, or no text at all) stay apart."""
    conn = db.connect(tmp_path / "jobs.db")
    text = "Build ML systems with Python. Internship, 6 months, starting March 2027."
    copies = [("p-ny", ["New York, NY"], "2026-12-02T08:00:00Z"), ("p-dc", ["Washington, D.C."], "2026-12-01T08:00:00Z"),
              ("p-de", ["Berlin, Germany"], "2026-12-03T08:00:00Z")]
    for sid, locs, seen in copies:
        j = job("Software Engineer, Internship", text, locs, source_id=sid)
        db.upsert(conn, j, assess(j, TODAY), seen)
    other = [job("Software Engineer, Internship", "Another team: data platform. Python.", ["London, UK"], source_id="p-uk"),
             job("Data Intern", "", ["Paris"], source_id="d1"), job("Data Intern", "", ["Lyon"], source_id="d2")]
    for j in other:
        db.upsert(conn, j, assess(j, TODAY), "2026-12-01T08:00:00Z")
    conn.commit()
    out = tmp_path / "web"
    export(conn, out)
    index = json.loads((out / "index.json").read_text())
    assert index["count"] == 4
    merged = [s for s in index["jobs"] if s["id"] == stable_id("greenhouse", "p-dc")]  # the first seen keeps its id
    assert len(merged) == 1 and merged[0]["firstSeen"] == "2026-12-01T08:00:00Z"
    assert set(merged[0]["facts"]["countries"]) == {"US", "DE"}  # Berlin counts for the score
    detail = json.loads((out / "jobs" / f"{merged[0]['id']}.json").read_text())
    assert detail["locations"] == ["Washington, D.C.", "New York, NY", "Berlin, Germany"]
    for gone in ("p-ny", "p-de"):
        assert not (out / "jobs" / f"{stable_id('greenhouse', gone)}.json").exists()
    assert {stable_id("greenhouse", s) for s in ("p-uk", "d1", "d2")} <= {s["id"] for s in index["jobs"]}


def test_failed_export_keeps_the_previous_files(tmp_path, monkeypatch):
    conn = _db(tmp_path)
    out = tmp_path / "web"
    export(conn, out)
    before = (out / "index.json").read_bytes()
    monkeypatch.setattr("jobhunt.jobs.webexport._dump", lambda obj: (_ for _ in ()).throw(OSError("disk full")))
    with pytest.raises(OSError):
        export(conn, out)
    assert (out / "index.json").read_bytes() == before


def test_cli_opens_the_database_read_only(tmp_path, capsys):
    conn = _db(tmp_path)
    conn.close()
    path = tmp_path / "jobs.db"
    mtime = path.stat().st_mtime_ns
    assert cli.main(["--db", str(path), "web-export", "--out", str(tmp_path / "web")]) == 0
    assert "3 annunci aperti" in capsys.readouterr().out
    assert path.stat().st_mtime_ns == mtime
    with pytest.raises(sqlite3.OperationalError):  # the same read-only connection refuses writes
        sqlite3.connect(f"file:{path}?mode=ro", uri=True).execute("UPDATE jobs SET title='x'")
    assert cli.main(["--db", str(tmp_path / "missing.db"), "web-export"]) == 1


def test_nightly_summary_stops_when_too_few_offers():
    import importlib.util

    from jobhunt import paths

    spec = importlib.util.spec_from_file_location("nightly_summary", paths.APP / "scripts" / "nightly_summary.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    index = {"count": 2, "updated": "2026-12-21T03:30:00Z", "jobs": [
        {"source": "greenhouse", "hasDescription": True}, {"source": "jobspy:linkedin", "hasDescription": False}]}
    text, ok = mod.report(index, None, minimum=300)
    assert not ok and "non viene pubblicato" in text
    assert "| jobspy:linkedin | 1 |" in text and "| greenhouse | 1 |" in text
    _, ok = mod.report({**index, "count": 300}, None, minimum=300)
    assert ok
