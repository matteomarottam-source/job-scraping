"""Jobsuche of the Bundesagentur für Arbeit: the German public job board, open to everyone.

The same JSON its own website loads (https://www.arbeitsagentur.de/jobsuche), with the client id
the site itself sends; no account. It lists hundreds of thousands of German postings of every kind,
so it is searched, never read whole: for each role a few German searches for internships,
trainee programmes and first jobs (config/search.yaml, `bundesagentur:`). The list has no
description: it is fetched once per new posting that passes the title check, up to `max_details`
a run.
"""

from __future__ import annotations

import base64
import re
from collections.abc import Callable, Iterator
from dataclasses import dataclass

from ..http import FetchError, get_json
from ..models import Job
from ..text import html_to_text

BASE = "https://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc"
HEADERS = {"X-API-Key": "jobboerse-jobsuche"}
SOURCE = "bundesagentur"
# angebotsart of the API: 34 internship, trainee, working student; 1 ordinary job
KINDS = {"praktikum": 34, "einstieg": 1}
# study programmes and vocational training, not jobs for graduates
NOT_A_JOB = re.compile(r"\w*studium\b|\bstudiengang|ausbildung|umschulung|schülerpraktikum|schnupperpraktikum|"
                       r"\bfsj\b|freiwilliges soziales|bundesfreiwillig|minijob|aushilfe|studentenjob", re.I)


@dataclass(frozen=True)
class Search:
    term: str
    kind: str   # praktikum | einstieg
    role: str


def searches(cfg: dict, roles: list[str]) -> list[Search]:
    """The searches of the chosen roles, one role after the other (internships first)."""
    per_role = [[Search(term, kind, role) for kind in KINDS for term in ((cfg.get("roles") or {}).get(role) or {}).get(kind) or []]
                for role in roles]
    out: list[Search] = []
    for i in range(max((len(r) for r in per_role), default=0)):
        out += [r[i] for r in per_role if i < len(r)]
    return out


def _location(loc: dict) -> str:
    a = loc.get("adresse") or {}
    return ", ".join(x for x in (a.get("ort"), (a.get("region") or "").title(), "Germany") if x)


def _job(item: dict, detail: dict | None) -> Job:
    d = detail or {}
    refnr = item["referenznummer"]
    locs = [_location(x) for x in item.get("stellenlokationen") or []] or ["Germany"]
    kind = item.get("stellenangebotsart", "")
    return Job(
        source=SOURCE, source_id=refnr, company=(item.get("firma") or "").strip(),
        title=(item.get("stellenangebotsTitel") or "").strip(),
        url=f"https://www.arbeitsagentur.de/jobsuche/jobdetail/{refnr}",
        apply_url=d.get("externeURL") or item.get("externeURL") or "",
        locations=list(dict.fromkeys(locs)), countries=["DE"],
        remote=True if item.get("homeofficemoeglich") else None,
        description=html_to_text(d.get("stellenangebotsBeschreibung") or ""),
        employment_type="Vollzeit" if item.get("arbeitszeitVollzeit") else "",
        level_hint="internship" if kind in ("PRAKTIKUM_TRAINEE_WERKSTUDENT", "PRAKTIKUM") else "",
        posted_at=(item.get("datumErsteVeroeffentlichung") or "")[:10],
    )


def detail(refnr: str) -> dict:
    code = base64.b64encode(refnr.encode()).decode()
    return get_json(f"{BASE}/v4/jobdetails/{code}", headers=HEADERS)


def run(cfg: dict, roles: list[str], gate: Callable[[str, str], bool], stored: Callable[[str], str],
        log=print) -> Iterator[Job]:
    """Postings of every search, each once. `gate(title, level_hint)` is the title check,
    `stored(id)` the description the database already has ("" if none: then it is fetched)."""
    seen: set[str] = set()
    details_left = cfg.get("max_details", 400)
    found = skipped = 0
    for s in searches(cfg, roles):
        params = {"was": s.term, "angebotsart": KINDS[s.kind], "veroeffentlichtseit": cfg.get("days", 14),
                  "size": cfg.get("per_query", 50), "page": 1}
        try:
            items = get_json(f"{BASE}/v6/jobs", params, headers=HEADERS).get("ergebnisliste") or []
        except FetchError as e:
            raise RuntimeError(f"Bundesagentur, ricerca '{s.term}': {e}") from None
        for item in items:
            refnr = item.get("referenznummer")
            if not refnr or refnr in seen:
                continue
            seen.add(refnr)
            job = _job(item, None)
            if not job.title or NOT_A_JOB.search(job.title) or not gate(job.title, job.level_hint):
                continue
            found += 1
            if text := stored(refnr):
                job.description = text  # already fetched on an earlier night
                yield job
                continue
            if details_left <= 0:
                skipped += 1
                continue
            details_left -= 1
            try:
                yield _job(item, detail(refnr))
            except FetchError:
                yield job
    log(f"  Bundesagentur: {len(seen)} annunci letti, {found} pertinenti"
        + (f", {skipped} rimandati alla prossima raccolta" if skipped else ""))
