"""The words the CV and letter generators write themselves, in each language a CV can be written in.

Everything else (summary, bullets, section titles) comes from the spec, written by the agent in the
right language. The master profile stays one: an Italian CV rephrases its items with `text`.
"""

from __future__ import annotations

import datetime as dt

CV_LANGS = ("en", "it")

WORDS = {
    "en": {
        "months": ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
        "months_long": ["January", "February", "March", "April", "May", "June", "July", "August", "September",
                        "October", "November", "December"],
        "present": "Present",
        "expected": "Expected {}",
        "coursework": "Relevant coursework",
        "thesis": "Thesis",
        "with": " (in collaboration with {})",
        "summary": "Summary",
        "skills": "Skills",
        "opening": "Dear {},",
        "recipient": "Hiring Team",
        "closing": "Kind regards,",
        "subject": "Re:",
    },
    "it": {
        "months": ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"],
        "months_long": ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto",
                        "settembre", "ottobre", "novembre", "dicembre"],
        "present": "in corso",
        "expected": "{} (prevista)",
        "coursework": "Esami principali",
        "thesis": "Tesi",
        "with": " (in collaborazione con {})",
        "summary": "Profilo",
        "skills": "Competenze",
        "opening": "Gentile {},",
        "recipient": "responsabile della selezione",
        "closing": "Cordiali saluti,",
        "subject": "Oggetto: candidatura per",
    },
}

# Language names and levels as a master profile may write them (in English or in Italian), so a CV in
# either language shows "Inglese (C1)" or "English (C1)" whichever the master says.
_LANGUAGE = {
    "english": "en", "inglese": "en", "italian": "it", "italiano": "it", "spanish": "es", "spagnolo": "es",
    "portuguese": "pt", "portoghese": "pt", "french": "fr", "francese": "fr", "german": "de", "tedesco": "de",
    "dutch": "nl", "olandese": "nl", "swedish": "sv", "svedese": "sv", "polish": "pl", "polacco": "pl",
    "romanian": "ro", "rumeno": "ro", "russian": "ru", "russo": "ru", "arabic": "ar", "arabo": "ar",
    "chinese": "zh", "cinese": "zh", "mandarin": "zh", "japanese": "ja", "giapponese": "ja",
    "korean": "ko", "coreano": "ko", "greek": "el", "greco": "el", "albanian": "sq", "albanese": "sq",
    "ukrainian": "uk", "ucraino": "uk", "hindi": "hi", "turkish": "tr", "turco": "tr",
}
_LANGUAGE_NAME = {
    "en": {"en": "English", "it": "Italian", "es": "Spanish", "pt": "Portuguese", "fr": "French", "de": "German",
           "nl": "Dutch", "sv": "Swedish", "pl": "Polish", "ro": "Romanian", "ru": "Russian", "ar": "Arabic",
           "zh": "Chinese", "ja": "Japanese", "ko": "Korean", "el": "Greek", "sq": "Albanian", "uk": "Ukrainian",
           "hi": "Hindi", "tr": "Turkish"},
    "it": {"en": "Inglese", "it": "Italiano", "es": "Spagnolo", "pt": "Portoghese", "fr": "Francese",
           "de": "Tedesco", "nl": "Olandese", "sv": "Svedese", "pl": "Polacco", "ro": "Rumeno", "ru": "Russo",
           "ar": "Arabo", "zh": "Cinese", "ja": "Giapponese", "ko": "Coreano", "el": "Greco", "sq": "Albanese",
           "uk": "Ucraino", "hi": "Hindi", "tr": "Turco"},
}
_ALREADY = {
    "en": {"english", "italian", "spanish", "portuguese", "french", "german", "dutch", "swedish", "polish", "romanian",
           "russian", "arabic", "chinese", "mandarin", "japanese", "korean", "greek", "albanian", "ukrainian", "hindi",
           "turkish"},
    "it": {"inglese", "italiano", "spagnolo", "portoghese", "francese", "tedesco", "olandese", "svedese", "polacco",
           "rumeno", "russo", "arabo", "cinese", "giapponese", "coreano", "greco", "albanese", "ucraino", "turco"},
}
_LEVEL = {
    "native": "native", "madrelingua": "native", "mother tongue": "native", "fluent": "fluent", "fluente": "fluent",
    "professional": "professional", "professionale": "professional", "advanced": "advanced", "avanzato": "advanced",
    "intermediate": "intermediate", "intermedio": "intermediate", "basic": "basic", "base": "basic",
    "elementary": "basic", "elementare": "basic", "scolastico": "basic",
}
_LEVEL_NAME = {
    "en": {"native": "Native", "fluent": "Fluent", "professional": "Professional", "advanced": "Advanced",
           "intermediate": "Intermediate", "basic": "Basic"},
    "it": {"native": "madrelingua", "fluent": "fluente", "professional": "professionale", "advanced": "avanzato",
           "intermediate": "intermedio", "basic": "base"},
}


def cv_lang(value) -> str:
    """The spec's `lang`, or English."""
    return value if value in CV_LANGS else "en"


def words(lang: str) -> dict:
    return WORDS[cv_lang(lang)]


def language_name(name: str, lang: str) -> str:
    """"Italian" or "Italiano" in the CV's language; unknown names as written."""
    key = str(name).strip().lower()
    if key in _ALREADY[cv_lang(lang)]:  # already in the CV's language: as the master writes it ("Mandarin")
        return str(name)
    iso = _LANGUAGE.get(key)
    return _LANGUAGE_NAME[cv_lang(lang)].get(iso, str(name)) if iso else str(name)


def level_name(level: str, lang: str) -> str:
    """"Native" or "madrelingua"; CEFR levels (C1) and unknown words as written."""
    key = _LEVEL.get(str(level).strip().lower())
    return _LEVEL_NAME[cv_lang(lang)][key] if key else str(level)


def long_date(day: dt.date, lang: str) -> str:
    """21 December 2026 / 21 dicembre 2026."""
    return f"{day.day} {words(lang)['months_long'][day.month - 1]} {day.year}"
