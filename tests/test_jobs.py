from datetime import date

import pytest

from conftest import AI_PROFILE

from jobhunt.jobs import db
from jobhunt.jobs.companies import Company
from jobhunt.jobs.location import best_tier, detect_countries
from jobhunt.jobs.models import Job
from jobhunt.jobs.score import assess, level_of, title_gate, track_of
from jobhunt.jobs.sources import ats
from jobhunt.jobs.text import html_to_text

TODAY = date(2026, 12, 18)


def job(title, desc="", locs=("Berlin, Germany",), **kw):
    return Job(source=kw.pop("source", "greenhouse"), source_id=kw.pop("source_id", "1"),
               company=kw.pop("company", "Acme"), title=title, url="https://x", locations=list(locs),
               description=desc, posted_at=kw.pop("posted_at", "2026-12-10"), **kw)


# ---- location
@pytest.mark.parametrize("locs, hints, expected", [
    (["Berlin, Germany"], [], ["DE"]),
    (["San Francisco, CA | New York City, NY"], [], ["US"]),
    (["London; Paris"], [], ["GB", "FR"]),
    (["Zürich"], [], ["CH"]),
    (["Remote"], ["PT"], ["PT"]),
    (["Lisboa, Portugal"], [], ["PT"]),
])
def test_detect_countries(locs, hints, expected):
    assert detect_countries(locs, hints) == expected


def test_tiers():
    assert best_tier(["GB", "FR"]) == "A"
    assert best_tier(["GB"]) == "B"
    assert best_tier(["US"]) == "C"
    assert best_tier(["IT"]) == "IT"
    assert best_tier([], ["Remote - Europe"]) == "A"
    assert best_tier([], ["Somewhere"]) == "?"


# ---- title rules
@pytest.mark.parametrize("title, level, track", [
    ("Machine Learning Intern", "internship", "ai_eng"),
    ("Praktikum KI / Data Science (m/w/d)", "internship", "ai_eng"),
    ("Graduate Data Scientist", "graduate", "ai_eng"),
    ("AI Solutions Engineer", "unknown", "ai_product"),
    ("Junior Data Analyst", "graduate", "data"),
    ("Associate Product Manager", "graduate", "product"),
    ("Stage - Ingénieur IA", "internship", "ai_eng"),
])
def test_level_and_track(title, level, track):
    assert level_of(title) == level
    assert track_of(title) == track


@pytest.mark.parametrize("title, ok", [
    ("Senior Machine Learning Engineer", False),
    ("Staff Software Engineer", False),
    ("Account Executive", False),
    ("Software Engineer", False),           # generic, no level
    ("Software Engineer Intern", True),
    ("AI Engineer", True),                   # AI role, level unknown: kept for the description check
    ("Data Lead Intern", True),          # "lead" does not reject an internship
        ("Lead Generation Intern", False),   # sales internship: off target
    ("Early-stage Product Manager", False),  # "early-stage" is not a French internship
])
def test_title_gate(title, ok):
    assert title_gate(title) is ok


# ---- scoring
def test_internship_eu_ai_scores_high():
    a = assess(job("AI Engineer Intern", "Python, LLM, RAG, evaluation. 6 months, starting March 2027."), TODAY)
    assert a.keep and a.score >= 90 and a.tier == "A"
    assert "durata: 6 mesi" in a.flags and "cita il 2027" in a.flags


def test_senior_rejected():
    a = assess(job("Senior ML Engineer"), TODAY)
    assert not a.keep and a.rejected == "ruolo senior"


def test_penalties_and_flags():
    desc = ("You must be currently enrolled in a university. 3+ years of experience required. "
            "Fluent German or Dutch is required. We do not offer visa sponsorship.")
    a = assess(job("Machine Learning Intern", desc, locs=["London, UK"]), TODAY)
    assert "richiede iscrizione all'università" in a.flags
    assert "3+ anni esperienza" in a.flags
    assert "lingua: tedesco" in a.flags and not a.rejected  # a choice of two: a penalty, not hidden
    assert "nessuna sponsorship visto" in a.flags
    clean = assess(job("Machine Learning Intern", "Python", locs=["London, UK"]), TODAY)
    assert a.score <= clean.score - 35


def test_unknown_level_needs_graduate_signal():
    plain = assess(job("Machine Learning Engineer", "Build models."), TODAY)
    grad = assess(job("Machine Learning Engineer", "Ideal for recent graduates. Python."), TODAY)
    assert grad.level == "graduate" and grad.score > plain.score
    assert not plain.keep or plain.score < 70


def test_italy_and_old_posting_flags():
    a = assess(job("Data Science Intern", locs=["Milan, Italy"], posted_at="2026-05-01"), TODAY)
    assert "Italia" in a.flags and any("giorni fa" in f for f in a.flags)


# ---- html
def test_html_to_text_greenhouse_escaped():
    raw = "&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Python&lt;/li&gt;&lt;/ul&gt;"
    assert html_to_text(raw) == "Hello & welcome\n\n- Python"


# ---- ATS parsers with canned payloads
def test_parsers(monkeypatch):
    payloads = {
        "greenhouse": {"jobs": [{"id": 7, "title": " ML Intern ", "absolute_url": "u",
                                 "location": {"name": "Paris"}, "offices": [{"name": "Paris"}],
                                 "content": "&lt;p&gt;Hi&lt;/p&gt;", "departments": [{"name": "AI"}],
                                 "first_published": "2026-12-01T10:00:00Z"}]},
        "lever": [{"id": "a", "text": "Data Intern", "hostedUrl": "u", "categories": {
            "commitment": "Internship", "location": "Lisbon", "team": "Data"}, "country": "PT",
            "descriptionPlain": "Desc", "lists": [{"text": "You", "content": "<li>Python</li>"}],
            "createdAt": 1765000000000, "workplaceType": "onsite"}],
        "ashby": {"jobs": [{"id": "b", "title": "AI Intern", "jobUrl": "u", "location": "Zurich",
                            "employmentType": "Intern", "descriptionPlain": "D", "isListed": True,
                            "secondaryLocations": [{"location": "Berlin"}], "publishedAt": "2026-12-02T00:00:00Z"},
                           {"id": "hidden", "title": "x", "isListed": False}]},
        "workable": {"jobs": [{"shortcode": "W1", "title": "ML Engineer", "url": "u",
                               "locations": [{"city": "Madrid", "country": "Spain", "countryCode": "ES"}],
                               "description": "<p>D</p>", "experience": "Entry level", "published_on": "2026-12-03"}]},
    }
    for name, payload in payloads.items():
        monkeypatch.setattr(ats, "get_json", lambda url, params=None, payload=payload, **kw: payload)
        jobs = list(ats.FETCHERS[name](Company(name="Co", ats=name, token="co", category="ai_lab")))
        assert len(jobs) == 1, name
        j = jobs[0]
        assert j.source == name and j.company == "Co" and j.company_category == "ai_lab" and j.title


def test_lever_fields(monkeypatch):
    monkeypatch.setattr(ats, "get_json", lambda *a, **k: [{"id": "a", "text": "Data Intern", "hostedUrl": "u",
        "categories": {"commitment": "Internship", "allLocations": ["Lisbon", "Porto"]}, "country": "PT",
        "descriptionPlain": "Desc", "lists": [{"text": "You", "content": "<li>Python</li>"}],
        "createdAt": 1765000000000}])
    j = next(ats.lever(Company(name="Co", ats="lever", token="co")))
    assert j.level_hint == "internship" and j.countries == ["PT"] and j.locations == ["Lisbon", "Porto"]
    assert "- Python" in j.description and j.posted_at == "2025-12-06"


def test_smartrecruiters_prefilter_skips_detail(monkeypatch):
    calls = []

    def fake(url, params=None, **kw):
        calls.append(url)
        if url.endswith("/postings"):
            return {"totalFound": 2, "content": [
                {"id": "1", "name": "AI Intern", "experienceLevel": {"id": "internship"}, "location": {"country": "de"}},
                {"id": "2", "name": "Buyer", "experienceLevel": {"id": "mid_senior_level"}, "location": {}}]}
        return {"postingUrl": "u", "jobAd": {"sections": {"jobDescription": {"title": "Job", "text": "<p>D</p>"}}}}

    monkeypatch.setattr(ats, "get_json", fake)
    jobs = list(ats.smartrecruiters(Company(name="Co", ats="smartrecruiters", token="Co", queries=["ai"]), title_gate))
    assert [j.title for j in jobs] == ["AI Intern"] and jobs[0].countries == ["DE"]
    assert sum(u.endswith("/postings/2") for u in calls) == 0


def test_teamtailor_rss(monkeypatch):
    rss = """<?xml version="1.0"?><rss version="2.0" xmlns:tt="https://teamtailor.com/locations"><channel>
      <item><title> Data Science Intern </title><description>&lt;p&gt;Music &amp;amp; data&lt;/p&gt;</description>
        <pubDate>Fri, 24 Apr 2026 17:20:32 +0200</pubDate><link>https://co.teamtailor.com/jobs/1-x</link>
        <remoteStatus>none</remoteStatus><guid>g1</guid>
        <tt:locations><tt:location><tt:city>Paris</tt:city><tt:country>France</tt:country></tt:location></tt:locations>
        <tt:department>Data</tt:department></item></channel></rss>"""
    monkeypatch.setattr(ats, "get_text", lambda *a, **k: rss)
    [j] = list(ats.teamtailor(Company(name="Co", ats="teamtailor", token="co", category="music")))
    assert j.source == "teamtailor" and j.source_id == "g1" and j.title == "Data Science Intern"
    assert j.locations == ["Paris, France"] and j.posted_at == "2026-04-24" and j.department == "Data"
    assert "Music & data" in j.description and j.company_category == "music"


# ---- database
def test_db_upsert_dedupe_and_close(tmp_path):
    conn = db.connect(tmp_path / "j.db")
    j1 = job("ML Intern", company="Acme GmbH", source_id="1")
    assert db.upsert(conn, j1, assess(j1, TODAY)) == "new"
    assert db.upsert(conn, j1, assess(j1, TODAY)) == "updated"
    # same posting found on LinkedIn through JobSpy -> duplicate of the ATS one
    j2 = job("ML Intern (m/f/d)", company="Acme", source="jobspy:linkedin", source_id="li9")
    assert db.upsert(conn, j2, assess(j2, TODAY)) == "duplicate"
    conn.execute("UPDATE jobs SET status='applied'")
    assert db.upsert(conn, j1, assess(j1, TODAY)) == "updated"
    assert conn.execute("SELECT status FROM jobs").fetchone()[0] == "applied"  # status survives refresh
    assert db.mark_closed(conn, "greenhouse", "Acme GmbH", set()) == 1
    row = conn.execute("SELECT * FROM jobs").fetchone()
    assert row["active"] == 0 and db.row_to_job(row).title == "ML Intern"


def test_language_and_enrolment_edge_cases():
    plus = assess(job("Data Engineer Intern", "Proficient in English; German is a plus."), TODAY)
    assert not any(f.startswith("lingua") for f in plus.flags)
    extra = assess(job("Extracurricular Internship: AI Engineer", "Extracurricular internship, 6 months."), TODAY)
    assert "richiede iscrizione all'università" not in extra.flags
    curr = assess(job("AI Intern", "This is a curricular internship."), TODAY)
    assert "richiede iscrizione all'università" in curr.flags
    german = assess(job("Praktikum KI", "Wir suchen dich für unser Team und die Entwicklung von KI mit Python. " * 6), TODAY)
    assert german.rejected == "annuncio in tedesco"  # a language the user does not speak: not shown


def test_jobspy_skips_site_after_429(monkeypatch):
    import sys
    import types

    import pandas as pd

    from jobhunt.jobs.sources import jobspy_source as js

    calls = []

    def fake_scrape(site_name, **kw):
        calls.append(list(site_name))
        df = pd.DataFrame([])
        if "linkedin" in site_name:
            df.attrs["errors"] = {"linkedin": "response status code 429"}
        return df

    monkeypatch.setitem(sys.modules, "jobspy", types.SimpleNamespace(scrape_jobs=fake_scrape))
    monkeypatch.setattr(js.time, "sleep", lambda s: None)
    qs = [js.Query("ml intern", "Germany", "germany"), js.Query("ml intern", "Spain", "spain")]
    list(js.run_queries(qs, {"sites": ["linkedin", "indeed"]}, log=lambda m: None))
    assert calls == [["linkedin", "indeed"], ["indeed"]]


def test_jobspy_keeps_the_description_structure(monkeypatch):
    import sys
    import types

    import pandas as pd

    from jobhunt.jobs.sources import jobspy_source as js

    asked = {}

    def fake_scrape(site_name, **kw):
        asked.update(kw)
        return pd.DataFrame([{
            "site": "indeed", "id": "in1", "company": "Acme", "title": "AI Intern", "job_url": "https://x",
            "location": "Berlin, DE", "description": "<p>About the role</p><ul><li>Python</li><li>LLMs</li></ul>",
        }])

    monkeypatch.setitem(sys.modules, "jobspy", types.SimpleNamespace(scrape_jobs=fake_scrape))
    jobs = list(js.run_queries([js.Query("ai intern", "Germany", "germany")], {"sites": ["indeed"]}, log=lambda m: None))
    assert asked["description_format"] == "html"
    assert jobs[0].description == "About the role\n\n- Python\n\n- LLMs"


def test_describe_saves_pasted_text_and_rescores(tmp_path, monkeypatch, capsys):
    import io

    from jobhunt.jobs import cli

    path = tmp_path / "jobs.db"
    conn = db.connect(path)
    j = job("AI Engineer Intern", "", source="jobspy:linkedin")
    db.upsert(conn, j, assess(j))
    conn.commit()
    before = conn.execute("SELECT id, score FROM jobs").fetchone()
    monkeypatch.setenv("JOBHUNT_HOME", str(tmp_path))
    monkeypatch.setattr("sys.stdin", io.StringIO("corto"))
    assert cli.main(["--db", str(path), "describe", str(before["id"])]) == 2
    text = "Build LLM agents and RAG evaluation in Python. 6 months internship in Berlin, starting 2027. " * 2
    monkeypatch.setattr("sys.stdin", io.StringIO(text))
    assert cli.main(["--db", str(path), "describe", str(before["id"])]) == 0
    after = db.connect(path).execute("SELECT description, score FROM jobs").fetchone()
    assert after["description"] == text.strip() and after["score"] > before["score"]


# ---- sectors (sport, music, film)
def test_sector_of_known_names_keywords_and_benefits():
    from jobhunt.jobs.sectors import sector_of
    assert sector_of(job("Data Science Intern", company="DAZN")) == "sports"
    assert sector_of(job("Data Science Intern", company="Spotify")) == "music"
    assert sector_of(job("Data Science Intern", company="Sky Deutschland")) == "film"
    assert sector_of(job("Football Data Analyst Intern")) == "sports"
    # one-word names that are also common words only count as the whole name
    assert sector_of(job("Data Science Intern", company="Tidal Wave Solar")) == "energy"
    assert sector_of(job("Data Science Intern", company="Skyscanner")) == "other"
    assert sector_of(job("Data Science Intern", company="ING")) == "finance"
    assert sector_of(job("Data Science Intern", company="Bolting Systems")) == "other"
    # a sports-club benefit is not a sports company
    assert sector_of(job("Data Science Intern", "Perks: Urban Sports Club. Sports club discount. Sports club.")) == "other"


def test_sector_of_every_industry():
    from jobhunt.jobs.sectors import sector_of
    assert sector_of(job("AI Intern", company="Siemens Healthineers")) == "health"
    assert sector_of(job("AI Intern", company="Siemens")) == "industry"
    assert sector_of(job("AI Intern", company="BMW Group")) == "mobility"
    assert sector_of(job("AI Intern", company="Boston Consulting Group")) == "consulting"
    assert sector_of(job("AI Intern", company="Stripe", company_category="bigtech")) == "finance"
    assert sector_of(job("AI Intern", company="Acme", company_category="ai_lab")) == "ai"
    assert sector_of(job("AI Intern", company="Acme Bank")) == "finance"
    # the role says AI, the company is a retailer: the sector is the company's
    assert sector_of(job("Generative AI Intern", "We are a grocery retail chain. Retail stores, food, retail.",
                         company="Acme")) == "consumer"


def test_passion_sector_bonus():
    plain = assess(job("Data Analyst Intern", "Python and SQL."), TODAY)
    football = assess(job("Data Analyst Intern", "Python and SQL.", company="OneFootball"), TODAY)
    assert football.sector == "sports" and football.score == plain.score + 6


def test_sector_queries_interleave():
    from jobhunt.jobs.sources.jobspy_source import build_sector_queries
    cfg = {"sectors": {"locations": [{"location": "Europe"}], "sports": ["a", "b", "c"], "music": ["m"], "film": ["f"]}}
    qs = build_sector_queries(cfg)
    assert [(q.term, q.category) for q in qs] == [("a", "sports"), ("m", "music"), ("f", "film"),
                                                    ("b", "sports"), ("c", "sports")]
    assert all(q.location == "Europe" and not q.country_indeed for q in qs)


# ---- preferences of other users (friends: engineering, consulting)
def test_prefs_from_settings_file(tmp_path, monkeypatch):
    import json

    from jobhunt import paths, prefs
    monkeypatch.setenv("JOBHUNT_HOME", str(tmp_path))
    assert paths.home() == tmp_path and paths.db_path() == tmp_path / "data" / "jobs.db"
    (tmp_path / "settings.json").write_text(json.dumps({
        "agent": "codex", "roles": ["consulting", "engineering", "nope"], "languages": ["en", "it", "de"],
        "countries": {"first": ["it", "de"], "also": [], "home": "IT"}, "start_year": "soon"}))
    p = prefs.load(refresh=True)
    assert p.agent == "codex" and p.roles == ["consulting", "engineering"]
    assert p.countries.first == ["IT", "DE"] and p.start_year == 2027   # bad value -> default
    (tmp_path / "settings.json").write_text("{not json")
    assert prefs.load(refresh=True) == prefs.Prefs()


def test_scoring_follows_the_users_roles():
    from jobhunt.prefs import Countries, Prefs
    friend = Prefs(roles=["consulting", "engineering", "operations"], languages=["en", "it", "de"],
                   countries=Countries(first=["IT", "DE", "CH"], home="IT"))
    strategy = job("Strategy Consulting Intern", "Python and Excel.", locs=["Milan, Italy"])
    mech = job("Mechanical Engineer Intern", "CAD and FEM, German required.", locs=["Munich, Germany"])
    ai = job("AI Engineer Intern", "Python, LLM.")
    # someone in AI: consulting is only a "product" title; mechanical engineering is not one of
    # their roles (it used to pass as "swe" because of the word "engineer")
    assert assess(strategy, TODAY).track == "product"
    assert assess(mech, TODAY).track == "mechanical" and not assess(mech, TODAY).keep
    s, m, a = (assess(j, TODAY, friend) for j in (strategy, mech, ai))
    assert s.track == "consulting" and s.tier == "IT" and "+40 ruolo consulting" in s.reasons
    assert m.track == "engineering" and "-10 lingua che non parli" not in m.reasons
    assert a.rejected == "fuori target"
    assert title_gate("Business Analyst", prefs=friend) and not title_gate("Business Analyst")


def test_student_friends_keep_enrolment_only_internships():
    from jobhunt.prefs import Prefs
    j = job("AI Intern", "You must be currently enrolled in a university.")
    assert "richiede iscrizione all'università" in assess(j, TODAY).flags
    assert "richiede iscrizione all'università" not in assess(j, TODAY, Prefs(enrolled=True)).flags


def test_search_config_follows_prefs():
    from jobhunt.jobs.sources.jobspy_source import search_config
    from jobhunt.prefs import Countries, Prefs, Search, Sectors
    cfg = {"terms": ["ai intern"], "locations": [{"location": "Germany"}],
           "sectors": {"per_run": 2, "locations": [], "sports": ["x"], "music": ["y"]}}
    out = search_config(cfg, Prefs(sectors=Sectors(love=["sports", "music"])))
    assert out["terms"] == cfg["terms"] and out["sectors"] == cfg["sectors"]
    assert out["locations"][0] == {"location": "Germany"} and len(out["locations"]) == 32  # EU+CH, UK, Italy
    out = search_config(cfg, Prefs(search=Search(terms=["consulting intern"]),
                                   countries=Countries(first=["IT", "GB"], home=""),
                                   sectors=Sectors(love=["music"], like=[])))
    assert out["terms"] == ["consulting intern"]
    assert out["locations"] == [{"location": "Italy", "country_indeed": "italy"},
                                {"location": "United Kingdom", "country_indeed": "uk"}]
    assert set(out["sectors"]) == {"per_run", "locations", "music"}


# ---- any job, anywhere: a nurse near Ragusa or in Turin, Italian only (a friend's real test)
def _nurse():
    from jobhunt import prefs
    return prefs.from_dict({
        "custom_roles": [{"id": "r1", "label": "Infermiera", "words": ["infermiere", "infermiera", "infermieri"],
                          "exclude": ["oss", "coordinatore"]}],
        "roles": ["r1"], "levels": ["graduate", "experienced"], "experience_years": 1, "languages": ["it"],
        "places": [{"name": "Ragusa", "words": ["modica", "vittoria", "comiso"], "radius_km": 30},
                   {"name": "Torino", "words": ["turin"]}],
        "remote_ok": False, "countries": {"first": [], "also": [], "home": "IT"},
        "search": {"terms": ["infermiere", "infermiera"]},
    })


IT_DESC = ("Cerchiamo un infermiere per il reparto di medicina della nostra struttura. Il candidato sarà "
           "inserito con contratto a tempo indeterminato e lavorerà su turni, notti comprese. Sono richieste la "
           "laurea in infermieristica e l'iscrizione all'albo OPI. Offriamo formazione e un ambiente con persone "
           "che lavorano insieme da anni per la cura dei pazienti della provincia. ") * 2


def test_any_job_in_the_users_places_and_language_only():
    p = _nurse()
    assert title_gate("Infermiere/a - Reparto Medicina", prefs=p)
    assert not title_gate("OSS - Operatore socio sanitario", prefs=p)
    assert not title_gate("Machine Learning Engineer", prefs=p)
    near = assess(job("Infermiere/a - Reparto Medicina", IT_DESC, ["Modica, Sicilia"]), TODAY, p)
    assert not near.rejected and near.keep and near.flags[0] == "Ragusa"
    assert {"tempo indeterminato", "turni di notte"} <= set(near.flags)
    assert assess(job("Infermiere", IT_DESC, ["Turin, Piedmont, Italy"]), TODAY, p).flags[0] == "Torino"
    assert assess(job("Infermiere", IT_DESC, ["Milano, Lombardia"]), TODAY, p).rejected == "fuori zona"
    english = "We are looking for a registered nurse to join our team and work with the patients of our ward. " * 4
    assert assess(job("Infermiere", english, ["Ragusa"]), TODAY, p).rejected == "annuncio in inglese"
    # found by the search around Ragusa, in a town the list does not know: still near
    assert not assess(job("Infermiera", IT_DESC, ["Scicli"], near=["Ragusa"]), TODAY, p).rejected


def test_countries_left_out_are_not_shown():
    from jobhunt import prefs
    only_italy = prefs.from_dict({"countries": {"first": [], "also": [], "home": "IT"}, "languages": ["it", "en"]})
    assert assess(job("AI Engineer Intern", "Python", ["Austin, TX"]), TODAY, only_italy).rejected == "paese non cercato"
    assert not assess(job("AI Engineer Intern", "Python", ["Milano, Italy"]), TODAY, only_italy).rejected


def test_search_config_uses_places_then_chosen_countries():
    from jobhunt import prefs
    from jobhunt.jobs.sources.jobspy_source import build_queries, search_config
    cfg = {"terms": ["ai intern"], "locations": [{"location": "Germany", "country_indeed": "germany"},
                                                 {"location": "United Kingdom", "country_indeed": "uk"}]}
    out = search_config(cfg, _nurse())
    assert out["terms"] == ["infermiere", "infermiera"]
    assert out["locations"][0] == {"location": "Ragusa, Italy", "country_indeed": "italy", "distance": 19,
                                   "place": "Ragusa"}
    q = build_queries(out)[0]
    assert (q.term, q.place, q.distance) == ("infermiere", "Ragusa", 19)
    # no places and every country removed: only the home country, not the default list
    home_only = prefs.from_dict({"countries": {"first": [], "also": [], "home": "IT"}})
    assert search_config(cfg, home_only)["locations"] == [{"location": "Italy", "country_indeed": "italy"}]
    uk_only = prefs.from_dict({"countries": {"first": ["GB"], "also": [], "home": ""}})
    assert search_config(cfg, uk_only)["locations"] == [cfg["locations"][1]]
    # every chosen country is searched, not only the config's (config order first), then home; the old
    # second list ("also") joins the first; no Indeed site for Malta, LinkedIn only
    many = prefs.from_dict({"countries": {"first": ["MT", "GB", "DE"], "also": ["JP", "DE"], "home": "IT"}})
    assert many.countries.first == ["MT", "GB", "DE", "JP"]
    assert [(l["location"], l["country_indeed"]) for l in search_config(cfg, many)["locations"]] == [
        ("Germany", "germany"), ("United Kingdom", "uk"), ("Malta", ""), ("Japan", "japan"), ("Italy", "italy")]
    # favourites go first; a favourite that is not among the chosen countries is dropped
    fav = prefs.from_dict({"countries": {"first": ["MT", "GB", "DE"], "favorites": ["MT", "FR"], "home": "IT"}})
    assert fav.countries.favorites == ["MT"]
    assert search_config(cfg, fav)["locations"][0]["location"] == "Malta"


def test_near_survives_in_the_database(tmp_path):
    conn = db.connect(tmp_path / "j.db")
    j = job("Infermiera", IT_DESC, ["Scicli"], near=["Ragusa"])
    db.upsert(conn, j, assess(j, TODAY, _nurse()))
    j2 = job("Infermiera", IT_DESC, ["Scicli"])  # found again by a search with no place
    db.upsert(conn, j2, assess(j2, TODAY, _nurse()))
    r = conn.execute("SELECT * FROM jobs").fetchone()
    assert db.row_to_job(r).near == ["Ragusa"]


def test_contract_words_and_company_vat_number():
    from jobhunt.jobs.score import extract_facts
    own = extract_facts(job("Infermiere", "Collaborazione libero professionale (P.IVA). Turni h24."))
    assert own.contracts == ["freelance"] and own.shifts
    footer = extract_facts(job("Infermiere", "Contratto a tempo indeterminato, part-time. Acme srl - P.IVA 01234567890"))
    assert footer.contracts == ["permanent"] and footer.hours == ["part_time"]


def test_languages_asked_as_a_must_or_as_a_choice():
    from jobhunt.jobs.score import strict_languages
    assert strict_languages("You must be fully bilingual, fluent in both Korean and English.") == ["ko"]
    assert strict_languages("Languages: business fluent in German and English") == ["de"]
    assert strict_languages("Fluency in French and/or Spanish. Visa sponsorship available.") == []
    assert strict_languages("You speak fluent English (no French required).") == []
    assert strict_languages("Fluent Portuguese is a plus.") == []
    assert strict_languages("Fluent German or Dutch is required.") == []


def test_posting_language_from_the_script():
    from jobhunt.jobs.score import posting_language
    korean = "Company Description 보쉬렉스로스코리아 구동 및 제어 기술의 세계적인 선도 기업인 보쉬렉스로스는 " * 6
    japanese = "企業概要 レッドブルであなたのキャリアの新たな一歩を踏み出そう。データアナリストを募集します。" * 6
    english = "We are looking for an engineer to join our team in Shanghai (上海) and build the platform " * 6
    assert posting_language(korean) == "ko"
    assert posting_language(japanese) == "ja"
    assert posting_language(english) == "en"


def test_a_country_chosen_shows_its_offers_if_english_is_enough():
    from jobhunt import prefs
    from jobhunt.jobs.score import assess
    p = prefs.from_dict({"roles": ["ai_eng"], "levels": ["internship", "graduate"], "languages": ["en", "it"],
                         "countries": {"first": ["IT"], "also": ["JP", "KR"], "home": "IT"}})
    desc = "We build LLM agents with Python. " * 20
    ok = assess(job("AI Engineer Intern", desc, ["Tokyo, Japan"]), prefs=p)
    must = assess(job("AI Engineer Intern", desc + " You are fluent in both Japanese and English.", ["Tokyo, Japan"]), prefs=p)
    unchosen = assess(job("AI Engineer Intern", desc, ["Singapore"]), prefs=p)
    assert not ok.rejected
    assert must.rejected == "chiede giapponese"
    assert unchosen.rejected == "paese non cercato"

def test_everyone_prefs_collect_for_all_roles_and_sectors():
    """The night collection of jobhunt web must not depend on whoever runs it."""
    import yaml

    from jobhunt import paths
    from jobhunt.jobs.cli import everyone_prefs
    from jobhunt.jobs.sectors import SECTORS
    from jobhunt.jobs.sources.jobspy_source import build_queries, build_sector_queries, search_config
    from jobhunt.prefs import TRACKS, Prefs

    mine = Prefs(roles=["ai_eng"])
    everyone = everyone_prefs()
    assert everyone.roles == list(TRACKS)
    # a mechanical engineering internship is out for an AI-only user, in for the site
    assert not title_gate("Mechanical Engineering Intern", prefs=mine)
    assert title_gate("Mechanical Engineering Intern", prefs=everyone)
    assert title_gate("Finance Intern", prefs=everyone)
    assert not title_gate("Senior Software Engineer", prefs=everyone)
    # every sector of search.yaml gets its searches, not only the ones someone loves
    cfg = yaml.safe_load((paths.APP / "config" / "search.yaml").read_text(encoding="utf-8"))["jobspy"]
    blocks = {k for k in cfg["sectors"] if k not in ("per_run", "locations")}
    assert blocks <= set(SECTORS)
    kept = {q.category for q in build_sector_queries(search_config(cfg, everyone))}
    assert kept == blocks
    # every role counts the same at night: a title with no level word passes for any role, not only
    # for the first two; seniors stay out
    assert not title_gate("Civil Engineer", prefs=everyone)
    assert title_gate("Civil Engineer", prefs=everyone, any_rank=True)
    assert title_gate("Financial Analyst", prefs=everyone, any_rank=True)
    assert not title_gate("Senior Mechanical Engineer", prefs=everyone, any_rank=True)
    # and every role has searches, taken one role after the other
    terms = search_config(cfg, everyone)["terms"]
    assert set(cfg["roles"]) == set(TRACKS)
    assert terms[:len(TRACKS)] == [cfg["roles"][t][0] for t in TRACKS]
    assert set(terms) == {t for ts in cfg["roles"].values() for t in ts}
    # one night's searches are all different countries and roles, not one country at a time
    night = build_queries(search_config(cfg, everyone))[:20]
    assert len({q.location for q in night}) == 20 and len({q.term for q in night}) >= 15


@pytest.mark.parametrize("title, track, level", [
    ("Entwicklungsingenieur Maschinenbau (m/w/d)", "mechanical", "unknown"),
    ("Praktikant Maschinenbau", "mechanical", "internship"),
    ("Stagista ufficio tecnico", "engineering", "internship"),
    ("Neolaureato ingegneria gestionale", "industrial", "graduate"),
    ("Maskiningenjör", "mechanical", "unknown"),
    ("Ingénieur mécanique stagiaire", "mechanical", "internship"),
    ("Engenheiro mecânico júnior", "mechanical", "graduate"),
    ("Mechanical Engineer", "mechanical", "unknown"),
    ("Embedded Software Engineer", "swe", "unknown"),
    ("Unternehmensberater Junior", "consulting", "graduate"),
    ("Werkstudent Einkauf", "operations", "internship"),
    ("Praktikum Rechnungswesen", "finance", "internship"),
])
def test_titles_in_other_languages_find_their_role(title, track, level):
    from jobhunt.jobs.score import level_of, tracks_of
    assert tracks_of(title)[0] == track and level_of(title) == level


def test_searches_follow_the_chosen_roles():
    from jobhunt.jobs.sources.jobspy_source import search_config
    from jobhunt.prefs import CustomRole, Prefs, Search
    cfg = {"terms": ["ai intern"], "locations": [], "roles": {"engineering": ["mech intern", "process engineer"],
                                                             "finance": ["finance intern"], "swe": ["swe intern"]}}
    assert search_config(cfg, Prefs(roles=["engineering", "finance"]))["terms"] == [
        "mech intern", "finance intern", "process engineer"]
    nurse = Prefs(roles=["r1", "finance"], custom_roles=[CustomRole("r1", "Infermiera", ["infermier"])])
    assert search_config(cfg, nurse)["terms"] == ["Infermiera", "finance intern"]
    assert search_config(cfg, Prefs(roles=["ai_eng"]))["terms"] == ["ai intern"]  # a role with none: the old list
    assert search_config(cfg, Prefs(search=Search(terms=["x"])))["terms"] == ["x"]  # their own searches win


# ---- Bundesagentur (German public job board), without the network
def _ba_item(refnr, title, kind="PRAKTIKUM_TRAINEE_WERKSTUDENT", city="München"):
    return {"referenznummer": refnr, "stellenangebotsTitel": title, "firma": "Muster GmbH",
            "stellenangebotsart": kind, "datumErsteVeroeffentlichung": "2026-12-10",
            "stellenlokationen": [{"adresse": {"ort": city, "region": "BAYERN"}}], "externeURL": "https://x/apply"}


def test_bundesagentur_searches_roles_in_turn_and_skips_what_is_not_a_job(monkeypatch):
    from jobhunt.prefs import Prefs
    from jobhunt.jobs.sources import bundesagentur as ba
    cfg = {"max_details": 2, "roles": {"engineering": {"praktikum": ["Maschinenbau"], "einstieg": ["Junior Ingenieur"]},
                                       "finance": {"praktikum": ["Controlling"]}}}
    assert [(s.term, s.kind) for s in ba.searches(cfg, ["engineering", "finance", "swe"])] == [
        ("Maschinenbau", "praktikum"), ("Controlling", "praktikum"), ("Junior Ingenieur", "einstieg")]
    lists = {"Maschinenbau": [_ba_item("1", "Praktikant Maschinenbau"), _ba_item("2", "Duales Studium Maschinenbau"),
                              _ba_item("3", "Werkstudent Konstruktion"), _ba_item("4", "Praktikum Entwicklung Maschinenbau")],
             "Controlling": [_ba_item("1", "Praktikant Maschinenbau"), _ba_item("5", "Werkstudent Controlling")],
             "Junior Ingenieur": [_ba_item("6", "Senior Ingenieur Maschinenbau", "ARBEIT")]}
    calls = []

    def fake_get_json(url, params=None, headers=None, **kw):
        assert headers == ba.HEADERS
        calls.append(url)
        if "/jobdetails/" in url:
            return {"stellenangebotsBeschreibung": "<p>Wir suchen <b>dich</b>.</p>", "externeURL": "https://x/apply"}
        return {"ergebnisliste": lists[params["was"]]}

    monkeypatch.setattr(ba, "get_json", fake_get_json)
    stored = {"5": "Schon gespeichert."}
    jobs = list(ba.run(cfg, ["engineering", "finance"], lambda t, h: title_gate(t, h, prefs=Prefs(roles=["engineering", "finance"])),
                       lambda r: stored.get(r, ""), log=lambda *_: None))
    by_id = {j.source_id: j for j in jobs}
    assert "2" not in by_id and "6" not in by_id                     # a study programme, a senior job
    assert list(by_id) == ["1", "3", "5"]                            # each posting once
    assert by_id["1"].description == "Wir suchen dich." and by_id["1"].level_hint == "internship"
    assert by_id["1"].locations == ["München, Bayern, Germany"] and by_id["1"].countries == ["DE"]
    assert by_id["5"].description == "Schon gespeichert."            # not fetched again
    assert "4" not in by_id                                          # over max_details: next time
    assert sum("/jobdetails/" in u for u in calls) == 2


def test_postings_no_search_finds_any_more_get_closed(tmp_path):
    conn = db.connect(tmp_path / "jobs.db")
    for src, seen in (("jobspy:linkedin", "2026-10-01T00:00:00Z"), ("jobspy:indeed", "2026-12-15T00:00:00Z"),
                      ("bundesagentur", "2026-11-01T00:00:00Z"), ("greenhouse", "2026-01-01T00:00:00Z")):
        j = job(f"Data Intern {src}", source=src, source_id=src)  # other titles: not duplicates of each other
        db.upsert(conn, j, assess(j, TODAY), seen)
    now = "2026-12-21T03:00:00Z"
    assert db.close_unseen(conn, "jobspy", 45, now) == 1
    assert db.close_unseen(conn, "bundesagentur", 30, now) == 1
    open_ = {r["source"] for r in conn.execute("SELECT source FROM jobs WHERE active=1")}
    assert open_ == {"jobspy:indeed", "greenhouse"}  # a company board closes its own postings


# ---- a realistic score: what fits gives points, what makes an offer unlikely puts a ceiling on it
def test_a_visa_keeps_an_offer_below_the_ones_without():
    from jobhunt import prefs
    p = prefs.from_dict({"countries": {"first": [*prefs.EU_EEA_CH, "US"], "home": "IT"}})
    text = "Python, LLM, RAG. 6 months. "
    eu = assess(job("AI Engineer Intern", text, ["Berlin, Germany"]), TODAY, p)
    us = assess(job("AI Engineer Intern", text, ["New York, NY"]), TODAY, p)
    assert us.tier == "B" and "serve il visto" in us.flags and us.score <= 40 < eu.score
    sponsor = assess(job("AI Engineer Intern", text + "Visa sponsorship: we do sponsor visas!", ["New York, NY"]), TODAY, p)
    assert "visto offerto" in sponsor.flags and 40 < sponsor.score <= 70
    for closed in ("Must be authorized to work in the United States.", "We are unable to sponsor visas.",
                   "U.S. citizenship required."):
        a = assess(job("AI Engineer Intern", text + closed, ["New York, NY"]), TODAY, p)
        assert a.score <= 10 and "visto offerto" not in a.flags, closed
    # an EU citizen needs no visa anywhere in the EU, EEA or Switzerland; someone from elsewhere does
    assert prefs.visa_free("CH", "IT") and not prefs.visa_free("US", "IT") and not prefs.visa_free("DE", "US")


def test_requirements_weigh_only_against_the_users_own_situation():
    from jobhunt import prefs
    graduated = prefs.from_dict({**AI_PROFILE, "start_year": 2027, "enrolled": False})
    student = prefs.from_dict({**AI_PROFILE, "start_year": 2027, "enrolled": True})
    base = "Python, LLM. 6 months. "

    def score(desc, p=graduated, title="AI Engineer Intern"):
        return assess(job(title, base + desc), TODAY, p)

    assert score("").score > 70
    for enrolled in ("Requirement for this internship is the enrollment at university.",
                     "Bachelor's or Master's student in Manufacturing Engineering.",
                     "Be regularly enrolled at a university during the entire internship period."):
        assert score(enrolled).score <= 35 and score(enrolled, student).score > 70, enrolled
    assert score("Currently pursuing or already completed a Master's degree.").score > 70  # a choice
    later = score("You will graduate in Fall 2027 or Spring 2028.")
    assert later.score <= 10 and "laurea dal autunno 2027" in later.flags
    assert score("You will graduate between Fall 2026 and Summer 2027.").score > 70
    assert score("New grads and current students should NOT apply to this role.").score <= 5
    assert score("We are seeking Senior/Staff level engineers.").score <= 15
    assert score("You have 7+ years in data science or a related quantitative role, with experience in SQL.").score <= 5
    assert score("2+ years of hands-on experience.").score <= 40
    assert score("Kotlin and Android.", title="Android Developer Intern").score < score("", title="Software Developer Intern").score
    # no junior word in the title or the text: probably wants experience
    unknown = assess(job("Machine Learning Engineer", "Python, LLM, deploy models."), TODAY, graduated)
    assert unknown.score <= 40 and any("non dice che è per junior" in r for r in unknown.reasons)
    junior = assess(job("AI Strategist", "As a Junior Data & Analytics Consultant you will advise clients."), TODAY,
                    graduated)
    assert junior.level == "graduate"


def test_more_countries_are_recognised():
    assert detect_countries(["Manila, Manila, Philippines"]) == ["PH"]
    assert detect_countries(["Capital Tower, Casablanca, Maroc"]) == ["MA"]
    assert detect_countries(["Costa Rica"]) == ["CR"]
