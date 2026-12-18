"""Target companies and the public ATS board each one uses (config/companies.yaml)."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import yaml

ATS_NAMES = ("greenhouse", "lever", "ashby", "workable", "smartrecruiters", "teamtailor")


@dataclass
class Company:
    name: str
    ats: str
    token: str
    category: str = ""
    hq: str = ""                 # ISO-2 of headquarters, informative only
    region: str = ""             # "eu" for Lever's EU instance
    queries: list[str] = field(default_factory=list)  # SmartRecruiters search terms
    notes: str = ""


def load_companies(path: Path) -> list[Company]:
    data = yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {}
    out: list[Company] = []
    seen: set[tuple[str, str]] = set()
    for raw in data.get("companies", []):
        c = Company(**raw)
        if c.ats not in ATS_NAMES:
            raise ValueError(f"{c.name}: unknown ats '{c.ats}' (use one of {', '.join(ATS_NAMES)})")
        key = (c.ats, c.token.lower())
        if key in seen:
            raise ValueError(f"{c.name}: duplicate board {c.ats}/{c.token}")
        seen.add(key)
        out.append(c)
    return out
