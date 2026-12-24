"""Target companies and the public ATS board each one uses (config/companies.yaml)."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import yaml

ATS_NAMES = ("greenhouse", "lever", "ashby", "workable", "smartrecruiters", "teamtailor", "workday")
SEARCHED = ("smartrecruiters", "workday")  # too big to read whole: searched, so a posting not found may still be open


@dataclass
class Company:
    name: str
    ats: str
    token: str
    category: str = ""
    hq: str = ""                 # ISO-2 of headquarters, informative only
    region: str = ""             # "eu" for Lever's EU instance; the data centre for Workday ("wd3")
    site: str = ""               # Workday: the career site's name, in its address after the host
    queries: list[str] = field(default_factory=list)  # search terms, for the boards that are searched
    notes: str = ""


def load_companies(path: Path) -> list[Company]:
    data = yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {}
    out: list[Company] = []
    seen: set[tuple[str, str]] = set()
    for raw in data.get("companies", []):
        c = Company(**raw)
        if c.ats not in ATS_NAMES:
            raise ValueError(f"{c.name}: unknown ats '{c.ats}' (use one of {', '.join(ATS_NAMES)})")
        if c.ats == "workday" and not (c.site and c.region):
            raise ValueError(f"{c.name}: workday needs `region` (wd3) and `site`")
        key = (c.ats, c.token.lower(), c.site.lower())
        if key in seen:
            raise ValueError(f"{c.name}: duplicate board {c.ats}/{c.token}")
        seen.add(key)
        out.append(c)
    return out
