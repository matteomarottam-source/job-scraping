"""How close the score is to a careful reader's judgement, on real postings.

The user's data folder can hold a calibration set (data/calibration, local only, never in the public
repo): postings of the archive, each with a 0-100 mark for how realistic it is for that user, given by
reading the whole posting (role, visa, requirements, dates). This test measures the mean gap between
the app's score and those marks. Without the folder (CI, other users) it is skipped.

    uv run pytest tests/test_calibration.py -s     # prints the gap and the worst postings
"""

import json
import sqlite3
from datetime import date

import pytest

from jobhunt import paths, prefs
from jobhunt.jobs.db import row_to_job
from jobhunt.jobs.score import assess

CAL = paths.home() / "data" / "calibration"
RATED_ON = date(2026, 12, 21)  # the marks were given that day: the age of a posting counts from it
MAX_GAP = {"ratings.json": 10.5, "holdout_ratings.json": 12.0}  # calibrated on the first, checked on the second


def _gap(name: str) -> tuple[float, list[str]]:
    marks = json.loads((CAL / name).read_text(encoding="utf-8"))
    p = prefs.from_dict(json.loads((CAL / "prefs.json").read_text(encoding="utf-8")))
    conn = sqlite3.connect(paths.db_path())
    conn.row_factory = sqlite3.Row
    rows = {r["id"]: r for r in conn.execute(f"SELECT * FROM jobs WHERE id IN ({','.join('?' * len(marks))})",
                                             [int(i) for i in marks])}
    gaps = []
    for sid, (mark, why) in marks.items():
        r = rows.get(int(sid))
        if r is None:  # the posting left the archive
            continue
        a = assess(row_to_job(r), RATED_ON, p)
        got = 0 if a.rejected else a.score
        gaps.append((abs(got - mark), f"{got - mark:+4d} app {got:3d} voto {mark:3d}  #{sid} {r['title'][:60]} ({why})"))
    gaps.sort(reverse=True)
    return sum(g for g, _ in gaps) / len(gaps), [line for _, line in gaps[:8]]


@pytest.mark.parametrize("name", list(MAX_GAP))
def test_score_is_close_to_a_careful_reading(name):
    if not (CAL / name).exists() or not (CAL / "prefs.json").exists() or not paths.db_path().exists():
        pytest.skip("no local calibration set")
    gap, worst = _gap(name)
    print(f"\n{name}: scarto medio {gap:.1f}\n" + "\n".join(worst))
    assert gap <= MAX_GAP[name]
