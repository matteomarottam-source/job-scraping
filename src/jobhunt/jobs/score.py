"""Free local pre-filter: rules only, no LLM. Decides what is worth Claude's quota later.

Score 0-100 = level + role track + location + small bonuses - penalties.
Every point comes with a human-readable reason, and every risk becomes a flag.
What counts as a good match (roles, countries, languages, sectors, dates) comes from prefs.Prefs.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date

from ..prefs import CONTRACTS, DEFAULT_SKILLS, HOURS, RANK_POINTS, TRACKS, Prefs
from ..prefs import load as load_prefs
from .location import best_tier, detect_countries, is_remote_text
from .models import Job
from .sectors import SECTORS, sector_of

I = re.I

# ---- title patterns ---------------------------------------------------------
LEVEL_INTERN = re.compile(
    r"\b(intern|interns|internship|praktikum|praktikant(in)?|stagiaire|(?<![-\w])stage(?![-\w])|stagiair|"
    r"est[áa]gio|pr[áa]cticas|becari[oa]|trainee(ship)?|tirocinio|werkstudent(in)?|working student|"
    r"thesis|abschlussarbeit|masterarbeit|summer student|placement|co-?op|stagista|stagisti|tirocinante|"
    r"estagi[áa]ri[oa]|praktikant(er)?|praktikplats|praktik|stagiair(e)?s?|tesi di laurea)\b", I)
LEVEL_GRAD = re.compile(
    r"\b(graduate|new grad|grad|entry[- ]level|j[uú]nior|jr\.?|early[- ]career|apprentice|"
    r"young professional|rotational|graduate program(me)?|starter|associate (data|ai|ml|machine)|"
    r"associate product manager|apm|neolaureat[oaie]|neo[- ]laureat[oaie]|absolvent(in|en)?|"
    r"berufseinsteiger\w*|einsteiger\w*|jeunes? dipl[oô]m[ée]e?s?|reci[ée]n titulad[oa]s?|rec[ée]m[- ]formad[oa]s?|"
    r"nyexaminerad\w*|alternance|alternant|apprenti|duales studium)\b", I)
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
SOFTWARE_TITLE = re.compile(r"\b(software|developer|backend|back-end|front[- ]?end|full[- ]?stack|python|web|"
                            r"cloud|devops|platform|infrastructure|firmware|embedded software)\b", I)

# Tracks that only count when the user asks for them (Settings): checked besides the one above.
EXTRA_TITLES = {
    "consulting": re.compile(
        r"\b(consult\w*|advisory|strategy|strategic|business analyst|transformation|management trainee|"
        r"\w*berater\w*|\w*beratung|conseil|consultor\w*|consultoria|consulenza|consulente|konsult\w*|"
    r"adviseur|advies)\b", I),
    "engineering": re.compile(
        r"\b((mechanical|industrial|process|manufacturing|production|quality|aerospace|automotive|structural|"
        r"design|r&d|electrical|electronics?|civil|chemical|systems?|test|validation|reliability|hardware|"
        r"energy|materials|mechatronics?|robotics|propulsion|thermal|simulation|cae|cad)\s+(engineer\w*|"
        r"engineering|intern\w*)|engineering (intern\w*|trainee|graduate|program\w*)|ingegner\w*|"
        r"\w*ingenieur\w*|ing[ée]nieur\w*|ingenier[oa]s?|ingenier[ií]a|engenheir[oa]s?|engenharia|"
    r"\w*ingenj[öo]r\w*|maschinenbau\w*|\w*konstrukt(eur|ion)\w*|elektrotechnik|verfahrenstechnik|"
    r"fertigungstechnik|produktionstechnik|werktuigbouw\w*|progettist[ai]|ufficio tecnico|"
    r"meccanic[ao] industriale|ingegneria|bureau d['’]?[ée]tudes|m[ée]canique|g[ée]nie)\b", I),
    "operations": re.compile(
        r"\b(operations?|supply chain|logistics?|procurement|purchasing|sourcing|lean|planning|planner|"
        r"project management|project manager|pmo|operational excellence|logisti[ck]\w*|einkauf|beschaffung|"
    r"acquisti|approvvigionament\w*|achats|compras|inköp\w*|pianificazione|produktionsplan\w*|"
    r"projektmanag\w*|gestione progetti)\b", I),
    "finance": re.compile(
        r"\b(finance|financial|investment|banking|controlling|controller|audit\w*|m&a|private equity|"
        r"corporate finance|treasury|risk|valuation|equity research|accounting|accountant|finanz\w*|"
    r"finanza|finanzas|finan[cç]as|contabil\w*|comptab\w*|buchhalt\w*|rechnungswesen|tesoreria|"
    r"revisione contabile|wirtschaftspr[üu]f\w*|ekonom\w*|redovis\w*)\b", I),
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
    r"mandarin|chinese|korean|hebrew|arabic|greek|hungarian|romanian|spanish|portuguese|italian|"
    r"thai|vietnamese|russian)\b(?![^.\n;]{0,30}\b(plus|nice to have|advantage|advantageous|bonus|benefit|preferred|desirable)\b)", I)
LANG_DESC_REVERSE = re.compile(
    r"(?<!\bno )(?<!\bnot )\b(german|french|dutch|swedish|danish|norwegian|finnish|polish|japanese|mandarin|korean|chinese|spanish|"
    r"portuguese|italian|thai|vietnamese|russian)\b"
    r"(?:\s+\w+){0,3}\s+(is (required|mandatory|a must)|required|mandatory)", I)
OWN_LANG = re.compile(
    r"\b(fluent|native|proficien\w*|business[- ]level)\W+(?:\w+\W+){0,3}?"
    r"(portuguese|spanish|italian|german|french|dutch|swedish|danish|norwegian|finnish|polish|czech|greek|"
    r"romanian|hungarian)\b", I)
NO_VISA = re.compile(
    r"((no|not|unable to|cannot|can['’]t|do not|don['’]t)\s+(offer|provide|sponsor)\w*\s+(\w+\s+){0,2}(visa|sponsorship)|"
    r"must (already )?have (the |full )?(right|authori[sz]ation|eligibility) to work|without (the need for )?(visa )?sponsorship)", I)
UNPAID = re.compile(r"\bunpaid\b|\bnon[- ]paid\b|\bnot paid\b", I)
CONTRACT_RX = {
    "permanent": re.compile(r"tempo indeterminato|contratto indeterminato|\bpermanent (contract|position|role|job)\b|"
                            r"\bunbefristet\w*|\bcdi\b|contrato indefinido|contrato sem termo", I),
    "fixed_term": re.compile(r"tempo determinato|contratto determinato|\bfixed[- ]term\b|temporary (contract|position)|"
                             r"\bbefristet\w*|\bcdd\b|contrato temporal|sostituzione maternit", I),
    # "P.IVA 01234567890" at the foot of a company page is the employer's number, not a contract
    "freelance": re.compile(r"(partita iva|\bp\.? ?iva\b)(?!\W{0,3}\d)|libero professionista|libera professione|"
                            r"libero[- ]professional\w*|\bfreelance\w*|self[- ]employed|\bfreiberuf\w*|aut[oó]nomo", I),
    "apprenticeship": re.compile(r"apprendistato|\bapprenticeship\b|\bausbildung\b|\balternance\b", I),
}
HOURS_RX = {
    "full_time": re.compile(r"\bfull[- ]?time\b|tempo pieno|\bvollzeit\b|temps plein|jornada completa", I),
    "part_time": re.compile(r"\bpart[- ]?time\b|tempo parziale|\bteilzeit\b|temps partiel|media jornada", I),
}
NIGHTS = re.compile(r"turni? (notturn\w*|di notte)|\bnott(i|urno)\b|\bnight shifts?\b|\bnachtdienst\w*|"
                    r"\bnight work\b|travail de nuit", I)
SHIFTS = re.compile(r"\bturni\b|\bturnazione\b|\bh24\b|\bshift work\b|\brotating shifts?\b|\bschichtdienst\w*", I)

DURATION = re.compile(r"\b(\d{1,2})\s*(?:-|–|to)?\s*\d{0,2}\s*(months?|monate[n]?|mois|meses|mesi)\b", I)

_STOPWORDS = {
    "en": "the and to of you we with for our is will are your",
    "de": "und der die das mit für wir sie ist bei eine auf von dein deine ihre oder nicht werden",
    "fr": "et les des vous nous pour une dans avec est sur votre aux être",
    "nl": "het van wij voor een met bij jouw zijn ons naar onze ook",
    "sv": "och att för är som med vi på till har av",
    "es": "y los las con el una por del nuestro nuestra",
    "pt": "os com uma não você nosso nossa da do das dos",
    "it": "il di che per con della delle degli nel nella sono una gli alla dei ai essere nostro nostra",
}
_STOPSETS = {lang: set(words.split()) for lang, words in _STOPWORDS.items()}
_LANG_IT = {"german": "tedesco", "deutsch": "tedesco", "french": "francese", "français": "francese",
            "francais": "francese", "dutch": "olandese", "swedish": "svedese", "danish": "danese",
            "norwegian": "norvegese", "finnish": "finlandese", "polish": "polacco", "czech": "ceco",
            "japanese": "giapponese", "mandarin": "cinese", "chinese": "cinese", "korean": "coreano",
            "hebrew": "ebraico", "arabic": "arabo", "greek": "greco", "hungarian": "ungherese",
            "romanian": "rumeno", "spanish": "spagnolo", "portuguese": "portoghese", "italian": "italiano",
            "thai": "thailandese", "vietnamese": "vietnamita", "russian": "russo"}
_LANG_ISO = {"german": "de", "deutsch": "de", "french": "fr", "français": "fr", "francais": "fr", "dutch": "nl",
             "swedish": "sv", "danish": "da", "norwegian": "no", "finnish": "fi", "polish": "pl", "czech": "cs",
             "japanese": "ja", "mandarin": "zh", "chinese": "zh", "korean": "ko", "hebrew": "he", "arabic": "ar",
             "greek": "el", "hungarian": "hu", "romanian": "ro", "spanish": "es", "portuguese": "pt",
             "italian": "it", "thai": "th", "vietnamese": "vi", "russian": "ru"}
_LANG_NAMES = {"de": "tedesco", "fr": "francese", "nl": "olandese", "sv": "svedese",
               "es": "spagnolo", "pt": "portoghese", "it": "italiano", "en": "inglese",
               "ja": "giapponese", "zh": "cinese", "ko": "coreano", "th": "thailandese", "ru": "russo",
               "ar": "arabo", "he": "ebraico", "el": "greco", "vi": "vietnamita"}
# Scripts that tell the language at a glance (checked in this order: kana before the Chinese characters
# Japanese also uses).
_SCRIPTS = [("ko", "\uac00-\ud7af"), ("ja", "\u3040-\u30ff"), ("zh", "\u4e00-\u9fff"), ("th", "\u0e00-\u0e7f"),
            ("ru", "\u0400-\u04ff"), ("ar", "\u0600-\u06ff"), ("he", "\u0590-\u05ff"), ("el", "\u0370-\u03ff")]
_SCRIPT_RX = {lang: re.compile(f"[{chars}]") for lang, chars in _SCRIPTS}
_VIETNAMESE = re.compile("[ạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹđ]")
# "French or English", "German and/or Spanish": a choice, not a must.
_LANG_CHOICE = re.compile(r"\bor\b|/|\boder\b|\bou\b", I)
# The language people speak at home in a country: postings in it need no flag for them.
HOME_LANG = {"IT": "it", "DE": "de", "AT": "de", "FR": "fr", "ES": "es", "PT": "pt", "NL": "nl", "SE": "sv",
             "GB": "en", "IE": "en", "US": "en"}


def norm_text(text: str) -> str:
    """Lower case, no accents, single spaces: "Infermiere/a – Modica (RG)" -> "infermiere/a - modica (rg)"."""
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return re.sub(r"\s+", " ", text)


def has_word(text: str, word: str) -> bool:
    """Is `word` (or a phrase) in the normalised text, as whole words?"""
    w = norm_text(word).strip()
    return bool(w) and re.search(r"(?<![a-z0-9])" + re.escape(w) + r"(?![a-z0-9])", text) is not None


def custom_matches(title: str, prefs: Prefs) -> list[str]:
    """Ids of the user's own roles whose words are in the title (and none of their exclusions)."""
    t = norm_text(title)
    return [r.id for r in prefs.custom_roles
            if any(has_word(t, w) for w in r.words) and not any(has_word(t, w) for w in r.exclude)]


def posting_language(text: str) -> str:
    """Main language of a description: from its script (Korean, Japanese...), else from stopword counts
    ("" if too short or unclear)."""
    sample = text[:4000]
    latin = len(re.findall(r"[A-Za-z]", sample))
    for lang, rx in _SCRIPT_RX.items():
        if len(rx.findall(sample)) > max(latin, 40) / 2:
            return lang
    if len(_VIETNAMESE.findall(sample)) >= 15:
        return "vi"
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
        # "Mechanical Engineer" matched only the generic "engineer": the more precise track wins
        if not SOFTWARE_TITLE.search(title) and EXTRA_TITLES["engineering"].search(title):
            return "engineering"
        return "swe"
    return "other"


def tracks_of(title: str, description: str = "") -> list[str]:
    """Every track the title could belong to: the main one, then the extra ones it matches."""
    found = [] if (t := track_of(title, description)) == "other" else [t]
    return found + [k for k, rx in EXTRA_TITLES.items() if rx.search(title) and k not in found]


def best_track(title: str, description: str = "", prefs: Prefs | None = None) -> tuple[str, int | None]:
    """The candidate track the user ranks highest, with its rank (None: not one the user wants)."""
    p = prefs or load_prefs()
    candidates = tracks_of(title, description) + custom_matches(title, p)
    ranked = [(p.rank(t), t) for t in candidates if p.rank(t) is not None]
    if not ranked:
        return track_of(title, description), None
    rank, track = min(ranked)
    return track, rank


def title_gate(title: str, level_hint: str = "", prefs: Prefs | None = None, any_rank: bool = False) -> bool:
    """Cheap check on the title alone: could this be one of ours? A title with no level word passes for
    the user's first two roles only, unless `any_rank` (the night collection for everyone: every
    role counts the same, each browser ranks them afterwards)."""
    p = prefs or load_prefs()
    level = level_of(title, level_hint)
    experienced = "experienced" in p.levels
    if SENIOR.search(title) and level == "unknown" and not experienced:
        return False
    _, rank = best_track(title, prefs=p)
    return rank is not None and (any_rank or rank < 2 or level != "unknown" or experienced)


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
    title: str                 # for the user's own roles, matched when scoring
    locations: list[str]       # as the source wrote them, for the user's own places
    near: list[str]            # places whose search found the posting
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
    langs_strict: list[str]    # of those, the ones asked as a must, not as a choice ("French or English")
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
    contracts: list[str]       # prefs.CONTRACTS keys the posting mentions
    hours: list[str]           # full_time / part_time mentioned
    nights: bool               # night shifts
    shifts: bool               # shift work


def strict_languages(desc: str) -> list[str]:
    """ISO codes of the languages a description asks as a must: "fluent in both Korean and English" asks
    Korean, "fluency in French and/or Spanish" leaves a choice and asks none."""
    found = set()
    for m in [*LANG_DESC.finditer(desc), *LANG_DESC_REVERSE.finditer(desc)]:
        name = (m.group(2) if m.re is LANG_DESC else m.group(1)).lower()
        before = re.split(r"[.;\n]", desc[max(0, m.start() - 15):m.start()])[-1]  # "German or Dutch is required"
        end = re.search(r"[.;\n]", desc[m.end():])
        clause = before + desc[m.start():m.end() + (end.start() if end else 60)][:120]
        if not _LANG_CHOICE.search(clause):
            found.add(_LANG_ISO[name])
    return sorted(found)


def extract_facts(job: Job, extra_skills: list[str] | tuple[str, ...] = ()) -> Facts:
    title, desc = job.title, job.description or ""
    low = desc.lower()
    text = f"{title}\n{desc}"
    terms = f"{text}\n{job.employment_type.replace('fulltime', 'full-time').replace('parttime', 'part-time')}"
    years = [int(m.group(1)) for m in YEARS_DESC.finditer(desc) if int(m.group(1)) < 20]
    return Facts(
        title=title,
        locations=list(job.locations),
        near=list(job.near),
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
        langs_strict=strict_languages(desc),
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
        contracts=[k for k, rx in CONTRACT_RX.items() if rx.search(terms)],
        hours=[k for k, rx in HOURS_RX.items() if rx.search(terms)],
        nights=bool(NIGHTS.search(text)),
        shifts=bool(SHIFTS.search(text)),
    )


def _place_of(f: Facts, p: Prefs) -> str | None:
    """The user's place the posting is in: its location names the place or one of its towns, or a search
    around that place found it (and it does not say it is in another country). None: none of them."""
    where = norm_text(" | ".join(f.locations))
    for pl in p.places:
        if any(has_word(where, w) for w in [pl.name, *pl.words]):
            return pl.name
    for pl in p.places:
        if pl.name in f.near and (not f.countries or pl.country in f.countries):
            return pl.name
    return None


def score_facts(f: Facts, today: date | None = None, prefs: Prefs | None = None) -> Assessment:
    """One user's score for a posting, from its facts."""
    p = prefs or load_prefs()
    tier = best_tier(f.countries, ["europe"] if f.europe else None, p)
    candidates = f.tracks + custom_matches(f.title, p)
    ranked = [(p.rank(t), t) for t in candidates if p.rank(t) is not None]
    if ranked:
        rank, track = min(ranked)  # the candidate track the user ranks highest
    else:
        track, rank = f.track, None  # not one the user wants
    level = f.level
    experienced = "experienced" in p.levels
    a = Assessment(0, False, level, track, tier, list(f.countries), sector=f.sector)
    score = 0

    if f.senior and level == "unknown" and not experienced:
        a.rejected = "ruolo senior"
        return a
    if rank is None or (rank >= 2 and level == "unknown" and not experienced):
        a.rejected = "fuori target"
        return a
    if level != "unknown" and level not in p.levels:
        a.rejected = "livello non cercato"
        return a

    # Where and in which language are limits, not points: an offer in a place or a language the user
    # did not choose is not shown at all.
    place = _place_of(f, p) if p.places else None
    if p.places:
        if place is None and not (f.remote and p.remote_ok):
            a.rejected = "fuori zona"
            return a
    elif tier == "C":
        a.rejected = "paese non cercato"
        return a
    spoken = set(p.languages)
    written_in = f.posting_lang
    if written_in and written_in not in spoken:
        a.rejected = f"annuncio in {_LANG_NAMES.get(written_in, written_in)}"
        return a
    must = sorted({_LANG_IT_BY_ISO[iso] for iso in f.langs_strict if iso not in spoken})
    if must:
        a.rejected = "chiede " + ", ".join(must)
        return a

    if level == "unknown" and f.grad_signal:
        level = a.level = "graduate"
        score += 18; a.reasons.append("+18 junior/neolaureati (dalla descrizione)")
    elif level == "unknown" and experienced:
        if f.senior:
            score += 15; a.flags.append("ruolo senior"); a.reasons.append("+15 ruolo senior")
        else:
            score += 28; a.reasons.append("+28 livello adatto a chi ha esperienza")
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
    a.reasons.append(f"+{points} ruolo {track if track in TRACKS else p.role_label(track)}")

    if p.places:
        if place is not None:
            score += 20; a.reasons.append(f"+20 zona {place}"); a.flags.append(place)
        else:
            score += 10; a.reasons.append("+10 da remoto")
    else:
        tier_points = {"A": 20, "B": 8, "C": 0, "IT": 0, "?": 6}[tier]
        score += tier_points
        a.reasons.append(f"+{tier_points} zona {tier}" + (f" ({', '.join(f.countries)})" if f.countries else ""))
        if tier == "IT":
            a.flags.append({"IT": "Italia"}.get(p.countries.home, p.countries.home or "nel tuo paese"))
        if tier == "B":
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

    # ---- contract, hours, shifts: what the posting says against what the user wants
    for key in f.contracts:
        a.flags.append(CONTRACTS[key].lower())
    if p.contracts and f.contracts:
        if set(f.contracts) & set(p.contracts):
            score += 5; a.reasons.append("+5 contratto che cerchi")
        else:
            score -= 15; a.reasons.append("-15 contratto diverso da quello che cerchi")
    if p.hours and f.hours and not set(f.hours) & set(p.hours):
        score -= 10; a.flags.append(HOURS[f.hours[0]].lower()); a.reasons.append("-10 orario diverso da quello che cerchi")
    if f.nights:
        a.flags.append("turni di notte")
        if not p.nights_ok:
            score -= 15; a.reasons.append("-15 turni di notte")
    elif f.shifts:
        a.flags.append("lavoro su turni")

    # ---- penalties and flags from the description
    if not p.enrolled and f.enrolled_only:
        score -= 5
        a.flags.append("richiede iscrizione all'università")
        a.reasons.append("-5 solo per studenti iscritti (controlla la data di laurea)")
    if f.phd:
        score -= 20; a.flags.append("PhD"); a.reasons.append("-20 richiede PhD")
    if f.years_exp is not None:
        need = f.years_exp
        gap = need - max(0, p.experience_years)  # years asked beyond the ones the user has
        if gap >= 3:
            score -= 20; a.flags.append(f"{need}+ anni esperienza"); a.reasons.append(f"-20 chiede {need}+ anni")
        elif gap == 2:
            score -= 5; a.flags.append(f"{need} anni esperienza"); a.reasons.append(f"-5 chiede {need} anni")
    langs = {_LANG_IT_BY_ISO[iso] for iso in f.langs_required if iso not in spoken}
    if written_in and written_in not in ("en", HOME_LANG.get(p.countries.home, "")):
        a.flags.append(f"annuncio in {_LANG_NAMES[written_in]} (lo parli)")
    if langs:
        score -= 10; a.flags.append("lingua: " + ", ".join(sorted(langs))); a.reasons.append("-10 lingua che non parli")
    own = sorted(iso for iso in f.own_langs if iso in spoken - {"en"})
    if own:
        score += 3; a.flags.append(f"lingua tua richiesta ({'/'.join(x.upper() for x in own)})")
        a.reasons.append("+3 lingua che parli")
    if f.no_visa:
        a.flags.append("nessuna sponsorship visto")
        if tier in ("B", "C") and not p.places:
            score -= 10; a.reasons.append("-10 niente visto fuori UE")
    if f.unpaid:
        score -= 30; a.flags.append("non retribuito"); a.reasons.append("-30 non retribuito")
    if "internship" in p.levels:  # start year and length only matter for an internship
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
