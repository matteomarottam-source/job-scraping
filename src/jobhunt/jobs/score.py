"""Free local pre-filter: rules only, no LLM. Decides what is worth Claude's quota later.

Score 0-100 = level + role track + location + small bonuses - penalties.
Every point comes with a human-readable reason, and every risk becomes a flag.
What counts as a good match (roles, countries, languages, sectors, dates) comes from prefs.Prefs.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date

from ..prefs import DEFAULT_SKILLS, RANK_POINTS, Prefs
from ..prefs import load as load_prefs
from .location import best_tier, detect_countries, is_remote_text
from .models import Job
from .sectors import SECTORS, sector_of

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

# Tracks that only count when the user asks for them (Settings): checked besides the one above.
EXTRA_TITLES = {
    "consulting": re.compile(
        r"\b(consult\w*|advisory|strategy|strategic|business analyst|transformation|management trainee|"
        r"berater\w*|beratung|conseil|consultor\w*|consulenza|consulente)\b", I),
    "engineering": re.compile(
        r"\b((mechanical|industrial|process|manufacturing|production|quality|aerospace|automotive|structural|"
        r"design|r&d|electrical|electronics?|civil|chemical|systems?|test|validation|reliability|hardware|"
        r"energy|materials|mechatronics?|robotics|propulsion|thermal|simulation|cae|cad)\s+(engineer\w*|"
        r"engineering|intern\w*)|engineering (intern\w*|trainee|graduate|program\w*)|ingegner\w*|"
        r"ingenieur\w*|ing[ée]nieur\w*|r&d)\b", I),
    "operations": re.compile(
        r"\b(operations?|supply chain|logistics?|procurement|purchasing|sourcing|lean|planning|planner|"
        r"project management|project manager|pmo|operational excellence)\b", I),
    "finance": re.compile(
        r"\b(finance|financial|investment|banking|controlling|controller|audit\w*|m&a|private equity|"
        r"corporate finance|treasury|risk|valuation|equity research)\b", I),
}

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
    r"mandarin|chinese|korean|hebrew|arabic|greek|hungarian|romanian|spanish|portuguese|italian)\b"
    r"(?![^.\n;]{0,30}\b(plus|nice to have|advantage|advantageous|bonus|benefit|preferred|desirable)\b)", I)
LANG_DESC_REVERSE = re.compile(
    r"\b(german|french|dutch|swedish|danish|norwegian|finnish|polish|japanese|mandarin|spanish|portuguese|italian)\b"
    r"(?:\s+\w+){0,3}\s+(is (required|mandatory|a must)|required|mandatory)", I)
OWN_LANG = re.compile(
    r"\b(fluent|native|proficien\w*|business[- ]level)\W+(?:\w+\W+){0,3}?"
    r"(portuguese|spanish|italian|german|french|dutch|swedish|danish|norwegian|finnish|polish|czech|greek|"
    r"romanian|hungarian)\b", I)
NO_VISA = re.compile(
    r"((no|not|unable to|cannot|can['’]t|do not|don['’]t)\s+(offer|provide|sponsor)\w*\s+(\w+\s+){0,2}(visa|sponsorship)|"
    r"must (already )?have (the |full )?(right|authori[sz]ation|eligibility) to work|without (the need for )?(visa )?sponsorship)", I)
UNPAID = re.compile(r"\bunpaid\b|\bnon[- ]paid\b|\bnot paid\b", I)
DURATION = re.compile(r"\b(\d{1,2})\s*(?:-|–|to)?\s*\d{0,2}\s*(months?|monate[n]?|mois|meses|mesi)\b", I)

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
            "romanian": "rumeno", "spanish": "spagnolo", "portuguese": "portoghese", "italian": "italiano"}
_LANG_ISO = {"german": "de", "deutsch": "de", "french": "fr", "français": "fr", "francais": "fr", "dutch": "nl",
             "swedish": "sv", "danish": "da", "norwegian": "no", "finnish": "fi", "polish": "pl", "czech": "cs",
             "japanese": "ja", "mandarin": "zh", "chinese": "zh", "korean": "ko", "hebrew": "he", "arabic": "ar",
             "greek": "el", "hungarian": "hu", "romanian": "ro", "spanish": "es", "portuguese": "pt",
             "italian": "it"}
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


# Short names for the reasons ("+10 settore che ami (sport)"); other sectors use their label.
SECTOR_SHORT = {"sports": "sport", "music": "musica", "film": "cinema e video", "gaming": "videogiochi"}


MIN_KEEP = 30
TODAY = date.today


@dataclass
class Assessment:
    score: int
    keep: bool
    level: str            # internship | graduate | unknown
    track: str            # one of prefs.TRACKS, or other
    tier: str             # A | B | C | IT | ?
    countries: list[str]
    reasons: list[str] = field(default_factory=list)
    flags: list[str] = field(default_factory=list)
    rejected: str = ""
    sector: str = ""      # industry, one of sectors.SECTORS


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


def tracks_of(title: str, description: str = "") -> list[str]:
    """Every track the title could belong to: the main one, then the extra ones it matches."""
    found = [] if (t := track_of(title, description)) == "other" else [t]
    return found + [k for k, rx in EXTRA_TITLES.items() if rx.search(title) and k not in found]


def best_track(title: str, description: str = "", prefs: Prefs | None = None) -> tuple[str, int | None]:
    """The candidate track the user ranks highest, with its rank (None: not one the user wants)."""
    p = prefs or load_prefs()
    ranked = [(p.rank(t), t) for t in tracks_of(title, description) if p.rank(t) is not None]
    if not ranked:
        return track_of(title, description), None
    rank, track = min(ranked)
    return track, rank


def title_gate(title: str, level_hint: str = "", prefs: Prefs | None = None) -> bool:
    """Cheap check on the title alone: could this be one of ours?"""
    level = level_of(title, level_hint)
    if SENIOR.search(title) and level == "unknown":
        return False
    _, rank = best_track(title, prefs=prefs)
    return rank is not None and (rank < 2 or level != "unknown")


# ---- facts and score ----------------------------------------------------------
# A posting is judged in two steps. extract_facts() reads title, description and locations once and
# keeps what is the same for every user (level, candidate tracks, countries, languages required,
# PhD, years of experience...). score_facts() turns those facts into points with one user's
# preferences. The web version computes the facts at night and the score in each user's browser;
# assess() does both at once and gives the same result.

# Skills spotted for everyone (the web version cannot know each user's own list at night).
SKILL_VOCAB = list(dict.fromkeys(DEFAULT_SKILLS + [
    "machine learning", "deep learning", "nlp", "computer vision", "tensorflow", "keras", "jax", "spark",
    "pyspark", "airflow", "dbt", "snowflake", "databricks", "bigquery", "aws", "azure", "gcp", "docker",
    "kubernetes", "mlops", "git", "linux", "fastapi", "flask", "django", "typescript", "javascript",
    "react", "node", "java", "scala", "c++", "rust", "matlab", "simulink", "excel", "power bi",
    "tableau", "looker", "a/b test", "experimentation", "forecasting", "time series", "optimization",
    "reinforcement learning", "recommender", "vector database", "agentic", "mcp", "gemini", "anthropic",
    "mistral", "llama", "vllm", "ollama", "numpy", "scipy", "matplotlib", "streamlit", "postgres", "mongodb",
    "cad", "solidworks", "catia", "ansys", "abaqus", "cfd", "fea", "plc", "lean", "six sigma", "sap",
    "supply chain", "project management", "agile", "scrum", "jira", "financial modeling", "valuation",
    "powerpoint", "market research", "product management", "user research", "figma", "ux",
]))

_GRAD_DESC = re.compile(r"\b(recent graduates?|new grads?|0\s*[-–]\s*[12] years|no (prior )?experience required|"
                        r"graduate program)", I)
_EUROPE = re.compile(r"\b(europe|emea|eu)\b", I)
_YEAR = re.compile(r"\b(20\d\d)\b")
_SUMMER = re.compile(r"\bsummer\s+(internship\s+)?(20\d\d)\b", I)
_ENROLLED_TITLE_EXTRA = re.compile(r"pflichtpraktikum|mandatory internship|(?<!extra)(?<!extra-)curricular", I)
_PHD_TITLE = re.compile(r"\bph\.?d\b", I)
_LANG_IT_BY_ISO = {_LANG_ISO[name]: it for name, it in _LANG_IT.items()}


@dataclass
class Facts:
    """What a posting says, independent of who reads it. Every field is plain JSON."""
    level: str                 # internship | graduate | unknown, from title and source hint
    senior: bool               # senior words in the title
    track: str                 # main track of the title (other if none)
    tracks: list[str]          # every track the title could belong to, main one first
    countries: list[str]       # ISO-2 codes
    europe: bool               # a location says Europe/EMEA/EU (counts as tier A when no country is known)
    remote: bool
    sector: str
    ai_lab: bool               # company type "ai_lab" in companies.yaml
    grad_signal: bool          # the description invites recent graduates
    enrolled_title: bool       # working student / thesis in the title
    enrolled_only: bool        # only for enrolled students
    phd: bool                  # requires a PhD
    years_exp: int | None      # fewest years of experience asked (None: not asked)
    langs_required: list[str]  # ISO codes of languages the posting requires
    posting_lang: str          # language the description is written in ("" unknown)
    own_langs: list[str]       # ISO codes asked "fluent/native", good news if the user speaks them
    no_visa: bool
    unpaid: bool
    years: list[int]           # years (20xx) the title or description mentions
    summer_years: list[int]    # years of "summer (internship) 20xx"
    durations: list[int]       # durations in months (2-24)
    desc_empty: bool
    skills: list[str]          # terms of SKILL_VOCAB (and of extra_skills) found in the description
    posted_at: str             # YYYY-MM-DD or ""


def extract_facts(job: Job, extra_skills: list[str] | tuple[str, ...] = ()) -> Facts:
    title, desc = job.title, job.description or ""
    low = desc.lower()
    text = f"{title}\n{desc}"
    years = [int(m.group(1)) for m in YEARS_DESC.finditer(desc) if int(m.group(1)) < 20]
    return Facts(
        level=level_of(title, job.level_hint),
        senior=bool(SENIOR.search(title)),
        track=track_of(title, desc),
        tracks=tracks_of(title, desc),
        countries=detect_countries(job.locations, job.countries),
        europe=any(_EUROPE.search(loc) for loc in job.locations),
        remote=job.remote if job.remote is not None else is_remote_text(job.locations),
        sector=sector_of(job),
        ai_lab=job.company_category == "ai_lab",
        grad_signal=bool(_GRAD_DESC.search(desc)),
        enrolled_title=bool(ENROLLED_TITLE.search(title)),
        enrolled_only=bool(ENROLLED_DESC.search(desc) or _ENROLLED_TITLE_EXTRA.search(title)),
        phd=bool(PHD_DESC.search(desc) or _PHD_TITLE.search(title)),
        years_exp=min(years) if years else None,
        langs_required=sorted({_LANG_ISO[n] for n in
                               {m.group(2).lower() for m in LANG_DESC.finditer(desc)}
                               | {m.group(1).lower() for m in LANG_DESC_REVERSE.finditer(desc)}}),
        posting_lang=posting_language(desc),
        own_langs=sorted({_LANG_ISO[m.group(2).lower()] for m in OWN_LANG.finditer(desc)}),
        no_visa=bool(NO_VISA.search(desc)),
        unpaid=bool(UNPAID.search(desc)),
        years=sorted({int(y) for y in _YEAR.findall(text)}),
        summer_years=sorted({int(m.group(2)) for m in _SUMMER.finditer(text)}),
        durations=sorted({int(m.group(1)) for m in DURATION.finditer(desc) if 2 <= int(m.group(1)) <= 24}),
        desc_empty=not desc.strip(),
        skills=[t for t in dict.fromkeys([*SKILL_VOCAB, *extra_skills]) if t in low],
        posted_at=job.posted_at or "",
    )


def score_facts(f: Facts, today: date | None = None, prefs: Prefs | None = None) -> Assessment:
    """One user's score for a posting, from its facts. Same rules, same points as always."""
    p = prefs or load_prefs()
    tier = best_tier(f.countries, ["europe"] if f.europe else None, p)
    ranked = [(p.rank(t), t) for t in f.tracks if p.rank(t) is not None]
    if ranked:
        rank, track = min(ranked)  # the candidate track the user ranks highest
    else:
        track, rank = f.track, None  # not one the user wants
    level = f.level
    a = Assessment(0, False, level, track, tier, list(f.countries), sector=f.sector)
    score = 0

    if f.senior and level == "unknown":
        a.rejected = "ruolo senior"
        return a
    if rank is None or (rank >= 2 and level == "unknown"):
        a.rejected = "fuori target"
        return a
    if level != "unknown" and level not in p.levels:
        a.rejected = "livello non cercato"
        return a

    if level == "unknown" and f.grad_signal:
        level = a.level = "graduate"
        score += 18; a.reasons.append("+18 junior/neolaureati (dalla descrizione)")
    elif level == "internship":
        score += 30; a.reasons.append("+30 tirocinio")
    elif level == "graduate":
        score += 28; a.reasons.append("+28 graduate/junior")
    if f.enrolled_title and not p.enrolled:
        score -= 15
        a.flags.append("working student/tesi: part-time o tesi, non 6 mesi pieni")
        a.reasons.append("-15 working student/tesi")

    points = RANK_POINTS[min(rank, len(RANK_POINTS) - 1)]
    score += points
    a.reasons.append(f"+{points} ruolo {track}")

    tier_points = {"A": 20, "B": 8, "C": 0, "IT": 0, "?": 6}[tier]
    score += tier_points
    a.reasons.append(f"+{tier_points} zona {tier}" + (f" ({', '.join(f.countries)})" if f.countries else ""))
    if tier == "IT":
        a.flags.append({"IT": "Italia"}.get(p.countries.home, p.countries.home or "nel tuo paese"))
    if tier in ("B", "C"):
        a.flags.append("serve visto?")

    if f.remote:
        a.flags.append("remoto")

    found = set(f.skills)
    hits = [t for t in p.skills if t in found]
    if hits:
        bonus = min(8, 2 * len(hits))
        score += bonus
        a.reasons.append(f"+{bonus} competenze tue nel testo ({', '.join(hits[:6])})")

    if a.sector in p.sectors.love:
        score += 10; a.reasons.append(f"+10 settore che ami ({_sector_name(a.sector)})")
    elif a.sector in p.sectors.like:
        score += 5; a.reasons.append(f"+5 settore che ti piace ({_sector_name(a.sector)})")
    elif f.ai_lab and {"ai_eng", "ai_product"} & set(p.roles[:2]):
        score += 5; a.reasons.append("+5 AI lab")

    # ---- penalties and flags from the description
    if not p.enrolled and f.enrolled_only:
        score -= 5
        a.flags.append("richiede iscrizione all'università")
        a.reasons.append("-5 solo per studenti iscritti (controlla la data di laurea)")
    if f.phd:
        score -= 20; a.flags.append("PhD"); a.reasons.append("-20 richiede PhD")
    if f.years_exp is not None:
        need = f.years_exp
        if need >= 3:
            score -= 20; a.flags.append(f"{need}+ anni esperienza"); a.reasons.append(f"-20 chiede {need}+ anni")
        elif need == 2:
            score -= 5; a.flags.append("2 anni esperienza"); a.reasons.append("-5 chiede 2 anni")
    spoken = set(p.languages)
    langs = {_LANG_IT_BY_ISO[iso] for iso in f.langs_required if iso not in spoken}
    written_in = f.posting_lang
    if written_in and written_in != "en" and written_in not in spoken:
        langs.add(_LANG_NAMES[written_in])
        a.flags.append(f"annuncio in {_LANG_NAMES[written_in]}")
    elif written_in and written_in != "en":
        a.flags.append(f"annuncio in {_LANG_NAMES[written_in]} (lo parli)")
    if langs:
        score -= 10; a.flags.append("lingua: " + ", ".join(sorted(langs))); a.reasons.append("-10 lingua che non parli")
    own = sorted(iso for iso in f.own_langs if iso in spoken - {"en"})
    if own:
        score += 3; a.flags.append(f"lingua tua richiesta ({'/'.join(x.upper() for x in own)})")
        a.reasons.append("+3 lingua che parli")
    if f.no_visa:
        a.flags.append("nessuna sponsorship visto")
        if tier in ("B", "C"):
            score -= 10; a.reasons.append("-10 niente visto fuori UE")
    if f.unpaid:
        score -= 30; a.flags.append("non retribuito"); a.reasons.append("-30 non retribuito")
    y = p.start_year
    if y in f.summer_years:
        a.flags.append(f"estate {y}")
    elif y in f.years:
        score += 3; a.flags.append(f"cita il {y}"); a.reasons.append(f"+3 parla del {y}")
    if f.durations:
        a.flags.append("durata: " + "/".join(f"{m} mesi" for m in f.durations))
        if p.duration_months in f.durations:
            score += 3; a.reasons.append(f"+3 durata {p.duration_months} mesi")
    if f.posted_at:
        try:
            age = ((today or TODAY()) - date.fromisoformat(f.posted_at[:10])).days
            if age > 120:
                score -= 5; a.flags.append(f"pubblicata {age} giorni fa"); a.reasons.append("-5 annuncio vecchio")
        except ValueError:
            pass
    if f.desc_empty:
        score -= 10
        a.flags.append("descrizione assente: controlla lingua/requisiti sul link")
        a.reasons.append("-10 niente descrizione (valutato solo dal titolo)")

    a.score = max(0, min(100, score))
    a.keep = a.score >= MIN_KEEP
    return a


def assess(job: Job, today: date | None = None, prefs: Prefs | None = None) -> Assessment:
    p = prefs or load_prefs()
    return score_facts(extract_facts(job, p.skills), today, p)


def _sector_name(key: str) -> str:
    return SECTOR_SHORT.get(key) or SECTORS.get(key, key).lower()
