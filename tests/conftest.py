import pytest

from jobhunt import prefs


@pytest.fixture(autouse=True)
def default_prefs():
    """Tests score with the default preferences, whatever the user saved in settings.json."""
    prefs.use(prefs.Prefs())
    yield
    prefs.use(None)
