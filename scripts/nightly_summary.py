"""After the night collection: a short report on the run's page, and a stop when something broke.

Reads the exported files ($WEB_DATA/index.json) and the last run of the database (JOBHUNT_HOME).
Writes Markdown to $GITHUB_STEP_SUMMARY when it exists (GitHub Actions), else to the terminal.
Exits 1 when fewer than $MIN_OFFERS postings are open: better yesterday's site than an empty one.
"""

from __future__ import annotations

import json
import os
import sqlite3
import sys
from pathlib import Path

from jobhunt import paths


def report(index: dict, run: sqlite3.Row | None, minimum: int) -> tuple[str, bool]:
    jobs = index.get("jobs", [])
    by_source: dict[str, int] = {}
    for j in jobs:
        key = j["source"].split(":")[0] if not j["source"].startswith("jobspy:") else j["source"]
        by_source[key] = by_source.get(key, 0) + 1
    ok = index.get("count", 0) >= minimum
    lines = [
        "## Raccolta notturna",
        "",
        f"- Offerte aperte: **{index.get('count', 0)}**"
        f" ({sum(1 for j in jobs if j.get('hasDescription'))} con descrizione)",
        f"- Ultima raccolta: {index.get('updated') or '?'}",
    ]
    if run is not None:
        lines.append(f"- Questa notte: {run['fetched']} annunci letti, {run['new']} nuovi tra quelli pertinenti")
    lines += ["", "| Fonte | Offerte |", "|---|---|"]
    lines += [f"| {k} | {v} |" for k, v in sorted(by_source.items(), key=lambda kv: -kv[1])]
    errors = json.loads(run["errors"] or "[]") if run is not None else []
    if errors:
        lines += ["", f"### Errori ({len(errors)})", ""] + [f"- {e[:200]}" for e in errors[:40]]
    if not ok:
        lines += ["", f"**Meno di {minimum} offerte: il sito non viene pubblicato.**"]
    return "\n".join(lines) + "\n", ok


def main() -> int:
    index = json.loads((Path(os.environ["WEB_DATA"]) / "index.json").read_text(encoding="utf-8"))
    run = None
    if paths.db_path().exists():
        conn = sqlite3.connect(f"file:{paths.db_path()}?mode=ro", uri=True)
        conn.row_factory = sqlite3.Row
        run = conn.execute("SELECT * FROM runs ORDER BY id DESC LIMIT 1").fetchone()
    text, ok = report(index, run, int(os.environ.get("MIN_OFFERS", "300")))
    target = os.environ.get("GITHUB_STEP_SUMMARY")
    if target:
        with open(target, "a", encoding="utf-8") as f:
            f.write(text)
    print(text)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
