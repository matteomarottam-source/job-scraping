"""Free local pre-filter: rules only, no LLM. Decides what is worth Claude's quota later.

Score 0-100 = level + role track + location + small bonuses - penalties.
Every point comes with a human-readable reason, and every risk becomes a flag.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date

from .location import best_tier, detect_countries, is_remote_text
from .models import Job

I = re.I

# ---- title patterns ---------------------------------------------------------
LEVEL_INTERN = re.compile(
    r"\b(intern|interns|internship|praktikum|praktikant(in)?|stagiaire|(?<![-\w])stage(?![-\w])|stagiair|"
    r"est[áa]gio|pr[áa]cticas|becari[oa]|trainee(ship)?|tirocinio|werkstudent(in)?|working student|"
    r"thesis|abschlussarbeit|masterarbeit|summer student|placement|co-?op)\b", I)
LEVEL_GRAD = re.compile(
    r"\b(graduate|new grad|grad|entry[- ]level|junior|jr\.?|early[- ]career|apprentice|"
    r"young professional|rotational|graduate program(me)?|starter|associate (data|ai|ml|machine)|"
    r"associate product manager|apm)\b", I)
SENIOR = re.compile(
    r"\b(senior|sr\.?|staff|principal|lead|leader|head|director|manager|vp|vice president|chief|"
    r"architect|expert|distinguished|fellow|ii|iii|iv|partner|president)\b", I)
ENROLLED_TITLE = re.compile(r"\b(werkstudent(in)?|working student|thesis|abschlussarbeit|masterarbeit)\b", I)

AI_TITLE = re.compile(
    r"\b(ai|ia|a\.i\.|artificial intelligence|machine learning|ml|mlops|llms?|genai|gen ai|generative|nlp|"
    r"natural language|deep learning|computer vision|data scien\w*|applied scien\w*|research (engineer|scientist)|"
    r"prompt|agentic|ai agents?|rag|foundation models?|reinforcement learning|ki|intelligence artificielle|"
    r"inteligencia artificial|intelig[êe]ncia artificial|kunstmatige intelligentie)\b", I)
DATA_TITLE = re.compile(
    r"\b(data|analytics|analyst|business intelligence|bi|quantitative|quant|statistic\w*|"
    r"decision scien\w*|insights|daten\w*)\b", I)
PRODUCT_TITLE = re.compile(
    r"\b(product (manager|owner|analyst|management)|solutions? (engineer|architect|consultant)|"
    r"forward[- ]deployed|customer engineer|sales engineer|technical consultant|consultant|consulting|"
    r"strategy|innovation|technical program|deployment strategist|implementation|ai transformation)\b", I)
SWE_TITLE = re.compile(r"\b(software|engineer(ing)?|developer|backend|back-end|full[- ]?stack|python)\b", I)

# ---- description patterns ---------------------------------------------------
ENROLLED_DESC = re.compile(
    r"(currently enrolled|must be (currently )?enrolled|enrolled (as an? |in an? )?(student|university|degree)|"
    r"student status|valid student|matriculat\w*|immatrikuliert|eingeschrieben|convention de stage|"
    r"internship agreement|mandatory internship|compulsory internship|pflichtpraktikum|(?<!extra)(?<!extra-)curricular internship|"
    r"tirocinio curriculare|must be a student|still be a student|remain enrolled|returning to (school|university)|"
    r"pursuing (a|your) (bachelor|master)['’]?s?|in (your|the) (final|last) year)", I)
PHD_DESC = re.compile(r"\b(ph\.?d\.?|doctoral)\b[^.\n]{0,60}\b(required|candidate|student|must|only)\b", I)
YEARS_DESC = re.compile(
    r"(\d{1,2})\s*\+?\s*(?:(?:-|–|to)\s*\d{1,2}\s*)?\+?\s*years?[^.\n]{0,40}?experience", I)
LANG_DESC = re.compile(
    r"(fluen\w*|native|business[- ]level|proficien\w*|excellent|very good|strong|written and spoken|"
    r"verhandlungssicher|fließend|flie[sß]end|c1|c2)[ \t]+(?:[\w-]+[ \t]+){0,4}?"
    r"(german|deutsch|french|fran[cç]ais|dutch|swedish|danish|norwegian|finnish|polish|czech|japanese|"
    r"mandarin|chinese|korean|hebrew|arabic|greek|hungarian|romanian)\b"
    r"(?![^.\n;]{0,30}\b(plus|nice to have|advantage|advantageous|bonus|benefit|preferred|desirable)\b)", I)
LANG_DESC_REVERSE = re.compile(
    r"\b(german|french|dutch|swedish|danish|norwegian|finnish|polish|japanese|mandarin)\b"
    r"(?:\s+\w+){0,3}\s+(is (required|mandatory|a must)|required|mandatory)", I)
OWN_LANG = re.compile(r"\b(fluent|native|proficien\w*|business[- ]level)\W+(?:\w+\W+){0,3}?(portuguese|spanish|italian)\b", I)
NO_VISA = re.compile(
    r"((no|not|unable to|cannot|can['’]t|do not|don['’]t)\s+(offer|provide|sponsor)\w*\s+(\w+\s+){0,2}(visa|sponsorship)|"
    r"must (already )?have (the |full )?(right|authori[sz]ation|eligibility) to work|without (the need for )?(visa )?sponsorship)", I)
UNPAID = re.compile(r"\bunpaid\b|\bnon[- ]paid\b|\bnot paid\b", I)
YEAR_2027 = re.compile(r"\b(spring|march|april|may|february|early|start(ing)? in)\s+2027\b|\b2027\b", I)
SUMMER_2027 = re.compile(r"\bsummer\s+(internship\s+)?2027\b", I)
DURATION = re.compile(r"\b(\d{1,2})\s*(?:-|–|to)?\s*\d{0,2}\s*(months?|monate[n]?|mois|meses|mesi)\b", I)
SKILL_TERMS = ["python", "llm", "large language model", "pytorch", "scikit-learn", "sklearn", "sql", "rag",
               "retrieval", "langchain", "llamaindex", "claude", "openai", "agents", "evaluation", "prompt",
               "embeddings", "fine-tun", "transformers", "hugging face", "xgboost", "statistics", "pandas"]

_STOPWORDS = {
    "en": "the and to of you we with for our is will are your",
    "de": "und der die das mit für wir sie ist bei eine auf von dein deine ihre oder nicht werden",
    "fr": "et les des vous nous pour une dans avec est sur votre aux être",
    "nl": "het van wij voor een met bij jouw zijn ons naar onze ook",
    "sv": "och att för är som med vi på till har av",
    "es": "y los las con el una por del nuestro nuestra",
    "pt": "os com uma não você nosso nossa da do das dos",
}
_STOPSETS = {lang: set(words.split()) for lang, words in _STOPWORDS.items()}
_LANG_IT = {"german": "tedesco", "deutsch": "tedesco", "french": "francese", "français": "francese",
            "francais": "francese", "dutch": "olandese", "swedish": "svedese", "danish": "danese",
            "norwegian": "norvegese", "finnish": "finlandese", "polish": "polacco", "czech": "ceco",
            "japanese": "giapponese", "mandarin": "cinese", "chinese": "cinese", "korean": "coreano",
            "hebrew": "ebraico", "arabic": "arabo", "greek": "greco", "hungarian": "ungherese",
            "romanian": "rumeno"}
_LANG_NAMES = {"de": "tedesco", "fr": "francese", "nl": "olandese", "sv": "svedese",
               "es": "spagnolo", "pt": "portoghese"}


def posting_language(text: str) -> str:
    """Main language of a description, from stopword counts ("" if too short or unclear)."""
    words = re.findall(r"[a-zäöüßéèàçãõáíóúâêô]+", text.lower())[:800]
    if len(words) < 40:
        return ""
    counts = {lang: sum(w in stop for w in words) for lang, stop in _STOPSETS.items()}
    best = max(counts, key=counts.get)
    if best != "en" and counts[best] > 1.3 * counts["en"]:
        return best
    return "en" if counts["en"] else ""


PASSION_CATEGORIES = {"sports", "football", "music", "film"}   # +10: what the user loves
SIDE_PASSIONS = {"gaming"}                                     # +5

# Sector of postings whose company is not in companies.yaml (JobSpy): known names first,
# then keywords. A keyword counts once in title/company/department, or 3+ times in the text,
# so a "sports club membership" line in the benefits does not make a bank a sports company.
KNOWN_COMPANIES = {
    "sports": ["dazn", "onefootball", "stats perform", "opta", "sportradar", "genius sports", "hudl", "statsbomb",
               "wyscout", "skillcorner", "kognia", "scisports", "second spectrum", "catapult", "kitman",
               "sofascore", "fotmob", "livescore", "transfermarkt", "fifa", "uefa", "laliga", "la liga",
               "bundesliga", "premier league", "lega serie a", "city football group", "red bull racing",
               "mclaren", "ferrari", "mercedes-amg", "williams racing", "formula 1", "adidas", "nike", "puma",
               "decathlon", "on running", "strava", "whoop", "oura", "garmin", "eurosport", "flutter entertainment",
               "betfair", "fanduel", "kambi", "betsson", "tipico", "entain", "sorare", "fc", "calcio",
               "football club", "real madrid", "juventus", "benfica", "ajax", "olympique"],
    "music": ["spotify", "deezer", "soundcloud", "epidemic sound", "universal music", "sony music",
              "warner music", "musixmatch", "ableton", "native instruments", "splice", "suno",
              "udio", "bandcamp", "beatport", "live nation", "ticketmaster", "eventim", "kobalt", "bmg",
              "audible", "storytel", "podimo", "songtradr", "landr", "bandlab", "shazam", "qobuz"],
    "film": ["netflix", "disney", "warner bros", "paramount", "universal pictures", "sony pictures", "mubi",
             "a24", "canal\\+", "studiocanal", "banijay", "fremantle", "endemol", "mediaset", "rai",
             "prosiebensat1", "prosiebensat.1", "rtl", "sky", "itv", "bbc", "viaplay", "framestore", "dneg", "industrial light",
             "weta", "pathé", "pathe", "gaumont", "luma ai", "synthesia", "heygen",
             "wonder dynamics", "flawless ai", "moonvalley", "dailymotion", "vimeo"],
}
# names that are also common words: only when they are the whole company name
KNOWN_EXACT = {"music": ["tidal", "believe", "audible"], "film": ["sky", "rai", "rtl", "itv"]}
for _sector, _names in KNOWN_EXACT.items():
    KNOWN_COMPANIES[_sector] = [n for n in KNOWN_COMPANIES[_sector] if n not in _names]
_LEGAL = r"(\s+(ltd|limited|gmbh|sas|sa|s\.p\.a\.|spa|inc|ab|ag|group|plc|digital|music|deutschland|italia|uk))*"
KNOWN_RX = {sector: re.compile(r"(?<![\w])(" + "|".join(names) + r")(?![\w])"
                               + (r"|^(" + "|".join(KNOWN_EXACT[sector]) + r")" + _LEGAL + r"\W*$" if sector in KNOWN_EXACT else ""), I)
            for sector, names in KNOWN_COMPANIES.items()}
SECTOR_WORDS = {
    "sports": re.compile(r"\b(football|soccer|calcio|f[uú]tbol|futebol|fu[sß]ball|sports?(?! club)|athletes?|"
                         r"formula ?1|motorsport|basketball|tennis|cycling|esports?|match data)\b", I),
    "music": re.compile(r"\b(music|musicians?|songs?|songwriters?|record labels?|recording artists?|"
                        r"royalt(y|ies)|playlists?|podcasts?|audiobooks?|concerts?|live events)\b", I),
    "film": re.compile(r"\b(film|films|filmmak\w*|cinema|movies?|tv (series|shows?)|television|"
                       r"broadcast(ing|ers?)?|visual effects|vfx|post-production|box office|"
                       r"video generation|generative video|streaming (service|platform) for (films?|movies?|series))\b", I),
}


def sector_of(job: Job) -> str:
    """'sports' | 'music' | 'film' | '' for a posting without a configured company category."""
    for sector, rx in KNOWN_RX.items():
        if rx.search(job.company):
            return sector
    head = f"{job.title} {job.company} {job.department}"
    for sector, rx in SECTOR_WORDS.items():
        if rx.search(head):
            return sector
    counts = {sector: len(rx.findall(job.description or "")) for sector, rx in SECTOR_WORDS.items()}
    best = max(counts, key=counts.get)
    return best if counts[best] >= 3 else ""


MIN_KEEP = 30
TODAY = date.today


@dataclass
class Assessment:
    score: int
    keep: bool
    level: str            # internship | graduate | unknown
    track: str            # ai_eng | ai_product | data | product | swe | other
    tier: str             # A | B | C | IT | ?
    countries: list[str]
    reasons: list[str] = field(default_factory=list)
    flags: list[str] = field(default_factory=list)
    rejected: str = ""
    sector: str = ""      # company category, or the one guessed by sector_of()


def level_of(title: str, level_hint: str = "") -> str:
    hint = level_hint.lower()
    if LEVEL_INTERN.search(title) or hint in ("internship", "intern"):
        return "internship"
    if LEVEL_GRAD.search(title) or hint in ("entry_level", "entry level", "graduate"):
        return "graduate"
    return "unknown"


def track_of(title: str, description: str = "") -> str:
    if AI_TITLE.search(title):
        return "ai_product" if PRODUCT_TITLE.search(title) else "ai_eng"
    if PRODUCT_TITLE.search(title):
        ai_mentions = len(re.findall(r"\b(ai|llms?|machine learning|genai|generative)\b", description, I))
        return "ai_product" if ai_mentions >= 4 else "product"
    if DATA_TITLE.search(title):
        return "data"
    if SWE_TITLE.search(title):
        return "swe"
    return "other"


def title_gate(title: str, level_hint: str = "") -> bool:
    """Cheap check on the title alone: could this be one of ours?"""
    level = level_of(title, level_hint)
    if SENIOR.search(title) and level == "unknown":
        return False
    track = track_of(title)
    return track in ("ai_eng", "ai_product") or (level != "unknown" and track != "other")


def assess(job: Job, today: date | None = None) -> Assessment:
    title, desc = job.title, job.description or ""
    countries = detect_countries(job.locations, job.countries)
    tier = best_tier(countries, job.locations)
    level = level_of(title, job.level_hint)
    track = track_of(title, desc)
    a = Assessment(0, False, level, track, tier, countries, sector=job.company_category or sector_of(job))
    score = 0

    if SENIOR.search(title) and level == "unknown":
        a.rejected = "ruolo senior"
        return a
    if track == "other" or (track in ("swe", "data", "product") and level == "unknown"):
        a.rejected = "fuori target"
        return a

    # level: from title, structured hint, or description
    if level == "unknown" and re.search(r"\b(recent graduates?|new grads?|0\s*[-–]\s*[12] years|no (prior )?experience required|graduate program)", desc, I):
        level = a.level = "graduate"
        score += 18; a.reasons.append("+18 junior/neolaureati (dalla descrizione)")
    elif level == "internship":
        score += 30; a.reasons.append("+30 tirocinio")
    elif level == "graduate":
        score += 28; a.reasons.append("+28 graduate/junior")
    if ENROLLED_TITLE.search(title):
        score -= 15
        a.flags.append("working student/tesi: part-time o tesi, non 6 mesi pieni")
        a.reasons.append("-15 working student/tesi")

    points = {"ai_eng": 40, "ai_product": 30, "data": 22, "product": 18, "swe": 12}[track]
    score += points
    a.reasons.append(f"+{points} ruolo {track}")

    tier_points = {"A": 20, "B": 8, "C": 0, "IT": 0, "?": 6}[tier]
    score += tier_points
    a.reasons.append(f"+{tier_points} zona {tier}" + (f" ({', '.join(countries)})" if countries else ""))
    if tier == "IT":
        a.flags.append("Italia")
    if tier in ("B", "C"):
        a.flags.append("serve visto?")

    remote = job.remote if job.remote is not None else is_remote_text(job.locations)
    if remote:
        a.flags.append("remoto")

    low = desc.lower()
    hits = [t for t in SKILL_TERMS if t in low]
    if hits:
        bonus = min(8, 2 * len(hits))
        score += bonus
        a.reasons.append(f"+{bonus} competenze tue nel testo ({', '.join(hits[:6])})")

    cat = a.sector.lower()
    if cat in PASSION_CATEGORIES:
        label = {"sports": "sport", "football": "calcio", "music": "musica", "film": "cinema e video"}[cat]
        score += 10; a.reasons.append(f"+10 settore che ami ({label})")
    elif cat in SIDE_PASSIONS:
        score += 5; a.reasons.append(f"+5 settore che ti piace ({cat})")
    elif cat == "ai_lab":
        score += 5; a.reasons.append("+5 AI lab")

    # ---- penalties and flags from the description
    if ENROLLED_DESC.search(desc) or re.search(r"pflichtpraktikum|mandatory internship|(?<!extra)(?<!extra-)curricular", title, I):
        score -= 5
        a.flags.append("richiede iscrizione all'università")
        a.reasons.append("-5 solo per studenti iscritti (controlla la data di laurea)")
    if PHD_DESC.search(desc) or re.search(r"\bph\.?d\b", title, I):
        score -= 20; a.flags.append("PhD"); a.reasons.append("-20 richiede PhD")
    years = [int(m.group(1)) for m in YEARS_DESC.finditer(desc) if int(m.group(1)) < 20]
    if years:
        need = min(years)
        if need >= 3:
            score -= 20; a.flags.append(f"{need}+ anni esperienza"); a.reasons.append(f"-20 chiede {need}+ anni")
        elif need == 2:
            score -= 5; a.flags.append("2 anni esperienza"); a.reasons.append("-5 chiede 2 anni")
    langs = {m.group(2).lower() for m in LANG_DESC.finditer(desc)} | {m.group(1).lower() for m in LANG_DESC_REVERSE.finditer(desc)}
    langs = {_LANG_IT.get(l, l) for l in langs}
    written_in = posting_language(desc)
    if written_in in ("de", "fr", "nl", "sv"):
        langs.add(_LANG_NAMES[written_in])
        a.flags.append(f"annuncio in {_LANG_NAMES[written_in]}")
    elif written_in in ("es", "pt"):
        a.flags.append(f"annuncio in {_LANG_NAMES[written_in]} (lo parli)")
    if langs:
        score -= 10; a.flags.append("lingua: " + ", ".join(sorted(langs))); a.reasons.append("-10 lingua che non parli")
    if OWN_LANG.search(desc):
        score += 3; a.flags.append("lingua tua richiesta (PT/ES/IT)"); a.reasons.append("+3 lingua che parli")
    if NO_VISA.search(desc):
        a.flags.append("nessuna sponsorship visto")
        if tier in ("B", "C"):
            score -= 10; a.reasons.append("-10 niente visto fuori UE")
    if UNPAID.search(desc):
        score -= 30; a.flags.append("non retribuito"); a.reasons.append("-30 non retribuito")
    if SUMMER_2027.search(desc) or SUMMER_2027.search(title):
        a.flags.append("estate 2027")
    elif YEAR_2027.search(desc) or YEAR_2027.search(title):
        score += 3; a.flags.append("cita il 2027"); a.reasons.append("+3 parla del 2027")
    months = {int(m.group(1)) for m in DURATION.finditer(desc) if 2 <= int(m.group(1)) <= 24}
    if months:
        a.flags.append("durata: " + "/".join(f"{m} mesi" for m in sorted(months)))
        if 6 in months:
            score += 3; a.reasons.append("+3 durata 6 mesi")
    if job.posted_at:
        try:
            age = ((today or TODAY()) - date.fromisoformat(job.posted_at[:10])).days
            if age > 120:
                score -= 5; a.flags.append(f"pubblicata {age} giorni fa"); a.reasons.append("-5 annuncio vecchio")
        except ValueError:
            pass
    if not desc.strip():
        score -= 10
        a.flags.append("descrizione assente: controlla lingua/requisiti sul link")
        a.reasons.append("-10 niente descrizione (valutato solo dal titolo)")

    a.score = max(0, min(100, score))
    a.keep = a.score >= MIN_KEEP
    return a
