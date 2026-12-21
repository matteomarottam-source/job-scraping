"""Tests for the grounded CV builder: the anti-hallucination rules must hold."""

import datetime as dt
import textwrap

import pytest

from jobhunt.cv.master import load_master
from jobhunt.cv.render import latex_escape
from jobhunt.cv.select import SpecError, build_cv, format_dates

TODAY = dt.date(2026, 12, 18)

MASTER = textwrap.dedent("""
    personal:
      name: Ada Example
      email: ada@example.com
      location: "TODO: city"
    experience:
      - id: acme
        org: Acme
        location: Turin, Italy
        title: ML Intern
        dates: { start: 2026-09, end: 2026-12 }
        items:
          - id: acme_audit
            star: { situation: "x", task: "y", action: "z", result: "BA fell from 0.86 to 0.70" }
            metrics:
              - { value: "BA 0.86 -> 0.70", confidential: true }
              - { value: "160 tests", confidential: false }
            skills: [scikit-learn]
            cv_bullets:
              safe: "Audited a pipeline and added 160 tests."
              full: "Audited a pipeline; BA fell from 0.86 to 0.70."
    education:
      - id: msc
        org: PoliTo
        location: Turin, Italy
        degree: MSc
        grade: "GPA 28/30"
        dates: { start: 2024-11, end: 2027-03 }
    skills:
      programming: ["Python (pandas)"]
    languages:
      - { lang: English, level: C1, cert: "IELTS 7.0" }
""")


@pytest.fixture
def master(tmp_path):
    path = tmp_path / "master.yaml"
    path.write_text(MASTER)
    return load_master(path)


def spec(bullets, skills=("Python (pandas)",), summary=None):
    return {
        "header": ["email", "location"],
        "summary": summary,
        "sections": [
            {"kind": "experience", "entries": [{"id": "acme", "bullets": list(bullets)}]},
            {"kind": "skills", "groups": [{"label": "Tech", "items": list(skills)},
                                          {"label": "Languages", "from": "languages"}]},
        ],
    }


def test_safe_bullet_is_used_by_default(master):
    cv = build_cv(master, spec(["acme_audit"]), today=TODAY)
    assert cv.sections[0]["entries"][0]["bullets"] == ["Audited a pipeline and added 160 tests."]
    assert any("location" in w for w in cv.warnings)  # TODO header field skipped, not rendered


def test_unknown_item_is_rejected(master):
    with pytest.raises(SpecError, match="Unknown item"):
        build_cv(master, spec(["does_not_exist"]), today=TODAY)


def test_invented_number_is_rejected(master):
    with pytest.raises(SpecError, match="not found in the master"):
        build_cv(master, spec([{"item": "acme_audit", "text": "Added 500 tests."}]), today=TODAY)


def test_rephrase_with_known_public_number_is_allowed(master):
    cv = build_cv(master, spec([{"item": "acme_audit", "text": "Wrote 160 tests for a pipeline."}]),
                  today=TODAY)
    assert cv.sections[0]["entries"][0]["bullets"] == ["Wrote 160 tests for a pipeline."]


def test_confidential_numbers_need_permission(master):
    leaky = [{"item": "acme_audit", "text": "BA fell from 0.86 to 0.70."}]
    with pytest.raises(SpecError, match="confidential"):
        build_cv(master, spec(leaky), today=TODAY)
    with pytest.raises(SpecError, match="confidential"):
        build_cv(master, spec([{"item": "acme_audit", "variant": "full"}]), today=TODAY)
    cv = build_cv(master, spec(leaky), allow_confidential=True, today=TODAY)
    assert "0.86" in cv.sections[0]["entries"][0]["bullets"][0]


def test_unknown_skill_is_rejected(master):
    with pytest.raises(SpecError, match="Kubernetes"):
        build_cv(master, spec(["acme_audit"], skills=["Kubernetes"]), today=TODAY)


def test_summary_numbers_must_exist(master):
    with pytest.raises(SpecError, match="Summary"):
        build_cv(master, spec(["acme_audit"], summary="5 years of experience"), today=TODAY)


def test_dates_and_expected_graduation():
    assert format_dates({"start": "2026-09", "end": "2026-12"}, TODAY) == "Sep 2026 -- Dec 2026"
    assert format_dates({"start": "2024-11", "end": "2027-03"}, TODAY) == "Nov 2024 -- Expected Mar 2027"
    assert format_dates({"start": "2025-02", "end": "present"}, TODAY) == "Feb 2025 -- Present"


def test_latex_escape():
    assert latex_escape("R&D 49% ~400") == r"R\&D 49\% $\sim$400"
    assert latex_escape('**Thesis:** "Waves"') == r"\textbf{Thesis:} ``Waves''"


def test_ground_free_text(master):
    from jobhunt.cv.ground import check_text

    assert check_text("I added 160 tests in 2026.", master) == []
    assert "non sono nel master" in check_text("I added 500 tests.", master)[0]
    # numbers from the posting are fine, placeholders are ignored
    assert check_text("Your team of 650 people. Salary: [DA COMPLETARE 3000]", master, context="about 650 employees") == []
    leaked = check_text("Accuracy fell from 0.86 to 0.70.", master)
    assert any("riservati" in p for p in leaked)
    # a confidential ratio must not leak as a percentage either
    assert any("riservati" in p for p in check_text("from 86% to 70%", master))
    assert check_text("Accuracy fell from 0.86 to 0.70.", master, allow_confidential=True) == []


def test_letter_builds_and_refuses_invented_numbers(tmp_path, master):
    import shutil

    import yaml

    from jobhunt.cv import cli

    mpath = tmp_path / "master.yaml"
    mpath.write_text(MASTER)
    good = {"company": "Acme AI", "role": "ML Intern",
            "paragraphs": ["I audited a pipeline and added 160 tests.", "I would like to join Acme & co."]}
    spec = tmp_path / "letter.yaml"
    spec.write_text(yaml.safe_dump(good))
    if shutil.which("pdflatex"):
        assert cli.main(["letter", str(spec), "--master", str(mpath)]) == 0
        assert (tmp_path / "Ada_Example_Cover_Letter.pdf").exists()
    bad = dict(good, paragraphs=["I improved accuracy by 40 points."])
    spec.write_text(yaml.safe_dump(bad))
    assert cli.main(["letter", str(spec), "--master", str(mpath)]) == 2


def test_ground_ignores_markdown_headings(master):
    from jobhunt.cv.ground import check_text

    assert check_text("## Nota (sotto i 300 caratteri)\nI added 160 tests.", master) == []


def test_italian_cv_dates_lines_and_languages(master):
    it = spec([{"item": "acme_audit", "text": "Ha verificato una pipeline e aggiunto 160 test."}])
    it["lang"] = "it"
    it["sections"][0]["entries"][0] |= {"title": "Tirocinio in machine learning", "location": "Torino"}
    it["sections"].insert(1, {"kind": "education", "entries": [{"id": "msc"}]})
    cv = build_cv(master, it, today=TODAY)
    exp, edu, skills = cv.sections
    assert exp["entries"][0] | {"bullets": []} == {"org": "Acme", "location": "Torino",
                                                   "title": "Tirocinio in machine learning",
                                                   "dates": "set 2026 -- dic 2026", "bullets": []}
    assert edu["entries"][0]["dates"] == "nov 2024 -- mar 2027 (prevista)"
    assert skills["title"] == "Competenze" and cv.summary_title == "Profilo"
    assert skills["groups"][1]["items"] == ["Inglese (C1, IELTS 7.0)"]
    english = build_cv(master, spec(["acme_audit"]), today=TODAY)
    assert english.sections[1]["groups"][1]["items"] == ["English (C1, IELTS 7.0)"]


def test_translated_title_cannot_add_numbers(master):
    s = spec(["acme_audit"])
    s["sections"][0]["entries"][0]["title"] = "Tirocinio di 6 mesi"
    with pytest.raises(SpecError, match="title of 'acme'"):
        build_cv(master, s, today=TODAY)


def test_italian_letter_defaults():
    from pathlib import Path
    from jobhunt.cv.render import render_letter
    tpl = Path(__file__).resolve().parents[1] / "cv" / "templates" / "cover_letter_a4.tex.j2"
    tex = render_letter({"company": "ASP Ragusa", "role": "Infermiere", "paragraphs": ["Testo."], "lang": "it"},
                        "Ada", [], "21 dicembre 2026", tpl)
    assert "Gentile responsabile della selezione," in tex and "Cordiali saluti," in tex
    assert "Oggetto: candidatura per Infermiere" in tex
    english = render_letter({"company": "X", "role": "Intern", "paragraphs": ["Text."]}, "Ada", [], "1 May", tpl)
    assert "Dear Hiring Team," in english and "Re: Intern" in english


def test_header_location_in_the_cv_language(master):
    s = spec(["acme_audit"])
    s["header"] = ["email", "location"]
    s["header_location"] = "Torino"
    cv = build_cv(master, s, today=TODAY)
    assert {"text": "Torino"} in cv.contacts
    s["header_location"] = "Torino (10100)"
    with pytest.raises(SpecError, match="header_location"):
        build_cv(master, s, today=TODAY)
