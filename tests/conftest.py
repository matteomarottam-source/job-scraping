import pytest

from jobhunt import prefs

# The profile most tests score with: someone looking for AI, data and software roles. The app's own
# defaults have no roles at all (prefs.Prefs()): nobody's profession is the standard one.
AI_PROFILE = {
    "roles": ["ai_eng", "ai_product", "data", "product", "swe"], "languages": ["en", "it", "pt", "es"],
    "skills": ["python", "llm", "large language model", "pytorch", "scikit-learn", "sklearn", "sql", "rag", "retrieval",
               "langchain", "llamaindex", "claude", "openai", "agents", "evaluation", "prompt", "embeddings", "fine-tun",
               "transformers", "hugging face", "xgboost", "statistics", "pandas"],
    "sectors": {"love": ["sports", "music", "film"], "like": ["gaming"]},
}


@pytest.fixture(autouse=True)
def ai_profile():
    """Whatever the user saved in settings.json, tests score with the same profile."""
    prefs.use(prefs.from_dict(AI_PROFILE))
    yield
    prefs.use(None)
