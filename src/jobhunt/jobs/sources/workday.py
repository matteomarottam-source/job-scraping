"""Workday career sites: where most large industrial, medical and aerospace companies post.

Same public JSON the career pages load, no login. These boards hold thousands of postings, so they are
searched, never read whole: a few words that mean internship or first job, only in the countries the
user looks in. The list has no description: it is fetched once per new posting whose title passes the
check, up to MAX_DETAILS a run.

A site whose robots.txt keeps crawlers out is not read (checked every time, before anything else).
"""

from __future__ import annotations

import re
import urllib.robotparser
from collections.abc import Callable, Iterator
from datetime import date

from ..companies import Company
from ..http import FetchError, get_json, get_text, post_json
from ..location import detect_countries
from ..models import Job
from ..score import level_of
from ..text import html_to_text

SOURCE = "workday"
QUERIES = ["intern", "internship", "graduate", "junior", "trainee", "stage", "praktikum", "werkstudent"]
PAGE = 20           # the most a page can hold
MAX_PAGES = 4       # per search: the best matches come first
MAX_DETAILS = 60    # new descriptions per company and run
_MANY = re.compile(r"^\d+ \w+", re.I)  # "2 Locations"


def _allowed(host: str, site: str, path: str) -> bool:
    try:
        robots = get_text(f"{host}/robots.txt", timeout=20, retries=1)
    except FetchError as e:
        return e.status == 404  # no rules at all; any other failure: do not guess
    p = urllib.robotparser.RobotFileParser()
    p.parse(robots.splitlines())
    return p.can_fetch("jobhunt", f"{host}/{site}/job/x") and p.can_fetch("jobhunt", f"{host}{path}")


def _facets(facets: list[dict]) -> Iterator[tuple[str, list[dict]]]:
    for f in facets or []:
        values = f.get("values") or []
        if values and "facetParameter" in values[0]:
            yield from _facets(values)
        else:
            yield f.get("facetParameter", ""), values


def country_filter(facets: list[dict], countries: set[str]) -> dict[str, list[str]] | None:
    """The site's own country filter set to `countries`: {parameter: [ids]}. Every company names the
    parameter its own way, so it is the first one whose values are countries. {} = the site has no such
    filter; None = it has one and none of the countries is in it."""
    for param, values in _facets(facets):
        named = [(detect_countries([], [v.get("descriptor", "")]), v.get("id")) for v in values]
        known = [(iso[0], i) for iso, i in named if iso and i]
        if len(known) >= 3 and len(known) * 2 > len(values):
            ids = [i for iso, i in known if iso in countries]
            return {param: ids} if ids else None
    return {}


def fetch(c: Company, prefilter: Callable[[str, str], bool] | None = None, known: dict[str, Job] | None = None,
          countries: set[str] | None = None) -> Iterator[Job]:
    """`known`: postings already in the database by source_id (their description is not fetched again);
    `countries`: ISO codes to look in (None: everywhere)."""
    host = f"https://{c.token}.{c.region}.myworkdayjobs.com"
    path = f"/wday/cxs/{c.token}/{c.site}"
    if not _allowed(host, c.site, path):
        raise FetchError(host, None, "robots.txt non permette la lettura")
    known = known or {}

    def search(text: str, offset: int, facets: dict) -> dict:
        return post_json(f"{host}{path}/jobs", {"appliedFacets": facets, "limit": PAGE, "offset": offset, "searchText": text})

    facets: dict[str, list[str]] = {}
    if countries:
        chosen = country_filter(search("", 0, {}).get("facets") or [], countries)
        if chosen is None:
            return
        facets = chosen
    found: dict[str, dict] = {}
    for q in c.queries or QUERIES:
        for page in range(MAX_PAGES):
            items = search(q, page * PAGE, facets).get("jobPostings") or []
            good = [p for p in items if p.get("externalPath") and p.get("title")
                    and (prefilter is None or prefilter(p["title"], ""))]
            for p in good:
                found.setdefault(p["externalPath"], p)
            if len(items) < PAGE or not good:  # sorted by relevance: a page with nothing ends the search
                break

    details_left = MAX_DETAILS
    # internships and first jobs before the titles that say no level, in case the details run out
    for ext, p in sorted(found.items(), key=lambda x: level_of(x[1]["title"]) == "unknown"):
        sid = f"{c.token}/{ext.rsplit('/', 1)[-1]}"
        if (old := known.get(sid)) and old.description:
            old.title = p["title"].strip()
            yield old
            continue
        where = p.get("locationsText") or ""
        if countries and (seen := detect_countries([where])) and not set(seen) & countries:
            continue
        if details_left <= 0:
            continue  # next run
        details_left -= 1
        try:
            info = get_json(f"{host}{path}{ext}").get("jobPostingInfo") or {}
        except FetchError:
            continue
        job = _job(c, sid, p, info, host)
        if not countries or not job.countries or set(job.countries) & countries:
            yield job


def _job(c: Company, sid: str, item: dict, info: dict, host: str) -> Job:
    country = info.get("country") or {}
    req = (info.get("jobRequisitionLocation") or {}).get("country") or {}
    iso = detect_countries([], [req.get("alpha2Code") or country.get("descriptor") or ""])
    name = country.get("descriptor") or ""
    places = [x for x in [info.get("location"), *(info.get("additionalLocations") or [])] if x]
    if not places and (text := item.get("locationsText")) and not _MANY.match(text):
        places = [text]
    locations = [f"{pl}, {name}" if i == 0 and name and name.lower() not in pl.lower() else pl
                 for i, pl in enumerate(places)] or ([name] if name else [])
    posted = (info.get("startDate") or "")[:10]
    url = info.get("externalUrl") or f"{host}/{c.site}{item['externalPath']}"
    remote = (info.get("remoteType") or "").lower()
    return Job(
        source=SOURCE, source_id=sid, company=c.name, title=(info.get("title") or item["title"]).strip(),
        url=url, apply_url=url, locations=list(dict.fromkeys(locations)), countries=iso,
        remote=True if remote in ("remote", "fully remote") else None,
        description=html_to_text(info.get("jobDescription") or ""), employment_type=info.get("timeType") or "",
        posted_at=posted if posted <= date.today().isoformat() else "", company_category=c.category,
    )
