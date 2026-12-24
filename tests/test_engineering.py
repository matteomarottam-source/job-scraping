"""jobhunt for any engineer: branches in the titles, neutral defaults, Workday boards."""

import pytest

from jobhunt import prefs
from jobhunt.jobs.companies import Company
from jobhunt.jobs.models import Job
from jobhunt.jobs.score import assess, extract_facts, level_of, title_gate, tracks_of
from jobhunt.jobs.sources import workday


def job(title, desc="", loc="Turin, Italy"):
    return Job(source="x", source_id=title, company="Acme", title=title, url="", locations=[loc], description=desc)


def wants(*roles, **more):
    return prefs.from_dict({"roles": list(roles), **more})


@pytest.mark.parametrize("title, branch", [
    ("Mechanical Design Intern", "mechanical"), ("Stage ingegneria meccanica", "mechanical"),
    ("CAD Designer Junior", "mechanical"), ("Vehicle Dynamics Engineer", "mechanical"),
    ("Praktikum Luft- und Raumfahrttechnik", "aerospace"), ("Graduate Propulsion Engineer", "aerospace"),
    ("Stage Ingénieur Aéronautique", "aerospace"), ("Flight Dynamics Intern", "aerospace"),
    ("Biomedical Engineering Intern", "biomedical"), ("Werkstudent Medizintechnik", "biomedical"),
    ("Junior Regulatory Affairs Specialist", "biomedical"), ("Ingegnere biomedico neolaureato", "biomedical"),
    ("Electrical Engineer Graduate", "electronics"), ("FPGA Design Intern", "electronics"),
    ("Robotics Intern", "automation"), ("Tirocinio automazione industriale", "automation"),
    ("Process Engineer - Graduate", "chemical"), ("Battery Cell Development Intern", "chemical"),
    ("Graduate Civil Engineer", "civil"), ("Prácticas ingeniería civil", "civil"),
    ("Wind Energy Intern", "energy"), ("Stage ingegneria energetica", "energy"),
    ("Manufacturing Engineering Intern", "industrial"), ("Neolaureato ingegneria gestionale", "industrial"),
    ("Junior Cybersecurity Analyst", "it_security"), ("IT Support Intern", "it_security"),
])
def test_every_branch_is_recognised(title, branch):
    assert branch in tracks_of(title)
    assert title_gate(title, prefs=wants(branch))
    assert not title_gate(title, prefs=wants("finance"))


@pytest.mark.parametrize("title", [
    "Car Mechanic", "Automation Technician", "Elektriker (m/w/d)", "Mechatroniker", "Ausbildung Industriemechaniker",
    "Operaio meccanico", "Software Engineer Intern", "Machine Learning Intern", "Energy Trader", "HR Intern",
    "Forward Deployed Engineer", "QA Automation Intern", "Legal Engineer", "Site Reliability Engineer",
])
def test_what_is_not_an_engineering_job_stays_out(title):
    assert not title_gate(title, prefs=wants("mechanical", "automation", "energy"))


def test_a_title_with_no_branch_is_read_from_the_posting():
    mech = wants("mechanical")
    assert title_gate("Graduate Engineer", prefs=mech)
    a = assess(job("Graduate Engineer", "Degree in mechanical engineering. SolidWorks, CAD and mechanical design."), prefs=mech)
    assert a.track == "mechanical" and "+40 ruolo mechanical" in a.reasons
    # nothing in the text says which branch: still shown, a step below
    a = assess(job("Graduate Engineer", "Join our two-year rotational programme."), prefs=mech)
    assert a.track == "engineering" and "+30 ruolo engineering" in a.reasons
    # about another branch, or about software: not theirs
    assert assess(job("Graduate Engineer", "Civil engineering degree. Construction sites, BIM, construction."), prefs=mech).rejected
    web = job("Engineering Intern", "Backend APIs in Python, React front-end, Kubernetes, code reviews.")
    assert assess(web, prefs=mech).rejected and assess(web, prefs=wants("swe")).track == "swe"


def test_engineers_in_name_only_are_left_out():
    mech = wants("mechanical", "automation", "aerospace")
    for title in ("Payments Engineer", "Value Engineer"):
        assert assess(job(title, "You talk to customers about their business processes."), prefs=mech).rejected
    assert "automation" not in tracks_of("Finance Intern, AI & Automation")
    assert "aerospace" not in tracks_of("Associate Consultant - Orbit Program")


def test_a_research_engineer_in_composites_is_not_an_ai_job():
    assert "ai_eng" not in tracks_of("Research Engineer, Composite Materials")
    assert tracks_of("Research Engineer")[0] == "ai_eng"
    assert set(tracks_of("Data Science Intern")) >= {"ai_eng", "data"}  # whoever chose only "data" gets it


def test_no_profession_is_the_default():
    p = prefs.Prefs()
    assert p.roles == [] and p.skills == [] and p.sectors.love == []
    scores = {assess(job(t, "Six months."), prefs=p).score for t in
              ("Mechanical Engineering Intern", "Civil Engineering Intern", "AI Engineer Intern", "Finance Intern")}
    assert len(scores) == 1 and scores.pop() < 85


def test_a_senior_associate_is_not_a_first_job():
    assert level_of("Senior Biotech Associate") == "unknown" and level_of("Associate Engineer") == "graduate"


def test_skills_are_whole_words():
    skills = extract_facts(job("x", "An academic, clean and digital place. SolidWorks, LLMs and fine-tuning.")).skills
    assert set(skills) == {"solidworks", "llm", "fine-tun"}


def test_searches_use_the_language_of_the_country():
    from jobhunt.jobs.sources.jobspy_source import build_queries, search_config
    cfg = {"roles": {"mechanical": ["mechanical intern"]}, "local_roles": {"IT": {"mechanical": ["stage meccanica"]}},
           "locations": [{"location": "Germany", "country_indeed": "germany"}, {"location": "Italy", "country_indeed": "italy"}]}
    p = wants("mechanical", countries={"first": ["DE"], "home": "IT"})
    assert {(q.term, q.location) for q in build_queries(search_config(cfg, p))} == {
        ("mechanical intern", "Germany"), ("stage meccanica", "Italy"), ("mechanical intern", "Italy")}
    assert cfg["locations"][1] == {"location": "Italy", "country_indeed": "italy"}  # the config itself is untouched


# ---- Workday, without the network
FACETS = [{"facetParameter": "jobFamily", "values": [{"descriptor": "Engineering", "id": "e"}]},
          {"facetParameter": "group", "values": [{"facetParameter": "Location_Country", "values": [
              {"descriptor": n, "id": n.lower()} for n in ("Italy", "Germany", "India", "United States of America")]}]}]


def _workday(monkeypatch, robots="User-agent: *\nAllow: /", postings=()):
    calls = {"search": [], "detail": []}

    def post(url, body, **kw):
        calls["search"].append(body)
        hits = list(postings) if body["searchText"] == "intern" and not body["offset"] else []
        return {"facets": FACETS, "jobPostings": hits}

    def get(url, *a, **kw):
        calls["detail"].append(url)
        return {"jobPostingInfo": {"title": "Mechanical Intern", "jobDescription": "<p>CAD.</p>", "location": "Milano",
                                   "startDate": "2026-12-01", "country": {"descriptor": "Italy"}, "externalUrl": "https://x/1"}}

    monkeypatch.setattr(workday, "get_text", lambda *a, **kw: robots)
    monkeypatch.setattr(workday, "post_json", post)
    monkeypatch.setattr(workday, "get_json", get)
    return calls


ACME = Company("Acme", "workday", "acme", region="wd3", site="Careers", category="industry")


def test_workday_searches_the_users_countries_and_fetches_only_what_is_new(monkeypatch):
    posts = [{"title": "Mechanical Intern", "externalPath": "/job/Milano/Mechanical-Intern_R1", "locationsText": "Milano"},
             {"title": "Mechanical Intern", "externalPath": "/job/x/Mechanical-Intern_R2", "locationsText": "2 Locations"},
             {"title": "Mechanical Intern", "externalPath": "/job/x/Mechanical-Intern_R3", "locationsText": "Pune, India"},
             {"title": "Office Manager", "externalPath": "/job/x/Office_R4", "locationsText": "Milano"}]
    calls = _workday(monkeypatch, postings=posts)
    known = {"acme/Mechanical-Intern_R2": Job("workday", "acme/Mechanical-Intern_R2", "Acme", "old title", "u", description="Saved.")}
    jobs = list(workday.fetch(ACME, lambda t, h: "Mechanical" in t, known, {"IT", "DE"}))
    assert [j.source_id for j in jobs] == ["acme/Mechanical-Intern_R1", "acme/Mechanical-Intern_R2"]
    assert calls["search"][1]["appliedFacets"] == {"Location_Country": ["italy", "germany"]}
    assert len(calls["detail"]) == 1  # not the saved one, nor the one in India, nor the office manager
    new = jobs[0]
    assert new.locations == ["Milano, Italy"] and new.countries == ["IT"] and new.description == "CAD."
    assert new.posted_at == "2026-12-01" and jobs[1].title == "Mechanical Intern"


def test_workday_respects_robots_txt(monkeypatch):
    calls = _workday(monkeypatch, robots="User-agent: *\nDisallow: /Careers/")
    with pytest.raises(Exception, match="robots"):
        list(workday.fetch(ACME))
    assert calls == {"search": [], "detail": []}


def test_workday_skips_a_company_with_nothing_in_the_users_countries(monkeypatch):
    calls = _workday(monkeypatch)
    assert list(workday.fetch(ACME, None, None, {"PT"})) == [] and len(calls["search"]) == 1
