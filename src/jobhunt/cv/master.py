"""Load the master profile and index everything a selection spec can reference."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

ENTRY_SECTIONS = ("experience", "education", "projects")


def is_todo(value: Any) -> bool:
    """A value still to be filled in: never rendered in a CV."""
    return isinstance(value, str) and value.strip().upper().startswith("TODO")


def skill_atoms(text: str) -> list[str]:
    """Split a skill label into comparable atoms.

    "Python (pandas, NumPy)" -> ["python", "pandas", "numpy"]
    """
    parts = re.split(r"[(),/;]", text)
    return [p.strip().lower() for p in parts if p.strip()]


def flatten_text(value: Any) -> str:
    """All strings inside a nested structure, joined (used for grounding checks)."""
    if isinstance(value, str):
        return value
    if isinstance(value, dict):
        return " ".join(flatten_text(v) for v in value.values())
    if isinstance(value, list):
        return " ".join(flatten_text(v) for v in value)
    if value is None:
        return ""
    return str(value)


@dataclass
class Master:
    data: dict[str, Any]
    entries: dict[str, dict[str, Any]] = field(default_factory=dict)
    entry_kind: dict[str, str] = field(default_factory=dict)
    items: dict[str, dict[str, Any]] = field(default_factory=dict)
    item_parent: dict[str, str] = field(default_factory=dict)
    skills: set[str] = field(default_factory=set)

    @property
    def personal(self) -> dict[str, Any]:
        return self.data.get("personal", {})

    @property
    def languages(self) -> list[dict[str, Any]]:
        return self.data.get("languages", [])


def load_master(path: str | Path) -> Master:
    data = yaml.safe_load(Path(path).read_text(encoding="utf-8"))
    master = Master(data=data)
    seen: set[str] = set()

    def register(id_: str) -> None:
        if id_ in seen:
            raise ValueError(f"Duplicate id in master profile: {id_!r}")
        seen.add(id_)

    for kind in ENTRY_SECTIONS:
        for entry in data.get(kind) or []:
            eid = entry["id"]
            register(eid)
            master.entries[eid] = entry
            master.entry_kind[eid] = kind
            for item in entry.get("items") or []:
                register(item["id"])
                master.items[item["id"]] = item
                master.item_parent[item["id"]] = eid
            master.skills.update(_entry_skills(entry))

    for values in (data.get("skills") or {}).values():
        for label in values or []:
            if not is_todo(label):
                master.skills.update(skill_atoms(str(label)))
    for lang in master.languages:
        master.skills.add(str(lang.get("lang", "")).lower())
    return master


def _entry_skills(entry: dict[str, Any]) -> set[str]:
    atoms: set[str] = set()
    sources = [entry] + list(entry.get("items") or [])
    for src in sources:
        for label in src.get("skills") or []:
            if not is_todo(label):
                atoms.update(skill_atoms(str(label)))
    return atoms
