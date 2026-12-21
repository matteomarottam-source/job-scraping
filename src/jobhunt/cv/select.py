"""Turn a selection spec into a CV model, refusing anything not grounded in the master profile.

A selection spec (YAML/JSON) only *references* master content by id. It is written by hand
for the base role CVs and, later, by the LLM for each job offer. The rules enforced here are
the tool's anti-hallucination guarantee:

* every referenced id must exist in the master profile;
* bullets come from the item's own cv_bullets / source_bullet; a rephrased bullet (``text``)
  may only contain numbers that appear in that item's own content;
* numbers marked confidential are refused unless ``allow_confidential`` is set;
* every skill must appear somewhere in the master profile;
* "TODO" values are never rendered.
"""

from __future__ import annotations

import datetime as dt
import re
from dataclasses import dataclass, field
from typing import Any

from .i18n import cv_lang, language_name, level_name, words
from .master import Master, flatten_text, is_todo, skill_atoms

NUMBER_RE = re.compile(r"\d+(?:[.,]\d+)*")


class SpecError(Exception):
    def __init__(self, errors: list[str]):
        super().__init__("\n".join(f"- {e}" for e in errors))
        self.errors = errors


@dataclass
class CVModel:
    header_name: str
    contacts: list[dict[str, str]]  # {"text": ..., "url": optional}
    summary_title: str
    summary: str
    sections: list[dict[str, Any]]
    warnings: list[str] = field(default_factory=list)


# ---------------------------------------------------------------------------
# numbers and grounding
# ---------------------------------------------------------------------------

def normalize_number(raw: str) -> str:
    # "14,382" -> "14382"; keep decimals as written ("0.70").
    return re.sub(r"(?<=\d),(?=\d{3}\b)", "", raw)


def numbers_in(text: str) -> set[str]:
    return {normalize_number(n) for n in NUMBER_RE.findall(text)}


def confidential_numbers(item: dict[str, Any]) -> set[str]:
    """Numbers that appear only in confidential metrics (not in any public text of the item)."""
    secret: set[str] = set()
    public: set[str] = set()
    for metric in item.get("metrics") or []:
        target = secret if metric.get("confidential") else public
        target.update(numbers_in(str(metric.get("value", ""))))
    bullets = item.get("cv_bullets") or {}
    for key in ("safe", "alt"):
        public.update(numbers_in(str(bullets.get(key, ""))))
    return with_percent_forms(secret) - public


def with_percent_forms(numbers: set[str]) -> set[str]:
    """0.86 is also 86 (%): a confidential ratio must not leak as a percentage."""
    out = set(numbers)
    for n in numbers:
        if re.fullmatch(r"0\.\d+", n):
            pct = float(n) * 100
            out.add(f"{pct:g}")
            out.add(str(round(pct)))
    return out


def all_confidential_numbers(master: Master) -> set[str]:
    """Confidential numbers of every item, minus those used publicly anywhere (e.g. "74 tests")."""
    secret: set[str] = set()
    public: set[str] = set()
    for item in master.items.values():
        secret |= confidential_numbers(item)
        bullets = item.get("cv_bullets") or {}
        for key in ("safe", "tech", "alt"):
            public.update(numbers_in(str(bullets.get(key, ""))))
        for metric in item.get("metrics") or []:
            if not metric.get("confidential"):
                public.update(numbers_in(str(metric.get("value", ""))))
    return secret - public


# ---------------------------------------------------------------------------
# dates
# ---------------------------------------------------------------------------

def _parse_month(value: Any) -> tuple[int, int] | None:
    if isinstance(value, (dt.date, dt.datetime)):
        return value.year, value.month
    match = re.fullmatch(r"(\d{4})-(\d{1,2})(?:-\d{1,2})?", str(value).strip())
    if match:
        return int(match.group(1)), int(match.group(2))
    match = re.fullmatch(r"(\d{4})", str(value).strip())
    if match:
        return int(match.group(1)), 0
    return None


def format_month(value: Any, today: dt.date, is_end: bool = False, lang: str = "en") -> str:
    w = words(lang)
    if value is None or value == "" or is_todo(value):
        return ""
    if str(value).strip().lower() in ("present", "in corso"):
        return w["present"]
    parsed = _parse_month(value)
    if parsed is None:
        return str(value)
    year, month = parsed
    label = f"{w['months'][month - 1]} {year}" if month else str(year)
    if is_end and (year, month) > (today.year, today.month):
        label = w["expected"].format(label)
    return label


def format_dates(dates: dict[str, Any] | None, today: dt.date, lang: str = "en") -> str:
    if not dates:
        return ""
    start = format_month(dates.get("start"), today, lang=lang)
    end = format_month(dates.get("end"), today, is_end=True, lang=lang)
    if start and end and start != end:
        return f"{start} -- {end}"
    return start or end


# ---------------------------------------------------------------------------
# builder
# ---------------------------------------------------------------------------

class _Builder:
    def __init__(self, master: Master, allow_confidential: bool, today: dt.date, lang: str = "en"):
        self.master = master
        self.lang = cv_lang(lang)
        self.words = words(self.lang)
        self.allow_confidential = allow_confidential
        self.today = today
        self.errors: list[str] = []
        self.warnings: list[str] = []
        self.all_text = flatten_text(master.data)

    # -- bullets ----------------------------------------------------------
    def bullet(self, ref: Any, entry_id: str) -> str | None:
        if isinstance(ref, str):
            ref = {"item": ref}
        item_id = ref.get("item")
        item = self.master.items.get(item_id)
        if item is None:
            self.errors.append(f"Unknown item id {item_id!r} (entry {entry_id!r})")
            return None
        parent = self.master.item_parent[item_id]
        if parent != entry_id:
            self.errors.append(f"Item {item_id!r} belongs to {parent!r}, not to {entry_id!r}")
            return None

        bullets = item.get("cv_bullets") or {}
        variant = ref.get("variant")
        if "text" in ref:
            text = str(ref["text"])
            self._check_grounded(text, item, f"rephrased bullet of {item_id!r}")
        elif variant:
            text = bullets.get(variant)
            if not text:
                self.errors.append(f"Item {item_id!r} has no cv_bullets.{variant}")
                return None
            if variant == "full" and not self.allow_confidential and item.get("metrics"):
                if any(m.get("confidential") for m in item["metrics"]):
                    self.errors.append(
                        f"Item {item_id!r}: variant 'full' contains confidential numbers "
                        "(use --allow-confidential once the company agrees)"
                    )
                    return None
        else:
            text = bullets.get("safe") or item.get("source_bullet")
            if not text:
                self.errors.append(f"Item {item_id!r} has no cv_bullets.safe nor source_bullet")
                return None

        if is_todo(text):
            self.errors.append(f"Item {item_id!r}: bullet is still a TODO")
            return None
        if variant != "full":
            self._check_confidential(text, item, item_id)
        return " ".join(str(text).split())

    def _check_numbers(self, text: str, source: dict[str, Any], where: str) -> None:
        invented = sorted(numbers_in(text) - numbers_in(flatten_text(source)))
        if invented:
            self.errors.append(f"{where}: numbers not found in the master profile: {invented}")

    def _check_grounded(self, text: str, item: dict[str, Any], where: str) -> None:
        source = numbers_in(flatten_text(item))
        invented = sorted(numbers_in(text) - source)
        if invented:
            self.errors.append(f"{where}: numbers not found in the master profile: {invented}")
        self._check_confidential(text, item, where)

    def _check_confidential(self, text: str, item: dict[str, Any], where: str) -> None:
        if self.allow_confidential:
            return
        leaked = sorted(numbers_in(text) & confidential_numbers(item))
        if leaked:
            self.errors.append(f"{where}: confidential numbers {leaked} (use --allow-confidential)")

    # -- entries ----------------------------------------------------------
    def entry(self, spec: dict[str, Any], section_kind: str) -> dict[str, Any] | None:
        eid = spec.get("id")
        entry = self.master.entries.get(eid)
        if entry is None:
            self.errors.append(f"Unknown entry id {eid!r}")
            return None
        kind = self.master.entry_kind[eid]
        if section_kind != "any" and kind != section_kind:
            self.warnings.append(f"Entry {eid!r} is a {kind} entry used in a {section_kind} section")

        if kind == "education":
            title = str(entry.get("degree", ""))
            grade = entry.get("grade")
            if spec.get("show_grade", True) and grade and not is_todo(grade):
                title = f"{title} -- {grade}"
        else:
            title = str(entry.get("title") or entry.get("name") or "")
        # In another language than the master's, the spec may say the title and place again
        # ("Laurea magistrale in ..."): same facts, so no number that the entry does not have.
        for key in ("title", "location"):
            if spec.get(key):
                self._check_numbers(str(spec[key]), entry, f"{key} of {eid!r}")
        title = str(spec.get("title") or title)

        bullets: list[str] = []
        extra = spec.get("extra") or []
        for key in extra:
            line = self._extra_line(entry, key, eid)
            if line:
                bullets.append(line)
        for ref in spec.get("bullets") or []:
            text = self.bullet(ref, eid)
            if text:
                bullets.append(text)

        for field_name in ("org", "location"):
            if is_todo(entry.get(field_name)):
                self.errors.append(f"Entry {eid!r}: {field_name} is still a TODO")
        return {
            "org": str(entry.get("org") or entry.get("name") or ""),
            "location": str(spec.get("location") or entry.get("location") or ""),
            "title": title,
            "dates": format_dates(entry.get("dates"), self.today, self.lang),
            "bullets": bullets,
        }

    def _extra_line(self, entry: dict[str, Any], key: str, eid: str) -> str | None:
        """Structured one-liners taken from entry fields (coursework, thesis)."""
        if key == "coursework":
            courses = [c for c in entry.get("coursework") or [] if not is_todo(c)]
            return f"**{self.words['coursework']}:** {', '.join(courses)}." if courses else None
        if key == "thesis":
            thesis = entry.get("thesis") or {}
            title = thesis.get("title")
            if not title or is_todo(title):
                self.warnings.append(f"Entry {eid!r}: thesis title is still a TODO, line skipped")
                return None
            company = thesis.get("company")
            suffix = self.words["with"].format(company) if company else ""
            return f"**{self.words['thesis']}:** \"{title}\"{suffix}."
        self.errors.append(f"Entry {eid!r}: unknown extra line {key!r}")
        return None

    # -- skills -----------------------------------------------------------
    def skills_section(self, spec: dict[str, Any]) -> dict[str, Any]:
        groups = []
        for group in spec.get("groups") or []:
            label = group.get("label", "")
            if group.get("from") == "languages":
                items = [self._language(lang) for lang in self.master.languages]
            else:
                items = []
                for skill in group.get("items") or []:
                    missing = [a for a in skill_atoms(str(skill)) if a not in self.master.skills]
                    if missing:
                        self.errors.append(f"Skill {skill!r}: not in the master profile: {missing}")
                        continue
                    items.append(str(skill))
            if items:
                groups.append({"label": label, "items": items})
        return {"kind": "skills", "title": spec.get("title", self.words["skills"]), "groups": groups}

    def _language(self, lang: dict[str, Any]) -> str:
        """"English (C1, IELTS 7.5)"; in an Italian CV "Inglese (C1, IELTS 7.5)". The master's own `cv` text
        is in its language, so only an English CV uses it (an Italian one uses `cv_it`)."""
        own = lang.get("cv_it") if self.lang == "it" else lang.get("cv")
        if own:
            return str(own)
        level = level_name(str(lang.get("level", "")), self.lang)
        cert = lang.get("cert")
        inside = f"{level}, {cert}" if cert else level
        name = language_name(str(lang.get("lang", "")), self.lang)
        return f"{name} ({inside})" if inside else name

    # -- summary ----------------------------------------------------------
    def summary(self, text: str | None) -> str:
        if not text:
            return ""
        text = " ".join(str(text).split())
        invented = sorted(numbers_in(text) - numbers_in(self.all_text))
        if invented:
            self.errors.append(f"Summary: numbers not found in the master profile: {invented}")
        if is_todo(text):
            self.errors.append("Summary is still a TODO")
        return text

    # -- header -----------------------------------------------------------
    def contacts(self, fields: list[str], location: str | None = None) -> list[dict[str, str]]:
        """Header contacts from `personal`. `location` says the city in the CV's language
        ("Milano · disponibile a trasferirmi"): same facts, so no number that `personal` lacks."""
        p = self.master.personal
        if location:
            self._check_numbers(str(location), p, "header_location")
        out = []
        for name in fields:
            value = location if name == "location" and location else p.get(name)
            if not value or is_todo(value):
                self.warnings.append(f"Header field {name!r} missing or TODO, skipped")
                continue
            value = str(value)
            if name == "email":
                out.append({"text": value, "url": f"mailto:{value}"})
            elif name in ("linkedin", "github", "website"):
                url = value if value.startswith("http") else f"https://{value}"
                out.append({"text": value, "url": url})
            else:
                out.append({"text": value})
        return out


def build_cv(
    master: Master,
    spec: dict[str, Any],
    allow_confidential: bool = False,
    today: dt.date | None = None,
) -> CVModel:
    b = _Builder(master, allow_confidential, today or dt.date.today(), spec.get("lang", "en"))
    sections = []
    for section in spec.get("sections") or []:
        kind = section.get("kind", "any")
        if kind == "skills":
            sections.append(b.skills_section(section))
            continue
        entries = [b.entry(e, kind) for e in section.get("entries") or []]
        sections.append({
            "kind": kind,
            "title": section.get("title", kind.title()),
            "entries": [e for e in entries if e],
        })

    model = CVModel(
        header_name=str(master.personal.get("name", "")),
        contacts=b.contacts(spec.get("header", ["phone", "email", "linkedin", "github", "location"]),
                            spec.get("header_location")),
        summary_title=spec.get("summary_title", b.words["summary"]),
        summary=b.summary(spec.get("summary")),
        sections=sections,
        warnings=b.warnings,
    )
    if b.errors:
        raise SpecError(b.errors)
    return model
