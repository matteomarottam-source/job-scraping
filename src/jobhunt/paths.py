"""Where the app lives and where the user's own data lives.

The code (APP) and the personal data (HOME) are kept apart, so updating the app never touches a CV:

    HOME/settings.json               what the user is looking for, and which agent CLI to use
    HOME/data/jobs.db                offers and their status
    HOME/cv/master/                  master profile (facts) and the base CV specs
    HOME/cv/originali/               the CVs the user uploaded
    HOME/onboarding/                 questions and answers of the profile interview
    HOME/output/candidature/         one folder per application package

HOME is $JOBHUNT_HOME; otherwise the repository itself when it already holds data (the original,
single-user setup); otherwise ~/jobhunt-data.
"""

from __future__ import annotations

import os
from pathlib import Path

APP = Path(__file__).resolve().parents[2]


def home() -> Path:
    env = os.environ.get("JOBHUNT_HOME", "").strip()
    if env:
        return Path(env).expanduser().resolve()
    if (APP / "cv" / "master" / "master_profile.yaml").exists() or (APP / "data" / "jobs.db").exists():
        return APP
    return Path.home() / "jobhunt-data"


def db_path() -> Path:
    return home() / "data" / "jobs.db"


def settings_path() -> Path:
    return home() / "settings.json"


def master_path() -> Path:
    return home() / "cv" / "master" / "master_profile.yaml"


def output_dir() -> Path:
    return home() / "output"


def config_file(name: str) -> Path:
    """A config file of the user's (HOME/config/<name>) if there is one, else the app's default."""
    own = home() / "config" / name
    return own if own.exists() else APP / "config" / name
