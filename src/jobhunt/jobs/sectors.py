"""Industry of a posting's company, for every posting (not only the configured companies).

Order of evidence: the company's sector in companies.yaml or from a dedicated search; known company
names; keywords in title/company/department; keywords repeated 3+ times in the description (once is
not enough: "sports club membership" in the benefits does not make a bank a sports company); last,
the company type from companies.yaml (AI lab, big tech...).
"""

from __future__ import annotations

import re

from .models import Job

I = re.IGNORECASE

# key -> Italian label; the order is the one shown in the app
SECTORS = {
    "sports": "Sport e calcio",
    "music": "Musica e audio",
    "film": "Cinema e video",
    "gaming": "Videogiochi",
    "ai": "AI e machine learning",
    "tech": "Software e tech",
    "finance": "Finanza e fintech",
    "consulting": "Consulenza",
    "mobility": "Auto e mobilità",
    "aerospace": "Aerospazio e difesa",
    "energy": "Energia e clima",
    "health": "Salute e pharma",
    "consumer": "Consumo, retail e food",
    "industry": "Industria e manifattura",
    "public": "Pubblico e no profit",
    "other": "Altro",
}
PASSIONS = ("sports", "music", "film")

# company types of companies.yaml -> sector, when nothing more specific is known
CATEGORY_SECTOR = {
    "sports": "sports", "football": "sports", "music": "music", "film": "film", "gaming": "gaming",
    "ai_lab": "ai", "ai_scaleup": "ai", "consulting": "consulting", "aerospace": "aerospace",
    "bigtech": "tech", "scaleup": "tech", "medtech": "health", "mobility": "mobility", "industry": "industry",
    "energy": "energy", "engineering": "industry", "consumer": "consumer",
}

KNOWN_COMPANIES: dict[str, list[str]] = {
    "sports": ["dazn", "onefootball", "stats perform", "opta", "sportradar", "genius sports", "hudl", "statsbomb",
               "wyscout", "skillcorner", "kognia", "scisports", "second spectrum", "catapult", "kitman",
               "sofascore", "fotmob", "livescore", "transfermarkt", "fifa", "uefa", "laliga", "la liga",
               "bundesliga", "premier league", "lega serie a", "city football group", "red bull racing",
               "mclaren", "ferrari", "mercedes-amg", "williams racing", "formula 1", "adidas", "nike", "puma",
               "decathlon", "on running", "strava", "whoop", "oura", "garmin", "eurosport", "flutter entertainment",
               "betfair", "fanduel", "kambi", "betsson", "tipico", "entain", "sorare", "fc", "calcio",
               "football club", "real madrid", "juventus", "benfica", "ajax", "olympique", "red bull",
               "peloton", "zwift", "runna", "prizepicks", "winamax"],
    "music": ["spotify", "deezer", "soundcloud", "epidemic sound", "universal music", "sony music",
              "warner music", "musixmatch", "ableton", "native instruments", "splice", "suno",
              "udio", "bandcamp", "beatport", "live nation", "ticketmaster", "eventim", "kobalt", "bmg",
              "storytel", "podimo", "songtradr", "landr", "bandlab", "shazam", "qobuz", "distrokid",
              "sennheiser"],
    "film": ["netflix", "disney", "warner bros", "paramount", "universal pictures", "sony pictures", "mubi",
             "a24", "canal\\+", "studiocanal", "banijay", "fremantle", "endemol", "mediaset",
             "prosiebensat1", "prosiebensat.1", "bbc", "viaplay", "framestore", "dneg", "industrial light",
             "weta", "pathé", "pathe", "gaumont", "luma ai", "synthesia", "heygen", "hedra", "tavus", "pika",
             "runway", "descript", "wonder dynamics", "flawless ai", "moonvalley", "dailymotion", "vimeo",
             "tv 2"],
    "gaming": ["ubisoft", "epic games", "riot games", "supercell", "voodoo", "paradox interactive", "cd projekt",
               "wildlife studios", "gameloft", "embark studios", "king", "rovio", "miniclip", "electronic arts",
               "unity", "playtika", "rockstar"],
    "ai": ["openai", "anthropic", "cohere", "mistral", "aleph alpha", "perplexity", "isomorphic labs",
           "h company", "scale ai", "elevenlabs", "polyai", "photoroom", "lovable", "legora", "prolific",
           "dataiku", "owkin", "cradle", "pigment", "deepmind", "hugging face", "harmattan ai", "black forest labs",
           "kyutai", "poolside", "neura robotics"],
    "finance": ["stripe", "adyen", "n26", "monzo", "wise", "revolut", "qonto", "mollie", "sumup", "trade republic",
                "klarna", "allianz", "axa", "munich re", "swiss re", "generali", "zurich insurance", "ing", "rabobank",
                "abn amro", "unicredit", "hypovereinsbank", "intesa", "bnp paribas", "société générale",
                "deutsche bank", "commerzbank", "deutsche bundesbank", "ecb", "european central bank", "ubs",
                "pictet", "julius bär", "feri", "apg", "autoriteit financi\\w*", "bloomberg", "visa", "mastercard",
                "paypal", "jp ?morgan", "goldman sachs", "morgan stanley", "blackrock", "citadel"],
    "consulting": ["mckinsey", "boston consulting", "bcg", "bain", "deloitte", "pwc", "ey", "kpmg", "accenture",
                   "capgemini", "simon-kucher", "horváth", "horvath", "artefact", "ekimetrics", "faculty",
                   "datatonic", "thoughtworks", "tata consultancy", "talan", "charles river associates",
                   "ig&h", "&samhoud", "oliver wyman", "roland berger", "strategy&", "xebia", "eraneos",
                   "mindsquare", "trusteq", "adc consulting", "rgm consulting", "data consulting group",
                   "improven", "hso", "veneficus", "itility"],
    "mobility": ["bmw", "audi", "volkswagen", "mercedes-benz", "porsche", "stellantis", "renault", "volvo",
                 "tesla", "rivian", "cariad", "wayve", "sixt", "bolt", "uber", "free now", "flix", "clarios",
                 "fynch mobility", "kautex", "continental", "zf", "valeo", "polestar", "northvolt", "scania",
                 "traton", "deutsche bahn", "sbb"],
    "aerospace": ["airbus", "isar aerospace", "iceye", "planet", "skydio", "helsing", "rocket factory", "mtu aero",
                  "beyond gravity", "space applications", "the exploration company", "quantum systems",
                  "open cosmos", "d-orbit", "thales", "leonardo", "safran", "rheinmetall", "hensoldt",
                  "esa", "european space agency", "flyability", "destinus"],
    "energy": ["climeworks", "statkraft", "ørsted", "orsted", "vattenfall", "enel", "eni", "shell", "bp",
               "totalenergies", "equinor", "iberdrola", "edp", "e\\.on", "rwe", "octopus energy", "enpal",
               "1komma5", "sonnen", "the ocean cleanup", "world resources institute", "emmett green"],
    "health": ["roche", "novartis", "merck", "msd", "bayer", "sanofi", "novo nordisk", "genmab", "lonza",
               "takeda", "astrazeneca", "gsk", "pfizer", "thermo fisher", "siemens healthineers", "philips",
               "doctolib", "alan", "avelios", "lumc", "universitair medisch", "isala", "doctario",
               "dsm-firmenich", "rivm", "biontech", "illumina"],
    "consumer": ["hellofresh", "delivery hero", "wolt", "glovo", "picnic", "jumbo", "ahold", "albert heijn",
                 "nestlé", "nestle", "unilever", "magnum ice cream", "frieslandcampina", "danone", "l'oréal",
                 "loreal", "lvmh", "karl lagerfeld", "zalando", "ikea", "h&m", "inditex", "flaconi",
                 "mediamarkt", "schwarz", "lidl", "kaufland", "aldi", "gerolsteiner", "vistaprint",
                 "back market", "getyourguide", "booking", "travelperk", "prijsvrij", "tuinmaximaal",
                 "beiersdorf", "henkel", "p&g", "procter"],
    "industry": ["bosch", "siemens", "asml", "infineon", "nxp", "qualcomm", "applied materials", "trumpf",
                 "thyssenkrupp", "brenntag", "dow", "basf", "abb", "schneider electric", "vanderlande", "damen",
                 "signify", "bsh", "synapticon", "millibar", "swiss photonic", "stmicroelectronics", "zeiss",
                 "festo", "kuka", "hilti"],
    "tech": ["palantir", "databricks", "snowflake", "cloudflare", "mongodb", "gitlab", "datadog", "elastic",
             "celonis", "apple", "google", "microsoft", "meta", "amazon", "aws", "sap", "nvidia",
             "ibm", "oracle", "salesforce", "thomson reuters", "proton", "nexthink", "scandit", "contentful",
             "contentsquare", "mirakl", "miro", "typeform", "remote", "bsi software", "schwarz digits",
             "riverlane"],
    "public": ["ministerie", "ministry", "international telecommunication union", "united nations", "unicef",
               "european commission", "oecd", "world bank", "nvwa", "nederlandse voedsel", "bildungszentrum"],
}
# names that are also common words: only when they are the whole company name
KNOWN_EXACT = {"music": ["tidal", "believe", "audible"], "film": ["sky", "rai", "rtl", "itv"],
               "consulting": ["ey"], "health": ["alan"], "tech": ["remote", "proton"], "energy": ["bp", "eni"],
               "finance": ["ing", "apg"], "industry": ["dow"], "gaming": ["king"], "mobility": ["bolt", "zf"],
               "ai": ["h company"], "aerospace": ["planet", "esa"]}
_LEGAL = (r"(\s+(ltd|limited|gmbh|sas|sa|s\.p\.a\.|spa|inc|ab|ag|group|plc|digital|music|deutschland|italia|uk|"
          r"nederland|labs|bank|global|technologies|b\.v\.|bv|n\.v\.|nv))*")


def _known_rx(sector: str, names: list[str]) -> re.Pattern:
    exact = KNOWN_EXACT.get(sector, [])
    loose = [n for n in names if n not in exact]
    parts = [r"(?<![\w])(" + "|".join(loose) + r")(?![\w])"] if loose else []
    if exact:
        parts.append(r"^(" + "|".join(exact) + r")" + _LEGAL + r"\W*$")
    return re.compile("|".join(parts), I)


KNOWN_RX = {sector: _known_rx(sector, names + KNOWN_EXACT.get(sector, []))
            for sector, names in KNOWN_COMPANIES.items()}

# keywords; the passions come first so that "AI for football" is football
SECTOR_WORDS = {
    "sports": re.compile(r"\b(football|soccer|calcio|f[uú]tbol|futebol|fu[sß]ball|sports?(?! club)|athletes?|"
                         r"formula ?1|motorsport|basketball|tennis|cycling|esports?|match data|betting|sportsbook)\b", I),
    "music": re.compile(r"\b(music|musicians?|songs?|songwriters?|record labels?|recording artists?|"
                        r"royalt(y|ies)|playlists?|podcasts?|audiobooks?|concerts?|live events)\b", I),
    "film": re.compile(r"\b(film|films|filmmak\w*|cinema|movies?|tv (series|shows?)|television|"
                       r"broadcast(ing|ers?)?|visual effects|vfx|post-production|box office|"
                       r"video generation|generative video|streaming (service|platform) for (films?|movies?|series))\b", I),
    "gaming": re.compile(r"\b(video ?games?|gaming|game (studio|developer|design\w*)|gameplay|players? engagement|"
                         r"live ?ops|unreal engine)\b", I),
    "finance": re.compile(r"\b(bank(ing)?|fintech|payments?|insurance|insurer|reinsurance|asset management|"
                          r"wealth management|trading|investment bank\w*|credit risk|actuar\w+|lending|"
                          r"financial services|capital markets)\b", I),
    "consulting": re.compile(r"\b(consulting|consultancy|consultants?|advisory)\b", I),
    "mobility": re.compile(r"\b(automotive|vehicles?|cars?|autonomous driving|mobility|e-mobility|electric vehicles?|"
                           r"evs?|railways?|trucks?|fleet)\b", I),
    "aerospace": re.compile(r"\b(aerospace|aircraft|aviation|satellites?|space(craft)?|launch vehicles?|"
                            r"defen[cs]e|drones?|uav|avionics|rockets?)\b", I),
    "energy": re.compile(r"\b(energy|renewables?|solar|wind (power|farms?|turbines?)|grid|utilit(y|ies)|"
                         r"carbon|climate|decarboni[sz]\w+|sustainab\w+|hydrogen|batter(y|ies)|oil and gas)\b", I),
    "health": re.compile(r"\b(health ?care|healthtech|medical|medicine|clinical|patients?|pharma\w*|biotech\w*|"
                         r"drug (discovery|safety)|genomics|hospital|diagnostics?|life sciences)\b", I),
    "consumer": re.compile(r"\b(retail|e-?commerce|consumer goods|fmcg|cpg|grocery|groceries|food|beverages?|"
                           r"fashion|luxury|restaurants?|food delivery|travel|hospitality|marketplace)\b", I),
    "industry": re.compile(r"\b(manufacturing|industrial|factory|factories|production plants?|semiconductors?|"
                           r"chemicals?|machinery|supply chain|logistics|robotics|industry 4\.0)\b", I),
    "public": re.compile(r"\b(public sector|government|ministry|ngo|non-?profit|united nations|"
                         r"public administration|municipality)\b", I),
    "ai": re.compile(r"\b(ai lab|frontier (ai|models?)|foundation models?|large language models?|llms?|"
                     r"generative ai|genai|machine learning research)\b", I),
}
HEAD_SECTORS = ("sports", "music", "film", "gaming", "finance", "consulting", "mobility", "aerospace", "energy",
                "health", "consumer", "industry", "public")  # "ai" in a title says the role, not the industry


def sector_of(job: Job) -> str:
    """One of SECTORS for any posting."""
    cat = (job.company_category or "").lower()
    if CATEGORY_SECTOR.get(cat) in PASSIONS or cat == "gaming":
        return CATEGORY_SECTOR[cat]
    for sector, rx in KNOWN_RX.items():
        if rx.search(job.company):
            return sector
    head = f"{job.company} {job.department}"
    for sector in HEAD_SECTORS:
        if SECTOR_WORDS[sector].search(head):
            return sector
    for sector in PASSIONS + ("gaming",):
        if SECTOR_WORDS[sector].search(job.title):
            return sector
    if cat in CATEGORY_SECTOR:
        return CATEGORY_SECTOR[cat]
    counts = {sector: len(rx.findall(job.description or "")) for sector, rx in SECTOR_WORDS.items()}
    best = max(counts, key=counts.get)
    return best if counts[best] >= 3 else "other"
