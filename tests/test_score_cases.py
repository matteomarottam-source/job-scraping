"""Shared score cases: the contract between score_facts() here and scoreFacts() in web/shared/score.ts.

tests/fixtures/score_cases.json holds facts, preferences, a date and the expected result. This test
checks that Python still gives exactly those results; web/shared/score.test.ts checks TypeScript
against the same file. After changing a rule on purpose, rewrite the file and port the change:

    JOBHUNT_UPDATE_CASES=1 uv run pytest tests/test_score_cases.py
"""

import json
import os
from dataclasses import asdict, replace
from datetime import date
from pathlib import Path

from jobhunt import prefs
from jobhunt.jobs.score import Facts, extract_facts, score_facts
from test_webexport import FRIEND, POSTINGS, job

CASES = Path(__file__).parent / "fixtures" / "score_cases.json"
TODAY = date(2026, 12, 18)
SCORE_KEYS = ("roles", "custom_roles", "levels", "experience_years", "contracts", "hours", "nights_ok", "places",
              "remote_ok", "countries", "languages", "sectors", "skills", "start_year", "duration_months", "enrolled")

PREFS = {
    "default": prefs.Prefs(),
    "friend": FRIEND,
    # Only internships, home outside Italy, English only, ranks reaching past the first two.
    "narrow": prefs.from_dict({
        "roles": ["swe", "data", "finance", "ai_eng"], "levels": ["internship"], "languages": ["en"],
        "countries": {"first": ["FR", "NL"], "also": [], "home": "DE"},
        "sectors": {"love": [], "like": ["ai", "finance"]}, "start_year": 2027, "duration_months": 6,
        "skills": ["python", "sql", "spark", "docker", "aws", "react", "java", "excel"],
    }),
    # No home country, Switzerland as tier B.
    "homeless": prefs.from_dict({"countries": {"first": ["ES"], "also": ["CH"], "home": ""}}),
    # Not an engineer: a nurse near Ragusa or in Turin, Italian only, with experience, no night shifts.
    "nurse": prefs.from_dict({
        "custom_roles": [
            {"id": "r1", "label": "Infermiera", "words": ["infermiere", "infermiera", "nurse"], "exclude": ["oss"]},
            {"id": "r2", "label": "Coordinatrice infermieristica", "words": ["coordinatore infermieristico"]},
        ],
        "roles": ["r1", "r2"], "levels": ["graduate", "experienced"], "experience_years": 2,
        "contracts": ["permanent"], "hours": ["full_time"], "nights_ok": False,
        "places": [{"name": "Ragusa", "words": ["modica", "vittoria"], "radius_km": 30},
                   {"name": "Torino", "words": ["turin"], "radius_km": 15}],
        "remote_ok": True, "languages": ["it"], "countries": {"first": [], "also": [], "home": "IT"},
        "sectors": {"love": ["health"], "like": []}, "skills": ["triage", "terapia"],
    }),
}


def _facts():
    """Facts from real-looking postings, then single changes that reach every rule."""
    out = [asdict(extract_facts(job(t, d, locs))) for t, d, locs in POSTINGS]
    base = extract_facts(job("AI Engineer Intern", "Python, LLM, RAG. 6 months.", ["Berlin, Germany"]))
    changes = [
        {"level": "unknown", "senior": True},
        {"level": "unknown", "tracks": ["data"], "track": "data"},
        {"level": "unknown", "grad_signal": True},
        {"level": "graduate"},
        {"tracks": ["finance", "ai_eng"], "track": "finance"},
        {"tracks": [], "track": "other"},
        {"countries": [], "europe": True},
        {"countries": []},
        {"countries": ["IT"]},
        {"countries": ["IT", "US"]},
        {"countries": ["GB"], "no_visa": True},
        {"countries": ["US", "GB", "CH"], "remote": True},
        {"countries": ["DE"], "no_visa": True},
        {"sector": "sports"}, {"sector": "gaming"}, {"sector": "aerospace"}, {"sector": "public"},
        {"sector": "ai", "ai_lab": True},
        {"sector": "", "ai_lab": True},
        {"enrolled_title": True, "enrolled_only": True},
        {"phd": True, "years_exp": 5},
        {"years_exp": 2}, {"years_exp": 1}, {"years_exp": 0},
        {"langs_required": ["de", "fr", "ja"]},
        {"langs_required": ["it", "pt"], "own_langs": ["en", "es", "it", "pt"]},
        {"posting_lang": "de"}, {"posting_lang": "es"}, {"posting_lang": "en"},
        {"own_langs": ["de", "fr"]},
        {"unpaid": True},
        {"years": [2026, 2027], "summer_years": [2027]},
        {"years": [2026, 2027]},
        {"years": [2026], "summer_years": [2026]},
        {"durations": [3, 6, 12]}, {"durations": [4]},
        {"posted_at": "2026-08-19"}, {"posted_at": "2026-08-20"}, {"posted_at": "2026-02-30"},
        {"posted_at": "2027-01-05"}, {"posted_at": ""},
        {"desc_empty": True, "skills": []},
        {"skills": ["python", "llm", "rag", "sql", "pandas", "pytorch", "claude", "spark", "aws"]},
        {"unpaid": True, "phd": True, "years_exp": 5, "langs_required": ["ja"], "desc_empty": True,
         "enrolled_title": True, "enrolled_only": True, "posted_at": "2025-01-01"},
        {"countries": ["US"]},
        {"posting_lang": "it"},
        {"posting_lang": "ja"}, {"posting_lang": "ko"},
        {"langs_required": ["ko"], "langs_strict": ["ko"]},
        {"countries": ["US"], "langs_required": ["es", "fr"], "langs_strict": []},
        {"contracts": ["permanent"], "hours": ["full_time"]},
        {"shifts": True},
    ]
    # Postings for someone who is not an engineer: their own roles, towns, contracts and shifts.
    nurse = replace(base, title="Infermiere di reparto", track="other", tracks=[], level="unknown",
                    countries=["IT"], locations=["Modica, Sicilia, Italia"], posting_lang="it", skills=["triage"],
                    durations=[], years=[])
    changes_nurse = [
        {},
        {"locations": ["Ragusa"]},
        {"locations": ["Turin, Piedmont, Italy"], "contracts": ["fixed_term"], "hours": ["part_time"]},
        {"locations": ["Milano, Lombardia"]},
        {"locations": ["Milano, Lombardia"], "remote": True},
        {"locations": ["Comiso"], "near": ["Ragusa"]},
        {"locations": ["Comiso"], "near": ["Ragusa"], "countries": ["MT"]},
        {"contracts": ["permanent"], "nights": True, "shifts": True},
        {"shifts": True, "contracts": ["freelance", "permanent"]},
        {"title": "Coordinatore infermieristico", "senior": False},
        {"title": "Infermiere senior", "senior": True},
        {"title": "Registered Nurse", "posting_lang": "en"},
        {"title": "OSS - operatore socio sanitario"},
        {"title": "Infermiere neolaureato", "level": "graduate", "years_exp": 3},
        {"title": "Tirocinio infermiere", "level": "internship"},
        {"years_exp": 4, "sector": "health"},
    ]
    out += [asdict(replace(nurse, **c)) for c in changes_nurse]
    out += [asdict(replace(base, **c)) for c in changes]
    return out


def build_cases():
    """Each posting's facts once, then one expected result per (facts, preferences) pair."""
    facts = _facts()
    cases = [
        {"facts": i, "prefs": name, "expected": asdict(score_facts(Facts(**f), TODAY, p))}
        for i, f in enumerate(facts) for name, p in PREFS.items()
    ]
    return {
        "today": TODAY.isoformat(),
        "prefs": {name: {k: v for k, v in p.to_dict().items() if k in SCORE_KEYS} for name, p in PREFS.items()},
        "facts": facts,
        "cases": cases,
    }


def _dump(data) -> str:
    """One item per line: small diffs when a rule changes."""
    def rows(items):
        return ",\n".join("  " + json.dumps(x, ensure_ascii=False, sort_keys=True) for x in items)
    prefs_ = json.dumps(data["prefs"], ensure_ascii=False, sort_keys=True)
    return (f'{{"today": "{data["today"]}",\n "prefs": {prefs_},\n "facts": [\n{rows(data["facts"])}\n],\n'
            f' "cases": [\n{rows(data["cases"])}\n]}}\n')


def test_python_matches_the_shared_cases():
    data = build_cases()
    if os.environ.get("JOBHUNT_UPDATE_CASES") == "1":
        CASES.parent.mkdir(exist_ok=True)
        CASES.write_text(_dump(data), encoding="utf-8")
    assert CASES.exists(), "run once with JOBHUNT_UPDATE_CASES=1 to create the file"
    stored = json.loads(CASES.read_text(encoding="utf-8"))
    assert stored == data


def test_cases_reach_every_outcome():
    """The file must keep covering each rejection and each kind of reason, or it proves little."""
    data = build_cases()
    rejected = {c["expected"]["rejected"] for c in data["cases"]}
    assert rejected == {"", "ruolo senior", "fuori target", "livello non cercato", "fuori zona", "paese non cercato",
                        "annuncio in tedesco", "annuncio in spagnolo", "annuncio in italiano", "annuncio in inglese",
                        "annuncio in giapponese", "annuncio in coreano", "chiede coreano", "chiede tedesco",
                        "chiede spagnolo", "chiede portoghese"}
    reasons = " | ".join(r for c in data["cases"] for r in c["expected"]["reasons"])
    for bit in ("+18 junior", "+30 tirocinio", "+28 graduate", "-15 working", "zona A", "zona B",
                "zona IT", "zona ?", "competenze tue", "+10 settore che ami (sport)", "settore che ti piace", "+5 AI lab",
                "-5 solo per studenti", "-20 richiede PhD", "-20 chiede", "-5 chiede 2", "-10 lingua",
                "+3 lingua", "-10 niente visto", "-30 non retribuito", "+3 parla del", "+3 durata",
                "-5 annuncio vecchio", "-10 niente descrizione", "+28 livello adatto", "+15 ruolo senior",
                "+20 zona Ragusa", "+20 zona Torino", "+10 da remoto", "ruolo Infermiera", "ruolo Coordinatrice",
                "+5 contratto", "-15 contratto", "-10 orario", "-15 turni di notte", "-5 chiede 4"):
        assert bit in reasons, bit
    flags = " | ".join(f for c in data["cases"] for f in c["expected"]["flags"])
    for bit in ("Italia", "serve visto?", "remoto", "estate 2027", "(lo parli)", "pubblicata", "turni di notte",
                "lavoro su turni", "tempo indeterminato", "part-time", "Ragusa"):
        assert bit in flags, bit
    assert "DE" in {f for c in data["cases"] for f in c["expected"]["flags"]}  # home country other than Italy
    scores = {c["expected"]["score"] for c in data["cases"] if not c["expected"]["rejected"]}
    assert {0, 100} <= scores  # both ends of the scale are clamped
