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
TRACKS = {
    "ai_eng": "AI e machine learning engineering",
    "ai_product": "Prodotto e soluzioni AI",
    "data": "Data science e analisi dati",
    "product": "Prodotto, strategia e soluzioni",
    "swe": "Sviluppo software",
    "consulting": "Consulenza e strategia",
    "engineering": "Ingegneria (meccanica, industriale, R&D…)",
    "operations": "Operations, supply chain e progetti",
    "finance": "Finanza e controllo",
}
RANK_POINTS = [40, 30, 22, 18, 12, 10, 8, 6, 5]

AGENTS = ("claude", "codex", "gemini")
LEVELS = ("internship", "graduate")

EU_EEA_CH = ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "LV", "LT",
             "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "CH", "NO", "IS", "LI"]

# Languages the scorer can spot in a posting (ISO 639-1 -> name in English, as postings write it).
LANGUAGES = {
    "en": "english", "it": "italian", "de": "german", "fr": "french", "es": "spanish", "pt": "portuguese",
    "nl": "dutch", "sv": "swedish", "da": "danish", "no": "norwegian", "fi": "finnish", "pl": "polish",
    "cs": "czech", "ja": "japanese", "zh": "chinese", "ko": "korean", "he": "hebrew", "ar": "arabic",
    "el": "greek", "hu": "hungarian", "ro": "romanian",
}

DEFAULT_SKILLS = ["python", "llm", "large language model", "pytorch", "scikit-learn", "sklearn", "sql", "rag",
                  "retrieval", "langchain", "llamaindex", "claude", "openai", "agents", "evaluation", "prompt",
                  "embeddings", "fine-tun", "transformers", "hugging face", "xgboost", "statistics", "pandas"]


@dataclass
class Countries:
    first: list[str] = field(default_factory=lambda: list(EU_EEA_CH))   # tier A: where you want to go
    also: list[str] = field(default_factory=lambda: ["GB"])             # tier B: fine, with a visa
    home: str = "IT"                                                    # your country (counts less unless in first)


@dataclass
class Sectors:
    love: list[str] = field(default_factory=lambda: ["sports", "music", "film"])   # +10
    like: list[str] = field(default_factory=lambda: ["gaming"])                     # +5


@dataclass
class Search:
    terms: list[str] = field(default_factory=list)      # empty = config/search.yaml
    countries: list[str] = field(default_factory=list)  # ISO codes; empty = config/search.yaml


@dataclass
class Prefs:
    agent: str = "claude"
    roles: list[str] = field(default_factory=lambda: ["ai_eng", "ai_product", "data", "product", "swe"])
    levels: list[str] = field(default_factory=lambda: list(LEVELS))
    countries: Countries = field(default_factory=Countries)
    languages: list[str] = field(default_factory=lambda: ["en", "it", "pt", "es"])
    sectors: Sectors = field(default_factory=Sectors)
    skills: list[str] = field(default_factory=lambda: list(DEFAULT_SKILLS))
    start_year: int = 2027
    duration_months: int = 6
    enrolled: bool = False     # still a student during the internship (then "must be enrolled" is fine)
    search: Search = field(default_factory=Search)

    def rank(self, track: str) -> int | None:
        return self.roles.index(track) if track in self.roles else None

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
    p.roles = _strs(d.get("roles"), p.roles, TRACKS) or p.roles
    p.levels = _strs(d.get("levels"), p.levels, LEVELS) or p.levels
    c = d.get("countries") or {}
    if isinstance(c, dict):
        p.countries.first = _strs(c.get("first"), p.countries.first, upper=True)
        p.countries.also = _strs(c.get("also"), p.countries.also, upper=True)
        if isinstance(c.get("home"), str):
            p.countries.home = c["home"].strip().upper()
    p.languages = _strs(d.get("languages"), p.languages, LANGUAGES) or p.languages
    s = d.get("sectors") or {}
    if isinstance(s, dict):
        p.sectors.love = _strs(s.get("love"), p.sectors.love)
        p.sectors.like = _strs(s.get("like"), p.sectors.like)
    p.skills = [x.lower() for x in _strs(d.get("skills"), p.skills)]
    for key in ("start_year", "duration_months"):
        if isinstance(d.get(key), int) and not isinstance(d.get(key), bool):
            setattr(p, key, d[key])
    if isinstance(d.get("enrolled"), bool):
        p.enrolled = d["enrolled"]
    q = d.get("search") or {}
    if isinstance(q, dict):
        p.search.terms = _strs(q.get("terms"), [])
        p.search.countries = _strs(q.get("countries"), [], upper=True)
    return p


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
