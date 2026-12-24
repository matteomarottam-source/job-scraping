"""What the user is looking for (HOME/settings.json), with defaults that match the original setup.

The dashboard's Settings page writes the file; the onboarding interview prefills it. Every field is
optional: a missing or malformed value falls back to its default, so a half-written file never
stops the app.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field

from . import paths

# Role tracks the scorer knows. The order in Prefs.roles is the priority: first = most points.
# They are grouped as the Settings page shows them; no group and no role is the "main" one.
TRACK_GROUPS = {
    "Ingegneria": {
        "mechanical": "Ingegneria meccanica e dei veicoli",
        "aerospace": "Ingegneria aerospaziale",
        "biomedical": "Ingegneria biomedica e dispositivi medici",
        "electronics": "Ingegneria elettronica ed elettrica",
        "automation": "Automazione, robotica e meccatronica",
        "chemical": "Ingegneria chimica, di processo e dei materiali",
        "civil": "Ingegneria civile, edile e ambientale",
        "energy": "Ingegneria energetica e impianti",
        "industrial": "Ingegneria gestionale, produzione e qualità",
        "engineering": "Ingegneria, qualsiasi ramo",
    },
    "Informatica e dati": {
        "swe": "Sviluppo software",
        "it_security": "Sistemi, reti e cybersecurity",
        "data": "Data science e analisi dati",
        "ai_eng": "AI e machine learning engineering",
        "ai_product": "Prodotto e soluzioni AI",
    },
    "Business": {
        "consulting": "Consulenza e strategia",
        "product": "Prodotto, strategia e soluzioni",
        "operations": "Operations, supply chain e progetti",
        "finance": "Finanza e controllo",
    },
}
TRACKS = {key: label for group in TRACK_GROUPS.values() for key, label in group.items()}
# The single branches: someone who chose one of them also gets the titles that name none ("Graduate Engineer").
BRANCHES = tuple(k for k in TRACK_GROUPS["Ingegneria"] if k != "engineering")
RANK_POINTS = [40, 30, 22, 18, 12, 10, 8, 6, 5]
NO_ROLE_POINTS = 20  # the user has not chosen any role yet: every role counts the same

AGENTS = ("claude", "codex", "gemini")
# internship: tirocinio; graduate: primo lavoro, neolaureati, junior; experienced: con esperienza.
LEVELS = ("internship", "graduate", "experienced")
CONTRACTS = {
    "permanent": "Tempo indeterminato",
    "fixed_term": "Tempo determinato",
    "freelance": "Libera professione",
    "apprenticeship": "Apprendistato",
}
HOURS = {"full_time": "Tempo pieno", "part_time": "Part-time"}

EU_EEA_CH = ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "LV", "LT",
             "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "CH", "NO", "IS", "LI"]

# Languages the scorer can spot in a posting (ISO 639-1 -> name in English, as postings write it).
LANGUAGES = {
    "en": "english", "it": "italian", "de": "german", "fr": "french", "es": "spanish", "pt": "portuguese",
    "nl": "dutch", "sv": "swedish", "da": "danish", "no": "norwegian", "fi": "finnish", "pl": "polish",
    "cs": "czech", "ja": "japanese", "zh": "chinese", "ko": "korean", "he": "hebrew", "ar": "arabic",
    "el": "greek", "hu": "hungarian", "ro": "romanian", "th": "thai", "vi": "vietnamese", "ru": "russian",
}

# Language of the CV, letter and answers /tailor writes. auto: Italian for a posting in Italian, else English.
CV_LANGUAGES = {"auto": "come l'annuncio", "it": "italiano", "en": "inglese"}



@dataclass
class CustomRole:
    """A role written for this user (usually by the agent, from the CV): any job, not only the tracks
    above. It matches a posting when one of its words is in the title and none of `exclude` is."""
    id: str                                            # r1, r2...: what `roles` and the offers refer to
    label: str                                         # "Infermiera di reparto"
    words: list[str] = field(default_factory=list)     # title words in every useful language
    exclude: list[str] = field(default_factory=list)   # title words that mean another job


@dataclass
class Place:
    """A town or area where the user wants to work. The towns in `words` count as the same place
    (an offer in Modica is fine for "Ragusa e provincia"). Searches use the name and the radius."""
    name: str
    words: list[str] = field(default_factory=list)
    radius_km: int = 25
    country: str = "IT"


@dataclass
class Countries:
    first: list[str] = field(default_factory=lambda: [*EU_EEA_CH, "GB"])  # where to look for offers
    favorites: list[str] = field(default_factory=list)                    # a few of those, a small bonus
    home: str = "IT"   # your country: together with it, the countries where you need no visa


# Countries where an EU citizen works without a visa (EU, EEA, Switzerland).
FREE_MOVEMENT = {*EU_EEA_CH, "IT"}


def visa_free(iso: str, home: str) -> bool:
    """Can someone from `home` work in `iso` without a visa? Free movement inside EU/EEA/CH; elsewhere
    only at home."""
    return iso == home or (home in FREE_MOVEMENT and iso in FREE_MOVEMENT)


@dataclass
class Sectors:
    love: list[str] = field(default_factory=list)   # +6
    like: list[str] = field(default_factory=list)   # +3


@dataclass
class Search:
    terms: list[str] = field(default_factory=list)  # empty = the user's own role names, else config/search.yaml


@dataclass
class Prefs:
    agent: str = "claude"
    roles: list[str] = field(default_factory=list)  # in order of priority; empty = not chosen yet, all the same
    custom_roles: list[CustomRole] = field(default_factory=list)
    levels: list[str] = field(default_factory=lambda: ["internship", "graduate"])
    experience_years: int = 0  # years of work in the field, against "3+ years of experience"
    contracts: list[str] = field(default_factory=list)  # wanted contracts (CONTRACTS); empty = any
    hours: list[str] = field(default_factory=list)      # full_time / part_time; empty = any
    nights_ok: bool = True                              # night shifts are fine
    places: list[Place] = field(default_factory=list)   # set = only offers in these places (or remote)
    remote_ok: bool = True
    countries: Countries = field(default_factory=Countries)
    languages: list[str] = field(default_factory=lambda: ["en", "it"])
    cv_language: str = "auto"  # CV_LANGUAGES
    sectors: Sectors = field(default_factory=Sectors)
    skills: list[str] = field(default_factory=list)
    start_year: int = 2027
    duration_months: int = 6
    enrolled: bool = False     # still a student during the internship (then "must be enrolled" is fine)
    search: Search = field(default_factory=Search)

    def rank(self, track: str) -> int | None:
        if not self.roles:
            return 0 if track in TRACKS else None
        return self.roles.index(track) if track in self.roles else None

    def best_role(self, candidates: list[str]) -> tuple[str, int] | None:
        """The candidate role the user ranks highest, with its rank. An engineering title that names no
        branch ("Graduate Engineer") is a candidate for whoever chose any branch, one step below it."""
        ranked = [(r, i, t) for i, t in enumerate(candidates) if (r := self.rank(t)) is not None]
        if ranked:
            rank, _, track = min(ranked)
            return track, rank
        if "engineering" in candidates and not any(b in candidates for b in BRANCHES):
            first = next((i for i, r in enumerate(self.roles) if r in BRANCHES), None)
            if first is not None:
                return "engineering", first + 1
        return None

    def role_label(self, key: str) -> str:
        return TRACKS.get(key) or next((r.label for r in self.custom_roles if r.id == key), key)

    def to_dict(self) -> dict:
        return asdict(self)


def _strs(value, default: list[str], allowed=None, upper=False) -> list[str]:
    if not isinstance(value, list):
        return default
    out = []
    for v in value:
        if isinstance(v, str) and v.strip():
            v = v.strip().upper() if upper else v.strip()
            if (allowed is None or v in allowed) and v not in out:
                out.append(v)
    return out


def from_dict(d: dict) -> Prefs:
    p = Prefs()
    if not isinstance(d, dict):
        return p
    if d.get("agent") in AGENTS:
        p.agent = d["agent"]
    p.custom_roles = _custom_roles(d.get("custom_roles"))
    p.roles = _strs(d.get("roles"), p.roles, set(TRACKS) | {r.id for r in p.custom_roles}) or p.roles
    p.levels = _strs(d.get("levels"), p.levels, LEVELS) or p.levels
    p.contracts = _strs(d.get("contracts"), [], CONTRACTS)
    p.hours = _strs(d.get("hours"), [], HOURS)
    p.places = _places(d.get("places"))
    for key in ("nights_ok", "remote_ok"):
        if isinstance(d.get(key), bool):
            setattr(p, key, d[key])
    c = d.get("countries") or {}
    if isinstance(c, dict):
        first = _strs(c.get("first"), p.countries.first, upper=True)
        # older settings had a second list, "also" (fine with a visa): it is now part of the one list
        p.countries.first = first + [x for x in _strs(c.get("also"), [], upper=True) if x not in first]
        p.countries.favorites = [x for x in _strs(c.get("favorites"), [], upper=True) if x in p.countries.first]
        if isinstance(c.get("home"), str):
            p.countries.home = c["home"].strip().upper()
    p.languages = _strs(d.get("languages"), p.languages, LANGUAGES) or p.languages
    if d.get("cv_language") in CV_LANGUAGES:
        p.cv_language = d["cv_language"]
    s = d.get("sectors") or {}
    if isinstance(s, dict):
        p.sectors.love = _strs(s.get("love"), p.sectors.love)
        p.sectors.like = _strs(s.get("like"), p.sectors.like)
    p.skills = [x.lower() for x in _strs(d.get("skills"), p.skills)]
    for key in ("start_year", "duration_months", "experience_years"):
        if isinstance(d.get(key), int) and not isinstance(d.get(key), bool):
            setattr(p, key, d[key])
    if isinstance(d.get("enrolled"), bool):
        p.enrolled = d["enrolled"]
    q = d.get("search") or {}
    if isinstance(q, dict):
        p.search.terms = _strs(q.get("terms"), [])
    return p


def _words(value) -> list[str]:
    return [w.lower() for w in _strs(value, [])]


def _custom_roles(value) -> list[CustomRole]:
    out: list[CustomRole] = []
    for i, r in enumerate(value if isinstance(value, list) else []):
        if not isinstance(r, dict) or not isinstance(r.get("label"), str) or not r["label"].strip():
            continue
        rid = r.get("id") if isinstance(r.get("id"), str) and r["id"].strip() else f"r{i + 1}"
        if rid in TRACKS or any(o.id == rid for o in out):
            continue
        label = r["label"].strip()
        out.append(CustomRole(rid.strip(), label, _words(r.get("words")) or [label.lower()], _words(r.get("exclude"))))
    return out


def _places(value) -> list[Place]:
    out: list[Place] = []
    for r in value if isinstance(value, list) else []:
        if not isinstance(r, dict) or not isinstance(r.get("name"), str) or not r["name"].strip():
            continue
        radius = r.get("radius_km")
        country = r.get("country") if isinstance(r.get("country"), str) and len(r["country"].strip()) == 2 else "IT"
        out.append(Place(r["name"].strip(), _words(r.get("words")),
                         radius if isinstance(radius, int) and not isinstance(radius, bool) and radius > 0 else 25,
                         country.strip().upper()))
    return out


_cache: Prefs | None = None


def load(refresh: bool = False) -> Prefs:
    """The user's preferences (read once per process)."""
    global _cache
    if _cache is None or refresh:
        try:
            raw = json.loads(paths.settings_path().read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raw = {}
        _cache = from_dict(raw)
    return _cache


def use(p: Prefs | None) -> None:
    """Set the preferences for this process (tests, or a caller that already has them)."""
    global _cache
    _cache = p
