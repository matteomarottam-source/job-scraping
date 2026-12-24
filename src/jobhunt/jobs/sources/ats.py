"""Public job-board APIs of seven ATS (Workday has its own file). No login, no keys: the same JSON (or RSS) the career pages load.

Each fetcher takes a Company and a `prefilter(title, level_hint) -> bool`. Only the boards that are
searched (companies.SEARCHED) use it, to avoid one detail request per posting; the others return the
full board and filtering happens later in score.py.
"""

from __future__ import annotations

import xml.etree.ElementTree as ET
from collections.abc import Callable, Iterator
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

from ..companies import Company
from ..http import FetchError, get_json, get_text
from ..models import Job
from ..score import level_of
from ..text import html_to_text
from . import workday

Prefilter = Callable[[str, str], bool]

# Words for internships and first jobs of any kind, in the languages of the boards.
DEFAULT_SR_QUERIES = ["intern", "internship", "graduate", "junior", "trainee", "stage", "praktikum", "werkstudent",
                      "engineer", "data"]
SR_MAX_PER_QUERY = 200
SR_MAX_DETAILS = 50  # new descriptions per company and run: the rest next time (all the companies share one host)


def _ms_to_date(ms) -> str:
    try:
        return datetime.fromtimestamp(int(ms) / 1000, tz=timezone.utc).strftime("%Y-%m-%d")
    except (TypeError, ValueError):
        return ""


def greenhouse(c: Company, prefilter: Prefilter | None = None) -> Iterator[Job]:
    data = get_json(f"https://boards-api.greenhouse.io/v1/boards/{c.token}/jobs", {"content": "true"})
    for j in data.get("jobs", []):
        locs = [(j.get("location") or {}).get("name", "")]
        locs += [o.get("name", "") for o in j.get("offices", [])]
        location_type = " ".join(str(m.get("value", "")) for m in j.get("metadata") or []
                                 if "location" in str(m.get("name", "")).lower())
        remote = True if "remote" in location_type.lower() else None
        yield Job(
            source="greenhouse", source_id=str(j["id"]), company=c.name,
            title=j.get("title", "").strip(), url=j.get("absolute_url", ""),
            locations=[x for x in dict.fromkeys(locs) if x], remote=remote,
            description=html_to_text(j.get("content")),
            department=", ".join(d.get("name", "") for d in j.get("departments", [])),
            posted_at=(j.get("first_published") or j.get("updated_at") or "")[:10],
            company_category=c.category,
        )


def lever(c: Company, prefilter: Prefilter | None = None) -> Iterator[Job]:
    base = "https://api.eu.lever.co" if c.region == "eu" else "https://api.lever.co"
    data = get_json(f"{base}/v0/postings/{c.token}", {"mode": "json"})
    for j in data:
        cat = j.get("categories") or {}
        locs = cat.get("allLocations") or [cat.get("location", "")]
        parts = [j.get("descriptionPlain", "")]
        for block in j.get("lists") or []:
            parts.append(f"{block.get('text', '')}\n{html_to_text(block.get('content'))}")
        parts.append(j.get("additionalPlain", ""))
        commitment = cat.get("commitment", "") or ""
        yield Job(
            source="lever", source_id=j["id"], company=c.name,
            title=j.get("text", "").strip(), url=j.get("hostedUrl", ""), apply_url=j.get("applyUrl", ""),
            locations=[x for x in locs if x], countries=[j["country"]] if j.get("country") else [],
            remote=(j.get("workplaceType") == "remote") or None,
            description="\n\n".join(p for p in parts if p).strip(),
            department=" / ".join(x for x in (cat.get("department"), cat.get("team")) if x),
            employment_type=commitment,
            level_hint="internship" if "intern" in commitment.lower() else "",
            posted_at=_ms_to_date(j.get("createdAt")), company_category=c.category,
        )


def ashby(c: Company, prefilter: Prefilter | None = None) -> Iterator[Job]:
    data = get_json(f"https://api.ashbyhq.com/posting-api/job-board/{c.token}")
    for j in data.get("jobs", []):
        if j.get("isListed") is False:
            continue
        locs, countries = [j.get("location", "")], []
        for loc in [j] + list(j.get("secondaryLocations") or []):
            addr = ((loc.get("address") or {}).get("postalAddress") or {})
            if addr.get("addressCountry"):
                countries.append(addr["addressCountry"])
            if loc is not j:
                locs.append(loc.get("location", ""))
        employment = j.get("employmentType", "") or ""
        yield Job(
            source="ashby", source_id=j["id"], company=c.name,
            title=j.get("title", "").strip(), url=j.get("jobUrl", ""), apply_url=j.get("applyUrl", ""),
            locations=[x for x in locs if x], countries=countries,
            remote=True if (j.get("isRemote") or j.get("workplaceType") == "Remote") else None,
            description=j.get("descriptionPlain") or html_to_text(j.get("descriptionHtml")),
            department=" / ".join(x for x in (j.get("department"), j.get("team")) if x),
            employment_type=employment, level_hint="internship" if employment == "Intern" else "",
            posted_at=(j.get("publishedAt") or "")[:10], company_category=c.category,
        )


def workable(c: Company, prefilter: Prefilter | None = None) -> Iterator[Job]:
    data = get_json(f"https://apply.workable.com/api/v1/widget/accounts/{c.token}", {"details": "true"})
    for j in data.get("jobs", []):
        locs = [", ".join(x for x in (l.get("city"), l.get("country")) if x)
                for l in j.get("locations") or [] if not l.get("hidden")]
        if not locs:
            locs = [", ".join(x for x in (j.get("city"), j.get("country")) if x)]
        countries = [l["countryCode"] for l in j.get("locations") or [] if l.get("countryCode")]
        experience = (j.get("experience") or "").lower()
        level = "internship" if "intern" in experience else "entry_level" if "entry" in experience else ""
        yield Job(
            source="workable", source_id=j.get("shortcode", ""), company=c.name,
            title=j.get("title", "").strip(), url=j.get("url", ""), apply_url=j.get("application_url", ""),
            locations=[x for x in locs if x], countries=countries,
            remote=True if j.get("telecommuting") else None,
            description=html_to_text(j.get("description")), department=j.get("department", ""),
            employment_type=j.get("employment_type", ""), level_hint=level,
            posted_at=(j.get("published_on") or j.get("created_at") or "")[:10], company_category=c.category,
        )


def smartrecruiters(c: Company, prefilter: Prefilter | None = None, known: dict[str, Job] | None = None,
                    countries: set[str] | None = None) -> Iterator[Job]:
    """`known`: postings already in the database (not fetched again); `countries`: where to look."""
    base = f"https://api.smartrecruiters.com/v1/companies/{c.token}/postings"
    found: dict[str, dict] = {}
    for q in c.queries or DEFAULT_SR_QUERIES:
        offset = 0
        while offset < SR_MAX_PER_QUERY:
            page = get_json(base, {"q": q, "limit": 100, "offset": offset})
            for p in page.get("content", []):
                found.setdefault(p["id"], p)
            offset += 100
            if offset >= page.get("totalFound", 0):
                break
    details_left = SR_MAX_DETAILS
    # internships and first jobs before the titles that say no level, in case the details run out
    for pid, p in sorted(found.items(), key=lambda x: level_of(x[1].get("name", "")) == "unknown"):
        level = (p.get("experienceLevel") or {}).get("id", "")
        if prefilter and not prefilter(p.get("name", ""), level):
            continue
        iso = ((p.get("location") or {}).get("country") or "").upper()
        if countries and iso and iso not in countries:
            continue
        if (old := (known or {}).get(pid)) and old.description:
            old.title = p.get("name", "").strip() or old.title
            yield old
            continue
        if details_left <= 0:
            continue
        details_left -= 1
        try:
            d = get_json(f"{base}/{pid}")
        except FetchError:
            continue
        sections = ((d.get("jobAd") or {}).get("sections") or {})
        desc = "\n\n".join(f"{s.get('title', '')}\n{html_to_text(s.get('text'))}"
                           for s in sections.values() if s.get("text"))
        loc = p.get("location") or {}
        yield Job(
            source="smartrecruiters", source_id=pid, company=c.name,
            title=p.get("name", "").strip(), url=d.get("postingUrl", ""), apply_url=d.get("applyUrl", ""),
            locations=[loc.get("fullLocation", "")] if loc.get("fullLocation") else [],
            countries=[loc["country"].upper()] if loc.get("country") else [],
            remote=True if loc.get("remote") else None, description=desc,
            department=((p.get("department") or {}).get("label", "")),
            employment_type=((p.get("typeOfEmployment") or {}).get("label", "")),
            level_hint=level, posted_at=(p.get("releasedDate") or "")[:10], company_category=c.category,
        )


TT = "{https://teamtailor.com/locations}"


def _rfc822_to_date(value: str) -> str:
    try:
        return parsedate_to_datetime(value).strftime("%Y-%m-%d")
    except (TypeError, ValueError):
        return ""


def teamtailor(c: Company, prefilter: Prefilter | None = None) -> Iterator[Job]:
    """Teamtailor boards (common in the Nordics): the public RSS feed at <token>.teamtailor.com/jobs.rss."""
    url = f"https://{c.token}.teamtailor.com/jobs.rss"
    try:
        root = ET.fromstring(get_text(url))
    except ET.ParseError:
        raise FetchError(url, None, "bad RSS") from None
    for item in root.iter("item"):
        locs, countries = [], []
        for loc in item.iter(f"{TT}location"):
            city, country = loc.findtext(f"{TT}city", ""), loc.findtext(f"{TT}country", "")
            locs.append(", ".join(x for x in (city, country) if x) or loc.findtext(f"{TT}name", ""))
        remote_status = (item.findtext("remoteStatus") or "").lower()
        yield Job(
            source="teamtailor", source_id=item.findtext("guid") or item.findtext("link") or "",
            company=c.name, title=(item.findtext("title") or "").strip(), url=item.findtext("link") or "",
            locations=[x for x in dict.fromkeys(locs) if x], countries=countries,
            remote=True if remote_status == "fully" else None,
            description=html_to_text(item.findtext("description")),
            department=item.findtext(f"{TT}department") or "",
            posted_at=_rfc822_to_date(item.findtext("pubDate") or ""), company_category=c.category,
        )


FETCHERS = {"greenhouse": greenhouse, "lever": lever, "ashby": ashby,
            "workable": workable, "smartrecruiters": smartrecruiters, "teamtailor": teamtailor, "workday": workday.fetch}


def probe(slug: str) -> list[tuple[str, str, int]]:
    """Find which public ATS board answers for `slug`. Returns (ats, region, open_jobs)."""
    hits: list[tuple[str, str, int]] = []
    checks = [
        ("greenhouse", "", f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs", None,
         lambda d: len(d.get("jobs", []))),
        ("lever", "", f"https://api.lever.co/v0/postings/{slug}", {"mode": "json"}, len),
        ("lever", "eu", f"https://api.eu.lever.co/v0/postings/{slug}", {"mode": "json"}, len),
        ("ashby", "", f"https://api.ashbyhq.com/posting-api/job-board/{slug}", None,
         lambda d: len(d.get("jobs", []))),
        ("workable", "", f"https://apply.workable.com/api/v1/widget/accounts/{slug}", None,
         lambda d: len(d.get("jobs", []))),
        ("smartrecruiters", "", f"https://api.smartrecruiters.com/v1/companies/{slug}/postings",
         {"limit": 1}, lambda d: d.get("totalFound", 0)),
    ]
    for ats, region, url, params, count in checks:
        try:
            data = get_json(url, params, timeout=20, retries=1)
        except FetchError:
            continue
        n = count(data)
        if ats == "smartrecruiters" and n == 0:  # SR answers 200 for any name
            continue
        hits.append((ats, region, n))
    try:
        n = get_text(f"https://{slug}.teamtailor.com/jobs.rss", timeout=20, retries=1).count("<item>")
        if n:
            hits.append(("teamtailor", "", n))
    except FetchError:
        pass
    return hits
