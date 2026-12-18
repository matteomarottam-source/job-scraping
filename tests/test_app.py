"""Dashboard API: filters, status history, package files, and the local-only guard."""

import json

import pytest
from fastapi.testclient import TestClient

from jobhunt.app.server import create_app, split_sections
from jobhunt.app.tasks import describe_event
from jobhunt.jobs import db
from jobhunt.jobs.models import Job
from jobhunt.jobs.score import assess

H = {"X-Jobhunt": "1"}
DESC = ("We are hiring an AI engineering intern to build LLM agents with Python. Duration 6 months, "
        "starting in 2027, in Berlin. You will work with retrieval, RAG and evaluation of agents. " * 2)


@pytest.fixture
def client(tmp_path):
    path = tmp_path / "jobs.db"
    conn = db.connect(path)
    for i, (title, desc) in enumerate([("AI Engineer Intern", DESC), ("Machine Learning Intern", "")]):
        job = Job(source="greenhouse", source_id=str(i), company="Acme", title=title, url="https://example.com",
                  locations=["Berlin, Germany"], description=desc)
        db.upsert(conn, job, assess(job))
    conn.commit()
    apps = tmp_path / "candidature"
    pkg = apps / "1_Acme_AI-Engineer-Intern"
    pkg.mkdir(parents=True)
    (pkg / "answers.md").write_text("# Risposte\n\n## Why us?\nBecause.\n\n## Links\n- GitHub\n")
    (pkg / "Ada_CV.pdf").write_bytes(b"%PDF-1.4 test")
    return TestClient(create_app(path, apps_dir=apps))


def test_list_detail_and_filters(client):
    data = client.get("/api/jobs?status=all&min_score=0").json()
    assert data["total"] == 2
    first = data["items"][0]
    assert first["title"] == "AI Engineer Intern" and first["has_package"]
    assert client.get("/api/jobs?status=all&min_score=0&q=machine").json()["total"] == 1
    d = client.get("/api/jobs/1").json()
    assert d["package"]["files"] == {"cv": "Ada_CV.pdf", "answers": "answers.md"}
    assert client.get("/api/jobs/99").status_code == 404


def test_status_change_is_logged_and_counted(client):
    r = client.patch("/api/jobs/1", json={"status": "applied", "notes": "sent"}, headers=H)
    assert r.status_code == 200 and r.json()["status"] == "applied" and r.json()["notes"] == "sent"
    assert [e["status"] for e in r.json()["events"]] == ["applied"]
    assert client.get("/api/stats").json()["applied_week"] == 1
    assert client.patch("/api/jobs/1", json={"status": "nope"}, headers=H).status_code == 400


def test_writes_need_header_and_localhost(client):
    assert client.patch("/api/jobs/1", json={"status": "applied"}).status_code == 403
    assert client.get("/api/stats", headers={"host": "evil.example"}).status_code == 403


def test_package_files(client):
    doc = client.get("/api/jobs/1/package/answers").json()
    assert [s["title"] for s in doc["sections"]] == ["Why us?", "Links"]
    assert client.get("/api/jobs/1/package/..%2F..%2Fetc").status_code != 200
    assert client.get("/api/jobs/1/file/cv").headers["content-type"] == "application/pdf"
    assert client.get("/api/jobs/1/file/letter").status_code == 404


def test_markdown_does_not_pass_raw_html(client, tmp_path):
    pkg = next((tmp_path / "candidature").glob("1_*"))
    (pkg / "report.md").write_text("# R\n<script>alert(1)</script>\n[x](javascript:alert(1))")
    html = client.get("/api/jobs/1/package/report").json()["html"]
    assert "<script>" not in html and "href=\"javascript" not in html


def test_paste_description_rescores(client):
    assert client.put("/api/jobs/2/description", json={"text": "short"}, headers=H).status_code == 400
    r = client.put("/api/jobs/2/description", json={"text": DESC}, headers=H).json()
    assert r["has_description"] and r["description"].startswith("We are hiring")


def test_tailor_refuses_without_description(client):
    assert client.post("/api/jobs/2/tailor", headers=H).status_code == 400


def test_helpers():
    secs = split_sections("intro\n## A\n> nota per te\nuna frase\nspezzata\n\nsecondo\n## B\n- uno\n- due")
    assert secs == [{"title": "A", "text": "una frase spezzata\n\nsecondo", "note": "nota per te"},
                    {"title": "B", "text": "- uno\n- due", "note": ""}]
    ev = {"type": "assistant", "message": {"content": [
        {"type": "text", "text": "Leggo l'annuncio"},
        {"type": "tool_use", "name": "Bash", "input": {"command": "uv run jobhunt-jobs prepare 1"}}]}}
    assert describe_event(json.dumps(ev)) == ["Leggo l'annuncio", "→ Bash: uv run jobhunt-jobs prepare 1"]
    assert describe_event("plain text") == ["plain text"]
