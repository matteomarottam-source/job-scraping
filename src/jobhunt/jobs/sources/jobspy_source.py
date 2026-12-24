"""Job boards through JobSpy, as a guest (never logged in), at low volume.

Each run takes the next `queries_per_run` (term x location) pairs from config/search.yaml
in rotation, so over a few runs everything is covered without hammering any site.
"""

from __future__ import annotations

import math
import random
import time
from collections.abc import Iterator
from dataclasses import dataclass, replace

from ..location import COUNTRIES, detect_countries
from ..models import Job
from ..text import html_to_text
from ...prefs import TRACKS

# Indeed wants its own country names; LinkedIn takes the plain English one.
_INDEED = {"GB": "uk", "US": "usa", "CZ": "czech republic", "AE": "united arab emirates", "KR": "south korea"}
# Countries Indeed has no site for: searched on LinkedIn only.
_NO_INDEED = {"BG", "HR", "CY", "EE", "LV", "LT", "MT", "SK", "SI", "IS", "LI", "RS"}


@dataclass
class Query:
    term: str
    location: str
    country_indeed: str
    category: str = ""   # set for sector searches: results get this company category
    place: str = ""      # set for searches around one of the user's places: results are "near" it
    distance: int = 0    # miles around the place (0: the site's default)


def build_queries(cfg: dict) -> list[Query]:
    """Every term in every location. A run takes only the next few, so they are laid out for variety:
    each query is another location with another term (hence another role), not one country at a time."""
    locs = [(loc, loc.get("terms") or cfg.get("terms", [])) for loc in cfg.get("locations", [])]
    out = []
    for turn in range(max((len(terms) for _, terms in locs), default=0)):
        for i, (loc, terms) in enumerate(locs):
            if turn < len(terms):
                out.append(Query(terms[(turn + i) % len(terms)], loc["location"], loc.get("country_indeed", ""),
                                 place=loc.get("place", ""), distance=loc.get("distance", 0)))
    return out


def search_location(iso: str) -> dict:
    """ISO code -> a JobSpy location ({location, country_indeed})."""
    name = COUNTRIES.get(iso, (iso,))[0]
    pretty = {"GB": "United Kingdom", "US": "United States", "CZ": "Czech Republic"}.get(iso, name.title())
    return {"location": pretty, "country_indeed": "" if iso in _NO_INDEED else _INDEED.get(iso, name)}


def place_location(place) -> dict:
    """One of the user's places -> a JobSpy location searched within its radius."""
    loc = search_location(place.country)
    return {"location": f"{place.name}, {loc['location']}", "country_indeed": loc["country_indeed"],
            "distance": max(5, round(place.radius_km / 1.609)), "place": place.name}


def country_locations(defaults: list[dict], countries) -> list[dict]:
    """Where to search when the user chose countries: every one of them, their favourites first, then
    the rest, then home. Within each group the config's own order goes first, then the rest as the
    user listed them."""
    by_iso = {}
    for loc in defaults:
        for iso in detect_countries([loc.get("location", "")]):
            by_iso.setdefault(iso, loc)
    rank = {iso: i for i, iso in enumerate(by_iso)}
    out: dict[str, dict] = {}
    for group in (countries.favorites, countries.first, [countries.home] if countries.home else []):
        for iso in sorted(group, key=lambda c: rank.get(c, len(rank))):
            if iso in by_iso or iso in COUNTRIES:  # a code the boards would not understand is skipped
                out.setdefault(iso, by_iso.get(iso) or search_location(iso))
    return list(out.values()) or list(defaults)


def role_terms(roles: dict, prefs) -> list[str]:
    """The searches of the roles the user chose, taken one per role in turn (their first role first),
    so a short rotation already covers every role. Their own roles search their names."""
    per_role = []
    for key in prefs.roles or TRACKS:
        custom = next((r for r in prefs.custom_roles if r.id == key), None)
        per_role.append([custom.label] if custom else list(roles.get(key) or []))
    out: list[str] = []
    for i in range(max((len(t) for t in per_role), default=0)):
        out += [t[i] for t in per_role if i < len(t)]
    return list(dict.fromkeys(out))


def search_config(cfg: dict, prefs) -> dict:
    """config/search.yaml adjusted to the user's preferences: their terms; their places, or else
    every country they chose; sector searches only for the sectors they love."""
    cfg = dict(cfg)
    if prefs.search.terms:
        cfg["terms"] = list(prefs.search.terms)
    elif terms := role_terms(cfg.get("roles") or {}, prefs):
        cfg["terms"] = terms
    if prefs.places:
        cfg["locations"] = [place_location(pl) for pl in prefs.places]
    else:
        cfg["locations"] = country_locations(cfg.get("locations", []), prefs.countries)
    local = cfg.get("local_roles") or {}
    if local and not prefs.search.terms:  # the country's own language first, then English
        for i, loc in enumerate(cfg["locations"]):
            iso = next(iter(detect_countries([loc.get("country_indeed") or loc["location"], loc["location"]])), "")
            only_builtin = replace(prefs, custom_roles=[], roles=[r for r in prefs.roles if r in TRACKS]) if prefs.roles else prefs
            if iso in local and (not prefs.roles or only_builtin.roles):
                own = role_terms(local[iso], only_builtin)
                cfg["locations"][i] = {**loc, "terms": list(dict.fromkeys([*own, *cfg.get("terms", [])]))}
    sec = cfg.get("sectors")
    if isinstance(sec, dict):
        cfg["sectors"] = {k: v for k, v in sec.items()
                          if k in ("per_run", "locations") or k in prefs.sectors.love}
    return cfg


def build_sector_queries(cfg: dict) -> list[Query]:
    """The `sectors:` block: searches for the industries the user loves, interleaved by sector."""
    sec = cfg.get("sectors") or {}
    sectors = [k for k, v in sec.items() if k not in ("per_run", "locations") and isinstance(v, list)]
    per_sector = [[(term, sector) for term in sec.get(sector, [])] for sector in sectors]
    interleaved = [pair for group in zip(*per_sector) for pair in group]
    longest = max((len(g) for g in per_sector), default=0)
    shortest = min((len(g) for g in per_sector), default=0)
    for group in per_sector:  # the tails zip() left out
        interleaved += group[shortest:longest]
    return [Query(term, loc["location"], loc.get("country_indeed", ""), sector)
            for term, sector in interleaved for loc in sec.get("locations", [])]


def _clean(value) -> str:
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return ""
    return str(value).strip()


def run_queries(queries: list[Query], cfg: dict, log=print) -> Iterator[Job]:
    try:
        from jobspy import scrape_jobs
    except ImportError as e:
        raise RuntimeError("JobSpy is not installed: uv sync --extra jobspy") from e

    sites = list(cfg.get("sites", ["indeed", "linkedin"]))
    low, high = cfg.get("delay_seconds", [5, 10])
    for i, q in enumerate(queries):
        if i:
            time.sleep(random.uniform(low, high))
        use_sites = [s for s in sites if s != "indeed" or q.country_indeed]
        if not use_sites:
            continue
        try:
            df = scrape_jobs(
                site_name=use_sites, search_term=q.term, location=q.location,
                country_indeed=q.country_indeed or "usa", results_wanted=cfg.get("results_per_query", 15),
                hours_old=cfg.get("hours_old", 336), fetch_description=False,
                **({"distance": q.distance} if q.distance else {}),
                # HTML, turned into text below like the other sources: "plain" would lose every line break
                description_format="html", verbose=0,
            )
        except Exception as e:  # one failing board must not stop the run
            log(f"  jobspy '{q.term}' @ {q.location}: {type(e).__name__}: {e}")
            continue
        for site, err in (df.attrs.get("errors") or {}).items():
            log(f"  jobspy {site} '{q.term}' @ {q.location}: {err}")
            # a 429 means the site is throttling us: leave it alone for the rest of the run
            if "429" in str(err) and site in sites:
                sites.remove(site)
                log(f"  jobspy {site}: limite raggiunto, salto {site} fino alla prossima raccolta")
        log(f"  jobspy '{q.term}' @ {q.location}: {len(df)} annunci")
        for r in df.to_dict("records"):
            site = _clean(r.get("site")) or "board"
            remote = r.get("is_remote")
            yield Job(
                source=f"jobspy:{site}", source_id=_clean(r.get("id")) or _clean(r.get("job_url")),
                company=_clean(r.get("company")) or "?", title=_clean(r.get("title")),
                url=_clean(r.get("job_url")), apply_url=_clean(r.get("job_url_direct")),
                locations=[_clean(r.get("location"))] if _clean(r.get("location")) else [q.location],
                remote=bool(remote) if isinstance(remote, bool) else None,
                description=html_to_text(_clean(r.get("description"))), employment_type=_clean(r.get("job_type")),
                level_hint=_clean(r.get("job_level")).lower().replace(" ", "_"),
                posted_at=_clean(r.get("date_posted"))[:10], company_category=q.category,
                near=[q.place] if q.place else [],
            )
