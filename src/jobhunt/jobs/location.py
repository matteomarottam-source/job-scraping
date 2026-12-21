"""Location strings -> ISO countries -> priority tier.

Tiers come from the countries the user chose (prefs.Countries) and from where they need a visa:
  A  = a chosen country where they work without a visa (EU/EEA/Switzerland for an EU citizen)
  IT = their own country
  B  = a chosen country that needs a visa (USA, Japan... for an EU citizen)
  C  = a country they did not choose (not shown)
  ?  = could not tell
"""

from __future__ import annotations

import re

from ..prefs import Prefs, visa_free
from ..prefs import load as load_prefs

COUNTRIES: dict[str, tuple[str, ...]] = {
    "AT": ("austria", "österreich"), "BE": ("belgium", "belgique", "belgië"), "BG": ("bulgaria",),
    "HR": ("croatia",), "CY": ("cyprus",), "CZ": ("czech republic", "czechia"), "DK": ("denmark", "danmark"),
    "EE": ("estonia",), "FI": ("finland", "suomi"), "FR": ("france",), "DE": ("germany", "deutschland"),
    "GR": ("greece",), "HU": ("hungary",), "IE": ("ireland",), "IT": ("italy", "italia"),
    "LV": ("latvia",), "LT": ("lithuania",), "LU": ("luxembourg",), "MT": ("malta",),
    "NL": ("netherlands", "the netherlands", "nederland", "holland"), "PL": ("poland", "polska"),
    "PT": ("portugal",), "RO": ("romania",), "SK": ("slovakia",), "SI": ("slovenia",),
    "ES": ("spain", "españa", "espana"), "SE": ("sweden", "sverige"),
    "CH": ("switzerland", "schweiz", "suisse", "svizzera"), "NO": ("norway", "norge"), "IS": ("iceland",), "LI": ("liechtenstein",),
    "GB": ("united kingdom", "uk", "england", "scotland", "wales", "great britain", "northern ireland"),
    "US": ("united states", "usa", "u.s.", "united states of america"), "CA": ("canada",),
    "SG": ("singapore",), "JP": ("japan",), "IN": ("india",), "IL": ("israel",), "AE": ("united arab emirates", "uae"),
    "AU": ("australia",), "CN": ("china",), "KR": ("south korea", "korea"), "BR": ("brazil", "brasil"),
    "MX": ("mexico",), "AR": ("argentina",), "TR": ("turkey", "türkiye"), "UA": ("ukraine",), "RS": ("serbia",),
    "HK": ("hong kong",), "TW": ("taiwan",), "ZA": ("south africa",), "SA": ("saudi arabia",), "QA": ("qatar",),
    "PH": ("philippines",), "MA": ("morocco", "maroc"), "CR": ("costa rica",), "CO": ("colombia",),
    "CL": ("chile",), "PE": ("peru",), "EG": ("egypt",), "NG": ("nigeria",), "KE": ("kenya",),
    "MY": ("malaysia",), "ID": ("indonesia",), "TH": ("thailand",), "VN": ("vietnam", "viet nam"),
    "NZ": ("new zealand",), "PK": ("pakistan",),
}

CITIES: dict[str, str] = {
    "vienna": "AT", "wien": "AT", "brussels": "BE", "antwerp": "BE", "ghent": "BE", "sofia": "BG",
    "zagreb": "HR", "prague": "CZ", "praha": "CZ", "brno": "CZ", "copenhagen": "DK", "københavn": "DK",
    "aarhus": "DK", "tallinn": "EE", "helsinki": "FI", "espoo": "FI", "tampere": "FI", "paris": "FR",
    "lyon": "FR", "toulouse": "FR", "marseille": "FR", "nice": "FR", "grenoble": "FR", "bordeaux": "FR",
    "lille": "FR", "nantes": "FR", "sophia antipolis": "FR", "berlin": "DE", "munich": "DE",
    "münchen": "DE", "hamburg": "DE", "frankfurt": "DE", "cologne": "DE", "köln": "DE", "stuttgart": "DE",
    "düsseldorf": "DE", "dusseldorf": "DE", "heidelberg": "DE", "karlsruhe": "DE", "leipzig": "DE",
    "dresden": "DE", "bremen": "DE", "nuremberg": "DE", "nürnberg": "DE", "tübingen": "DE", "ottobrunn": "DE",
    "athens": "GR", "budapest": "HU", "dublin": "IE", "cork": "IE", "galway": "IE", "milan": "IT",
    "milano": "IT", "rome": "IT", "roma": "IT", "turin": "IT", "torino": "IT", "bologna": "IT",
    "florence": "IT", "naples": "IT", "riga": "LV", "vilnius": "LT", "amsterdam": "NL", "rotterdam": "NL",
    "the hague": "NL", "utrecht": "NL", "eindhoven": "NL", "delft": "NL", "leiden": "NL", "warsaw": "PL",
    "warszawa": "PL", "krakow": "PL", "kraków": "PL", "wroclaw": "PL", "wrocław": "PL", "gdansk": "PL",
    "lisbon": "PT", "lisboa": "PT", "porto": "PT", "braga": "PT", "coimbra": "PT", "bucharest": "RO",
    "cluj": "RO", "bratislava": "SK", "ljubljana": "SI", "madrid": "ES", "barcelona": "ES", "valencia": "ES",
    "seville": "ES", "sevilla": "ES", "malaga": "ES", "málaga": "ES", "bilbao": "ES", "stockholm": "SE",
    "gothenburg": "SE", "göteborg": "SE", "malmö": "SE", "malmo": "SE", "lund": "SE", "uppsala": "SE",
    "zurich": "CH", "zürich": "CH", "geneva": "CH", "genève": "CH", "lausanne": "CH", "basel": "CH",
    "bern": "CH", "lugano": "CH", "zug": "CH", "oslo": "NO", "trondheim": "NO", "bergen": "NO",
    "reykjavik": "IS", "london": "GB", "manchester": "GB", "edinburgh": "GB", "bristol": "GB",
    "oxford": "GB", "cambridge, uk": "GB", "cambridge, united kingdom": "GB", "birmingham, uk": "GB",
    "leeds": "GB", "glasgow": "GB", "belfast": "GB", "new york": "US", "nyc": "US", "san francisco": "US",
    "seattle": "US", "boston": "US", "austin": "US", "los angeles": "US", "chicago": "US",
    "palo alto": "US", "mountain view": "US", "menlo park": "US", "sunnyvale": "US", "san jose": "US",
    "washington, dc": "US", "toronto": "CA", "montreal": "CA", "montréal": "CA", "vancouver": "CA",
    "singapore": "SG", "tokyo": "JP", "bangalore": "IN", "bengaluru": "IN", "hyderabad": "IN",
    "tel aviv": "IL", "dubai": "AE", "abu dhabi": "AE", "sydney": "AU", "melbourne": "AU",
    "são paulo": "BR", "sao paulo": "BR", "shanghai": "CN", "beijing": "CN", "seoul": "KR",
    "manila": "PH", "casablanca": "MA", "taipei": "TW", "istanbul": "TR", "kyiv": "UA", "belgrade": "RS",
    "mexico city": "MX", "buenos aires": "AR", "bogotá": "CO", "bogota": "CO", "kuala lumpur": "MY",
    "jakarta": "ID", "bangkok": "TH", "hanoi": "VN", "ho chi minh": "VN", "cairo": "EG", "lagos": "NG",
    "nairobi": "KE", "auckland": "NZ", "cape town": "ZA", "johannesburg": "ZA",
}

US_STATES = set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH "
                "NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split())

_TIER_ORDER = {"A": 0, "IT": 1, "B": 2, "C": 3, "?": 4}

_NAME_TO_ISO = {name: iso for iso, names in COUNTRIES.items() for name in names}
_NAME_RE = re.compile(r"(?<![\w.])(" + "|".join(
    sorted((re.escape(n) for n in list(_NAME_TO_ISO) + list(CITIES)), key=len, reverse=True)) + r")(?!\w)")
_STATE_RE = re.compile(r",\s*([A-Z]{2})\b")
_EUROPE_RE = re.compile(r"\b(europe|emea|eu)\b", re.I)


def detect_countries(locations: list[str], hints: list[str] | None = None) -> list[str]:
    """ISO-2 codes mentioned by the location strings (plus source hints such as 'FR' or 'France')."""
    found: list[str] = []

    def add(iso: str) -> None:
        if iso and iso not in found:
            found.append(iso)

    for h in hints or []:
        h = h.strip()
        if len(h) == 2 and h.upper().isalpha():
            add(h.upper())
        else:
            add(_NAME_TO_ISO.get(h.lower(), ""))
    for loc in locations:
        low = loc.lower()
        for m in _NAME_RE.finditer(low):
            add(_NAME_TO_ISO.get(m.group(1)) or CITIES.get(m.group(1), ""))
        for m in _STATE_RE.finditer(loc):
            if m.group(1) in US_STATES and "GB" not in found:
                add("US")
    return found


def tier_of(iso: str, prefs: Prefs | None = None) -> str:
    """A = chosen, no visa needed; IT = the user's own country; B = chosen, needs a visa; C = not chosen."""
    c = (prefs or load_prefs()).countries
    if not iso:
        return "?"
    if iso == c.home:
        return "IT"
    if iso not in c.first:
        return "C"
    return "A" if visa_free(iso, c.home) else "B"


def best_tier(countries: list[str], locations: list[str] | None = None, prefs: Prefs | None = None) -> str:
    tiers = [tier_of(c, prefs) for c in countries]
    if not tiers and locations and any(_EUROPE_RE.search(l) for l in locations):
        tiers = ["A"]  # "Remote - Europe", "EMEA"
    return min(tiers, key=_TIER_ORDER.__getitem__) if tiers else "?"


def is_remote_text(locations: list[str]) -> bool:
    return any(re.search(r"\bremote\b|\banywhere\b", l, re.I) for l in locations)
