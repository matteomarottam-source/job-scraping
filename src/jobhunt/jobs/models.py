"""The normalised job record every source produces."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class Job:
    source: str                 # greenhouse | lever | ashby | workable | smartrecruiters | jobspy:<site>
    source_id: str              # id inside that source
    company: str
    title: str
    url: str
    locations: list[str] = field(default_factory=list)
    countries: list[str] = field(default_factory=list)   # ISO-2 codes when the source gives them
    remote: bool | None = None
    description: str = ""
    department: str = ""
    employment_type: str = ""
    level_hint: str = ""        # structured seniority from the source (e.g. "internship", "entry_level")
    posted_at: str = ""         # YYYY-MM-DD
    apply_url: str = ""
    company_category: str = ""  # from config/companies.yaml (ai_lab, sports, gaming, ...)
    near: list[str] = field(default_factory=list)  # places (prefs.Place.name) whose search found it
