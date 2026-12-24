"""Free local pre-filter: rules only, no LLM. Decides what is worth Claude's quota later.

Score 0-100 = how realistic an offer is for the user: points for what fits (level, role, a country
without a visa, skills, sector), then ceilings for what makes it unlikely (a visa nobody sponsors, a
requirement the user does not meet, years of experience). Bands: 85+ apply now, 70-84 good, 50-69 worth
a look, under 50 weak. Every point comes with a human-readable reason, every ceiling with its "max N"
line, and every risk becomes a flag. tests/test_calibration.py measures the score against marks given
by reading whole postings.
What counts as a good match (roles, countries, languages, sectors, dates) comes from prefs.Prefs.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date

from ..prefs import BRANCHES, CONTRACTS, HOURS, NO_ROLE_POINTS, RANK_POINTS, TRACKS, Prefs
from ..prefs import load as load_prefs
from .location import best_tier, detect_countries, is_remote_text
from .models import Job
from .sectors import SECTORS, sector_of

I = re.I

# ---- title patterns ---------------------------------------------------------
LEVEL_INTERN = re.compile(
    r"\b(intern|interns|internship|praktikum|praktikant(in)?|stagiaire|(?<![-\w])stage(?![-\w])|stagiair|"
    r"est[áa]gio|pr[áa]cticas|becari[oa]|trainee(ship)?|tirocinio|werkstudent(in)?|working student|"
    r"thesis|abschlussarbeit|masterarbeit|meewerkstage|afstudeerstage|summer student|placement|co-?op|"
    r"stagista|stagisti|tirocinante|estagi[áa]ri[oa]|praktikant(er)?|praktikplats|praktik|stagiair(e)?s?|"
    r"tesi di laurea)\b", I)
LEVEL_GRAD = re.compile(
    r"\b(graduate|new grad|grad|entry[- ]level|j[uú]nior|jr\.?|early[- ]career|apprentice|"
    r"young professional|rotational|graduate program(me)?|starter|associate(?! (director|partner|principal|"
    r"manager|vp|professor))|neolaureat[oaie]|neo[- ]laureat[oaie]|absolvent(in|en)?|"
    r"berufseinsteiger\w*|einsteiger\w*|jeunes? dipl[oô]m[ée]e?s?|reci[ée]n titulad[oa]s?|rec[ée]m[- ]formad[oa]s?|"
    r"nyexaminerad\w*|alternance|alternant|apprenti|duales studium)\b", I)  # not "APM": in "Senior Engineer - APM UI" it is a product
SENIOR = re.compile(
    r"\b(senior|sr\.?|staff|principal|lead|leader|head|director|manager|vp|vice president|chief|"
    r"architect|expert|distinguished|fellow|ii|iii|iv|partner|president)\b", I)
ENROLLED_TITLE = re.compile(r"\b(werkstudent(in)?|working student|thesis|abschlussarbeit|masterarbeit|meewerkstage|"
                            r"afstudeerstage|pflichtpraktikum)\b", I)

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
    r"(ai|data|product|digital|technology|tech) strateg\w*|innovation|technical program|deployment strategist|"
    r"implementation|ai transformation)\b", I)
# "Engineer" alone is not software: "Engineering Specialist" in a chip plant, "Systems Engineering Intern".
SWE_TITLE = re.compile(
    r"\b(software|firmware|developer|programmer|computer (science|engineer\w*)|informati(ca|k|que|cs)|programmator[ei]|"
    r"sviluppator[ei]|softwareentwickl\w*|d[ée]veloppeur|desarrollador\w*|backend|back-end|front-?end|full[- ]?stack|python|java|devops|"
    r"(founding|platform|infrastructure|cloud|web|mobile|product|solutions?) engineer(ing)?)\b", I)

# "Research Engineer", "Applied Scientist": AI in an AI company, chemistry or composites in another.
# They count as AI only when the title names no engineering branch.
_RESEARCH_TITLE = re.compile(r"\bresearch (engineer|scientist)s?\b|\bapplied scien\w*", I)
_DATA_JOB = re.compile(r"\b(data (scien\w*|analy\w*|engineer\w*)|analytics|business intelligence|datenanaly\w*)\b", I)

# The other roles, matched besides the main one above: a title can belong to several.
EXTRA_TITLES = {
    "it_security": re.compile(
        r"\b(cyber\w*|(information|network|application|cloud|product|offensive|it)[- ]security|infosec|"
        r"security (engineer\w*|analyst|operations|consultant|intern\w*)|soc analyst|penetration test\w*|pentest\w*|"
        r"network (engineer\w*|admin\w*|operations|intern\w*)|systems? admin\w*|sysadmin|sistemist[ai]|"
        r"cloud (engineer\w*|operations|infrastructure|intern\w*)|devops|devsecops|site reliability|sre|"
        r"netzwerk\w*|r[ée]seaux|systemadmin\w*|(?-i:IT)[- ](support|specialist|consult\w*|operations|infrastructure|"
        r"systems?|intern\w*|trainee|graduate|engineer\w*))\b", I),
    "consulting": re.compile(
        r"\b(consult\w*|advisory|strategy|strategic|business analyst|transformation|management trainee|"
        r"\w*berater\w*|\w*beratung|conseil|consultor\w*|consultoria|consulenza|consulente|konsult\w*|"
        r"adviseur|advies)\b", I),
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

# ---- engineering: one pattern for each branch (prefs.BRANCHES), in the languages of the postings.
BRANCH_TITLES = {
    "mechanical": re.compile(
        r"\b(mechanical|mechanics|\w*maschinenbau\w*|m[ée]canique|meccanic[aoi]|mec[áa]nic[ao]s?|mecânic[ao]|"
        r"werktuigbouw\w*|maskin\w*|\w*konstrukt(eur|ion)\w*|cad|cae|fea|fem|cfd|stress (engineer|analysis)|thermal|"
        r"tooling|powertrain|drivetrain|chassis|vehicles?|automotive|fahrzeug\w*|nvh|turbomachinery|machine design|"
        r"berechnungsingenieur\w*|motorsport|bureau d['’]?[ée]tudes|calcul (de )?structures?|autoveicol[oi]|veicol[oi])\b", I),
    "aerospace": re.compile(
        r"\b(aerospa\w*|aeronaut\w*|a[ée]ronaut\w*|a[ée]rospatial\w*|aeroespacial|luft-? ?(und|&) raumfahrt\w*|"
        r"raumfahrt\w*|luftfahrt\w*|ruimtevaart\w*|aircraft|airframe|avioni\w*|aerodynami\w*|spacecraft|satellit\w*|"
        r"space (systems?|engineer\w*|missions?|segment|flight|operations|vehicles?)|propulsion|gnc|"
        r"guidance,? navigation|flight (dynamics|controls?|test\w*|physics|mechanics|software|systems?|operations)|"
        r"rockets?|launch (vehicles?|systems?)|orbital|uav|uas|drones?|flugzeug\w*|triebwerk\w*|helicopters?|aviation)\b", I),
    "biomedical": re.compile(
        r"\b(biomedi\w*|biom[ée]dic\w*|bio-?engineer\w*|bioingegner\w*|biomechani\w*|biomaterial\w*|bioprocess\w*|"
        r"bioinformati\w*|biotech\w*|medical (devices?|engineer\w*|physics|imaging|technology|software|robotics)|"
        r"medtech|medizintechnik\w*|clinical (engineer\w*|evaluation|affairs|research|development|trials?|specialist)|"
        r"regulatory affairs|affari regolatori|affaires r[ée]glementaires|post-?market|prosthe\w*|orthop\w*|"
        r"neuro-?(tech|engineer|modulation)\w*|implants?|tissue engineering|dispositiv[oi] medic[oi]|"
        r"dispositifs? m[ée]dica(l|ux)|imaging)\b", I),
    "electronics": re.compile(
        r"\b(electronics?|electrical|elettronic[aoi]|elettric[aoi]|elettrotecnic\w*|elektro\w*|elektrisch\w*|"
        r"[ée]lectroni\w*|[ée]lectri(que|cal)\w*|[ée]lectrotechni\w*|el[ée]ctric[ao]s?|electr[óo]nic[ao]s?|"
        r"eletr[ôo]nic[ao]|el[ée]tric[ao]|hardware|pcb|fpga|asic|vlsi|rtl|analog(ue)?|mixed[- ]signal|rf|radar|"
        r"semiconductors?|halbleiter\w*|microelectronics|photoni\w*|optical|optics|optik\w*|embedded|firmware|"
        r"signal processing|telecom\w*|telecomunicazioni|antennas?|(ic|chip|circuit|silicon) (design|verification|"
        r"engineer\w*|layout)|power electronics|leistungselektronik|sensors?)\b", I),
    "automation": re.compile(
        r"(?<!test )(?<!qa )(?<!marketing )(?<!sales )(?<!process )\bautomation\b|"
        r"\b(robotics?|robotik\w*|roboti[cq]\w*|mechatroni\w*|meccatronic\w*|m[ée]catroni\w*|automatisierung\w*|"
        r"automazione|automatisme|automatique|automatizaci[óo]n|automa[çc][ãa]o|controls? (systems?|engineer\w*)|"
        r"control and instrumentation|instrumentation|regelungstechnik\w*|steuerungstechnik\w*|plc|scada|sps|"
        r"motion control|autonomous (systems?|driving|vehicles?))\b", I),
    "chemical": re.compile(
        r"\b(chemical|chemi(cals|stry|st)|chemie\w*|chemisch\w*|chimic[aoi]|chimi(e|que|ste)|qu[íi]mic[ao]|"
        r"(?<!business )(?<!data & )process (engineer\w*|development|safety|technolog\w*|design|chemist\w*)|verfahrenstechnik\w*|"
        r"prozessingenieur\w*|proc[ée]d[ée]s|procestechnolog\w*|ingegner\w* di processo|"
        r"materials? (scien\w*|engineer\w*|testing|develop\w*|research|technolog\w*|characteri\w*)|werkstoff\w*|"
        r"scienza dei materiali|mat[ée]riaux|metallurg\w*|m[ée]tallurg\w*|polymer\w*|coatings?|batter(y|ies)|batterie\w*|"
        r"electrochemi\w*|formulation|cataly\w*|corrosion|composites?|cell development)\b", I),
    "civil": re.compile(
        r"\b(civil|structural (engineer\w*|design|analysis)|geotechni\w*|construction|bauingenieur\w*|bauwesen|"
        r"bauleit\w*|\w*tiefbau|hochbau|bauprojekt\w*|edil[ei]|strutturist\w*|cantier[ei]|btp|travaux|obras?|bridges?|"
        r"tunnel\w*|hydraulic (engineer\w*|modelling)|hydrolog\w*|hydrogeolog\w*|water (resources|engineer\w*|treatment)|"
        r"wastewater|environmental|ambiental[ei]?|environnement\w*|umwelt\w*|building (services|physics|engineer\w*)|"
        r"bim|quantity surveyor|surveying|highways?|railways?|transport(ation)? (engineer\w*|planning|planner)|"
        r"infrastrutture|architectural engineer\w*|mining engineer\w*|weg- en waterbouw|bouwkunde)\b", I),
    "energy": re.compile(
        r"\b(energy|energi[ae]\w*|energetic[aoi]|energ[ée]ti\w*|[ée]nerg(ie|[ée]tique)\w*|power (systems?|plants?|grid|"
        r"generation|engineer\w*|distribution)|renewables?|rinnovabili|erneuerbare\w*|solar|photovolta\w*|fotovoltaic\w*|"
        r"wind (power|farm|energy|turbine)\w*|nuclear\w*|nucl[ée]aire|hydrogen|wasserstoff\w*|hvac|heat pumps?|"
        r"(smart )?grids?|netzplanung|(gas|steam|wind) turbines?|oil (&|and) gas|drilling|petroleum|subsea|offshore|(nuclear )?fusion (energy|reactor|power|engineer\w*)|"
        r"versorgungstechnik|geb[äa]udetechnik|termotecnic\w*|impianti\w*|impiantist\w*)\b", I),
    "industrial": re.compile(
        r"\b(industrial (engineer\w*|management|operations|excellence)|industriali[sz]ation|manufacturing|"
        r"production (engineer\w*|technolog\w*|management|planning|intern\w*|systems?)|produktion\w*|fertigung\w*|"
        r"wirtschaftsingenieur\w*|ingegner\w* gestional[ei]|gestionale|g[ée]nie industriel|m[ée]thodes|"
        r"ingenier[íi]a industrial|(engenharia|gest[ãa]o) industrial|"
        r"quality (engineer\w*|management|assurance|control|systems?|intern\w*)|qualit[äa]t\w*|qualit[ée]|qualità|calidad|"
        r"lean|six sigma|continuous improvement|operational excellence|(?<!site )reliability|maintenance engineer\w*|"
        r"validation engineer\w*|ehs|hse|safety engineer\w*|tempi e metodi|supplier quality|productie\w*)\b", I),
}
# An engineering job of any kind, in the title.
ENGINEER_TITLE = re.compile(
    r"\b(engineers?|engineering|r ?& ?d|\w*ingegner\w*|\w*ingenieur\w*|ing[ée]nieur\w*|ingenier[oa]s?|ingenier[ií]a|"
    r"engenheir[oa]s?|engenharia|\w*ingenj[öo]r\w*|ingeni[øo]r\w*|progettist[ai]|ufficio tecnico|g[ée]nie)\b", I)
# "Engineer" in name only: jobs of software and service companies, no engineering degree in sight.
_NOT_ENGINEER = re.compile(
    r"\b(legal|gtm|go-to-market|growth|prompt|support|sales|pre-?sales|customer( success)?|marketing|revenue|content|"
    r"community|partner|deployment|onboarding|site reliability) engineer\w*|\bengineering manager\b", I)
# Office jobs that only mention a branch's word ("Finance Intern, AI & Automation").
_OFFICE = re.compile(r"\b(finance|accounting|hr|human resources|talent|recruit\w*|marketing|legal|vertrieb\w*|sales|payroll|tax)\b", I)
# Words that make a title with a branch in it a job for engineers even without "engineer" ("CAD Designer").
_TECH_ROLE = re.compile(
    r"\b(design(er)?|develop(er|ment)|research\w*|scientist|analyst|specialist|associate|consultant|project\w*|"
    r"\w*entwickl\w*|\w*konstrukt\w*|forschung\w*|maschinenbau|\w*technik|simulation|program(me)?|affairs|chemist)\b", I)
# Trades and shop-floor jobs, which share the words of a branch ("Meccanico", "Automation Technician").
_TRADE = re.compile(
    r"\b(mechanic|technicians?|\w*techniker\w*|technicien\w*|\w*mechaniker\w*|\w*mechatroniker\w*|elektroniker\w*|"
    r"\w*elektriker\w*|electricians?|elettricist[ai]|operators?|operat(ore|rice|ori)|opera(io|ia|teur)|operario|"
    r"monteur\w*|installer|installat(ore|eur)\w*|welders?|saldat\w*|assembl(er|y worker)|fitter|machinist|"
    r"\w*arbeiter\w*|\w*helfer\w*|fachkraft\w*|ausbildung\w*|auszubildende\w*|azubi\w*|drivers?|autist[ai]|"
    r"manutentor[ei]|magazzinier\w*|sales (representative|associate|specialist)|account (manager|executive)|"
    r"nurse|physiotherap\w*|fisioterapist\w*)\b", I)
# What a posting talks about when its title names no branch ("Graduate Engineer", "Engineering Intern").
_BRANCH_DESC = {
    "mechanical": r"mechanical|maschinenbau|meccanica|m[ée]canique|solidworks|catia|creo|ansys|abaqus|cad|gd&t",
    "aerospace": r"aerospace|aeronautic\w*|aircraft|spacecraft|satellites?|propulsion|aerodynamics?|luft- und raumfahrt",
    "biomedical": r"biomedical|bioengineering|medical devices?|medizintechnik|iso 13485|mdr|implants?|biomechanic\w*",
    "electronics": r"electrical|electronics?|elektrotechnik|elettronica|pcb|fpga|asic|semiconductor\w*|circuits?|oscilloscope|vhdl|verilog",
    "automation": r"mechatronics?|robotics?|automation engineering|plc|scada|control systems?|regelungstechnik|actuators?",
    "chemical": r"chemical|chemistry|materials science|verfahrenstechnik|process engineering|polymers?|electrochemi\w*|metallurgy",
    "civil": r"civil engineering|structural engineering|construction|geotechnical|bauingenieurwesen|infrastructure projects?|bim|revit",
    "energy": r"energy engineering|renewable\w*|power (plants?|systems?|grid)|hydrogen|nuclear|wind (farm|turbine)s?|hvac",
    "industrial": r"industrial engineering|manufacturing|production (line|process)\w*|lean|six sigma|quality management|wirtschaftsingenieur\w*|continuous improvement",
}
_BRANCH_DESC_RX = {k: re.compile(rf"\b({v})\b", I) for k, v in _BRANCH_DESC.items()}
_SOFTWARE_DESC = re.compile(
    r"\b(software engineer\w*|codebase|backend|back-end|front-?end|full[- ]?stack|microservices?|kubernetes|docker|react|"
    r"typescript|javascript|golang|rest apis?|graphql|ci/cd|distributed systems|web applications?|computer science|"
    r"saas|cloud|python|java|pull requests?|code reviews?)\b", I)

# ---- description patterns ---------------------------------------------------
ENROLLED_DESC = re.compile(
    r"(currently enrolled|must be (currently )?enrolled|enrolled (as an? |in an? )?(student|university|degree)|"
    r"student status|valid student|matriculat\w*|immatrikuliert|eingeschrieben|convention de stage|"
    r"internship agreement|mandatory internship|compulsory internship|pflichtpraktikum|(?<!extra)(?<!extra-)curricular internship|"
    r"tirocinio curriculare|must be a student|still be a student|remain enrolled|returning to (school|university)|"
    r"pursuing (a|your) (bachelor|master|degree)['’]?s?|in (your|the) (final|last) year|currently (enrolled|studying)|"
    r"regularly enrolled|enrolled at (a |an )?(university|college|school)|enrol+ment (at|in) (a |an )?(university|college)|"
    r"enrol+ment certificate|(semester|quarter|term) remaining|remaining in (your )?(university|studies|school)|"
    r"active pursuit of|in the process of (receiving|obtaining|completing)|currently pursuing (a|an|your)\b|"
    r"stage de fin d['’][ée]tudes|meewerkstage|afstudeerstage|"
    r"\b(bachelor|master)['’]?s?( or (bachelor|master)['’]?s?)? students?\b|looking for an? students? who|"
    r"studying (for|towards) (a |an |your )?(bachelor|master|ph\.?d|degree))", I)
PHD_DESC = re.compile(r"\b(ph\.?d\.?|doctoral)\b[^.\n]{0,60}\b(required|candidate|student|must|only)\b|"
                      r"pursuing an? (ph\.?d|doctorate)", I)
YEARS_DESC = re.compile(
    r"(\d{1,2})\s*\+?\s*(?:(?:-|–|to)\s*\d{1,2}\s*)?\+?\s*years?[^.\n]{0,70}?experience", I)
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
    r"must (already )?have (the |full )?(right|authori[sz]ation|eligibility) to work|without (the need for )?(visa )?sponsorship|"
    r"must be (legally )?authori[sz]ed to work|(full|existing|current) right to work|(can ?not|unable to|not able to) sponsor|"
    r"security clearance|\bu\.?s\.? (citizenship|citizens?|persons?)\b)", I)
# Technologies a title can name ("Java Software Engineer"): one the user does not list is a poor fit.
TITLE_TECH = ["java", "kotlin", "android", "ios", "swift", "c++", "c#", ".net", "golang", "rust", "scala", "php",
              "ruby", "sap", "salesforce", "embedded", "react", "typescript", "javascript", "python", "sql"]
_TITLE_TECH_RX = {t: re.compile(r"(?<![\w.+#])" + re.escape(t) + r"(?![\w+#])", I) for t in TITLE_TECH}
# The employer helps with the visa: the country then counts almost as one where none is needed.
VISA_OFFERED = re.compile(
    r"(visa|work permit)s? sponsorship (is |will be )?(available|provided|offered|possible)|"
    r"\b(we|will|can|able to) (\w+ ){0,2}(sponsor|support)\w* (\w+ ){0,2}(visas?|work permits?)\b|"
    r"visa (support|assistance)|(support|help|assist)\w* (\w+ ){0,3}(with|for|in) (\w+ ){0,3}visa|"
    r"visa application|relocation (and|&) visa", I)
# "New grads and current students should NOT apply": the posting wants people already at work.
NO_GRADS = re.compile(
    r"(new grads?|recent graduates|(current )?students)( and (current )?(students|new grads?))? (should|must|need) not apply|"
    r"not (open|suitable|eligible) (to|for) (new grads?|students|recent graduates)", I)
SENIOR_DESC = re.compile(r"\b(senior|staff)[ /-]+(level|or staff|staff level|principal)\b|"
                         r"seeking (a |an )?(senior|staff|principal)\b", I)
# "graduate between Fall 2026 and Summer 2027", "planning on graduating in 2028": when the degree has to end.
GRAD_WINDOW = re.compile(
    r"\b(graduat(?:e|es|ing|ion)(?:\s+date)?|expected graduation|expected to graduate)(?!\s+(program|scheme|role|"
    r"position|trainee|level|students?|degree))\b[^.\n;]{0,50}", I)
SEASON_YEAR = re.compile(r"(?:\b(spring|summer|fall|autumn|winter)\s+)?\b(20\d\d)\b", I)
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


_SENIOR_ASSOCIATE = re.compile(r"\b(senior|sr\.?)\s+([\w/&-]+\s+){0,2}associate\b", I)


def level_of(title: str, level_hint: str = "") -> str:
    hint = level_hint.lower()
    if LEVEL_INTERN.search(title) or hint in ("internship", "intern"):
        return "internship"
    if _SENIOR_ASSOCIATE.search(title):
        return "unknown"
    if LEVEL_GRAD.search(title) or hint in ("entry_level", "entry level", "graduate"):
        return "graduate"
    return "unknown"


def _is_ai(title: str) -> bool:
    if not AI_TITLE.search(title):
        return False
    only_research = not AI_TITLE.search(_RESEARCH_TITLE.sub(" ", title))
    return not (only_research and branches_of(title))


def branches_of(title: str, junior: bool | None = None) -> list[str]:
    """Engineering branches a title names. The word of a branch is not enough: "Energy Trader" is not an
    engineer, so the title also has to say engineer, or a technical job, or be an internship/first job."""
    if _TRADE.search(title) or (_OFFICE.search(title) and not ENGINEER_TITLE.search(title)):
        return []
    if junior is None:
        junior = level_of(title) != "unknown"
    if not (junior or ENGINEER_TITLE.search(title) or _TECH_ROLE.search(title)):
        return []
    return [k for k, rx in BRANCH_TITLES.items() if rx.search(title)]


def branches_in_text(description: str) -> list[str]:
    """Branches a posting is about, for a title that names none: the ones whose words come up most
    (two different words, or one repeated). A list of accepted degrees names several: all count."""
    hits = {}
    for k, rx in _BRANCH_DESC_RX.items():
        found = [m.group(1).lower() for m in rx.finditer(description)]
        if len(found) >= 2:
            hits[k] = len(found)
    top = max(hits.values(), default=0)
    return [k for k, n in hits.items() if n * 3 >= top]


def _is_software(description: str) -> bool:
    return len({m.group(1).lower() for m in _SOFTWARE_DESC.finditer(description)}) >= 3


def track_of(title: str, description: str = "") -> str:
    """The main role of a title (the one shown when it is not one of the user's)."""
    return (tracks_of(title, description) or ["other"])[0]


def tracks_of(title: str, description: str = "") -> list[str]:
    """Every role the title could belong to, the main one first. An engineering title that names no
    branch is looked up in the description; one that turns out to be about software is software."""
    ai, product = _is_ai(title), bool(PRODUCT_TITLE.search(title))
    found = []
    if ai:
        found.append("ai_product" if product else "ai_eng")
    elif product:
        ai_mentions = len(re.findall(r"\b(ai|llms?|machine learning|genai|generative)\b", description, I))
        found.append("ai_product" if ai_mentions >= 4 else "product")
    if _DATA_JOB.search(title) or (not found and DATA_TITLE.search(title)):
        found.append("data")
    software = bool(SWE_TITLE.search(title))
    if software and not found:
        found.append("swe")
    found += [k for k, rx in EXTRA_TITLES.items() if rx.search(title)]
    branches = branches_of(title)
    if branches:
        found += [*branches, "engineering"]
    elif not found and ENGINEER_TITLE.search(_NOT_ENGINEER.sub(" ", title)) and not _TRADE.search(title):
        in_text = branches_in_text(description)
        if not in_text and _is_software(description):
            found.append("swe")
        elif in_text or not description.strip() or level_of(title) != "unknown":
            # with no branch in sight only a first job is for any engineer ("Graduate Engineer"),
            # not every "Value Engineer" or "Payments Engineer"
            found += [*in_text, "engineering"]
    return list(dict.fromkeys(found))


def best_track(title: str, description: str = "", prefs: Prefs | None = None) -> tuple[str, int | None]:
    """The candidate track the user ranks highest, with its rank (None: not one the user wants)."""
    p = prefs or load_prefs()
    candidates = tracks_of(title, description)
    return p.best_role(candidates + custom_matches(title, p)) or ((candidates or ["other"])[0], None)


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
SKILL_VOCAB = list(dict.fromkeys([
    # software, data, AI
    "python", "llm", "large language model", "pytorch", "scikit-learn", "sklearn", "sql", "rag", "retrieval",
    "langchain", "llamaindex", "claude", "openai", "agents", "evaluation", "prompt", "embeddings", "fine-tun",
    "transformers", "hugging face", "xgboost", "statistics", "pandas",
    "machine learning", "deep learning", "nlp", "computer vision", "tensorflow", "keras", "jax", "spark",
    "pyspark", "airflow", "dbt", "snowflake", "databricks", "bigquery", "aws", "azure", "gcp", "docker",
    "kubernetes", "mlops", "git", "linux", "fastapi", "flask", "django", "typescript", "javascript",
    "react", "node", "java", "scala", "c++", "rust", "matlab", "simulink", "excel", "power bi",
    "tableau", "looker", "a/b test", "experimentation", "forecasting", "time series", "optimization",
    "reinforcement learning", "recommender", "vector database", "agentic", "mcp", "gemini", "anthropic",
    "mistral", "llama", "vllm", "ollama", "numpy", "scipy", "matplotlib", "streamlit", "postgres", "mongodb",
    "embedded", "cybersecurity", "networking", "active directory", "penetration testing", "iso 27001",
    # mechanical, vehicles, aerospace
    "cad", "solidworks", "catia", "creo", "siemens nx", "autocad", "inventor", "ansys", "abaqus", "nastran", "hypermesh",
    "star-ccm", "openfoam", "cfd", "fea", "fem", "gd&t", "3d printing", "additive manufacturing", "cnc", "thermodynamics",
    "fluid dynamics", "heat transfer", "vibration", "fatigue", "powertrain", "aerodynamics", "propulsion", "systems engineering",
    "stk", "gnc", "orbital mechanics", "do-178", "cs-25",
    # biomedical
    "medical device", "iso 13485", "iso 14971", "mdr", "fda", "gmp", "clinical trials", "biomechanics", "signal processing",
    "medical imaging", "biomaterials", "cell culture", "regulatory affairs",
    # electronics, automation
    "pcb", "altium", "eagle", "ltspice", "spice", "vhdl", "verilog", "fpga", "labview", "oscilloscope", "arduino",
    "microcontroller", "stm32", "rf", "power electronics", "can bus", "autosar", "plc", "scada", "tia portal", "codesys", "ros",
    "ros2", "control systems", "robotics", "sensors",
    # chemical, materials, energy, civil
    "aspen", "hysys", "p&id", "hazop", "process simulation", "chemistry", "hplc", "xrd", "polymers", "batteries",
    "corrosion", "photovoltaic", "wind", "hydrogen", "hvac", "energyplus", "pvsyst", "revit", "bim", "etabs", "sap2000",
    "civil 3d", "primavera", "gis", "eurocode", "life cycle assessment",
    # production, quality, business
    "lean", "six sigma", "kaizen", "5s", "fmea", "iso 9001", "minitab", "root cause analysis", "spc", "sap",
    "supply chain", "project management", "agile", "scrum", "jira", "financial modeling", "valuation",
    "powerpoint", "market research", "product management", "user research", "figma", "ux",
]))

# Whole words, so that "cad" is not in "academic" and "lean" not in "clean"; longer terms may go on
# ("fine-tun" -> "fine-tuning", "sensor" -> "sensors").
_WORD_CHARS = r"[\w+#]"


def _skill_rx(term: str) -> re.Pattern:
    end = rf"(?!{_WORD_CHARS})" if len(term) <= 2 else rf"s?(?!{_WORD_CHARS})" if len(term) <= 7 else ""
    return re.compile(rf"(?<!{_WORD_CHARS}){re.escape(term)}{end}")


_SKILL_RX = {t: _skill_rx(t) for t in SKILL_VOCAB}

_GRAD_DESC = re.compile(r"\b(recent graduates?|new grads?|0\s*[-–]\s*[12] years|no (prior )?experience required|"
                        r"graduate program|as an? junior|junior[- ]level|entry[- ]level)", I)
_EUROPE = re.compile(r"\b(europe|emea|eu)\b", I)
_YEAR = re.compile(r"\b(20\d\d)\b")
_SUMMER = re.compile(r"\bsummer\s+(internship\s+)?(20\d\d)\b", I)
_ENROLLED_TITLE_EXTRA = re.compile(r"pflichtpraktikum|mandatory internship|(?<!extra)(?<!extra-)curricular", I)
_PHD_TITLE = re.compile(r"\bph\.?d\b|\bresearch scientist\b", I)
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
    no_visa: bool              # no sponsorship, or only for people already allowed to work there
    visa_offered: bool         # the employer sponsors or helps with the visa
    no_grads: bool             # new grads and students should not apply
    senior_desc: bool          # "Senior/Staff level" in the description
    title_tech: list[str]      # TITLE_TECH terms in the title
    grad_from: int             # earliest graduation the posting accepts, year*10 + 1 (spring/summer) or 2 (fall/winter); 0 = not said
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


def graduation_from(desc: str) -> int:
    """Earliest graduation a posting accepts: "graduate in Fall 2027 or Spring 2028" -> 20272 (0: not said)."""
    found = []
    for m in GRAD_WINDOW.finditer(desc):
        for s in SEASON_YEAR.finditer(m.group(0)):
            season = (s.group(1) or "").lower()
            found.append(int(s.group(2)) * 10 + (2 if season in ("fall", "autumn", "winter") else 1))
    return min(found) if found else 0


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
        visa_offered=bool(VISA_OFFERED.search(desc)) and not NO_VISA.search(desc),
        no_grads=bool(NO_GRADS.search(desc)),
        senior_desc=bool(SENIOR_DESC.search(desc)),
        grad_from=graduation_from(desc),
        title_tech=[t for t, rx in _TITLE_TECH_RX.items() if rx.search(title)],
        unpaid=bool(UNPAID.search(desc)),
        years=sorted({int(y) for y in _YEAR.findall(text)}),
        summer_years=sorted({int(m.group(2)) for m in _SUMMER.finditer(text)}),
        durations=sorted({int(m.group(1)) for m in DURATION.finditer(desc) if 2 <= int(m.group(1)) <= 24}),
        desc_empty=not desc.strip(),
        skills=[t for t in dict.fromkeys([*SKILL_VOCAB, *extra_skills]) 
                if t in low and (_SKILL_RX.get(t) or _skill_rx(t)).search(low)],  # `in` first: it is much faster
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


# Ceilings: what makes an offer unlikely to be had. However well the rest fits, the score stays under
# the lowest ceiling that applies (bands: 85+ apply now, 70-84 good, 50-69 worth a look, under 50 weak).
CAP_VISA = 40          # a chosen country that needs a visa, no sponsor mentioned
CAP_VISA_OFFERED = 70  # needs a visa, the employer sponsors it: still a hurdle
CAP_NO_VISA = 10       # needs a visa and the posting rules it out (no sponsorship, citizens only)
CAP_ENROLLED = 35      # only for enrolled students, and the user will have graduated
CAP_GRAD_LATER = 10    # the degree must end after the user's
CAP_PHD = 5
CAP_NO_GRADS = 5       # "new grads should not apply"
CAP_SENIOR = 15        # "Senior/Staff level" in the description
CAP_YEARS = {2: 40, 3: 15, 4: 15}   # years asked beyond the user's; 5 or more: 5
CAP_UNKNOWN_PLACE = 50  # no country recognised
CAP_NO_DESC = 60        # judged on the title alone
CAP_LEVEL_UNKNOWN = 40  # neither junior nor intern in the title or text: usually wants experience
CAP_EACH_MORE = 10      # every further ceiling lowers the lowest one by this much


def score_facts(f: Facts, today: date | None = None, prefs: Prefs | None = None) -> Assessment:
    """One user's score for a posting, from its facts: points for what fits, ceilings for what makes it
    unlikely (a visa, a requirement the user does not meet)."""
    p = prefs or load_prefs()
    tier = best_tier(f.countries, ["europe"] if f.europe else None, p)
    candidates = f.tracks + custom_matches(f.title, p)
    track, rank = p.best_role(candidates) or (f.track, None)  # None: not one the user wants
    level = f.level
    experienced = "experienced" in p.levels
    a = Assessment(0, False, level, track, tier, list(f.countries), sector=f.sector)
    score = 0
    caps: list[tuple[int, str]] = []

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

    # ---- what fits: level, role, place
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
    elif not experienced and f.years_exp is None:  # years asked, when said, are judged below
        caps.append((CAP_LEVEL_UNKNOWN, "non dice che è per junior o neolaureati"))

    points = RANK_POINTS[min(rank, len(RANK_POINTS) - 1)] if p.roles else NO_ROLE_POINTS
    score += points
    a.reasons.append(f"+{points} ruolo {track if track in TRACKS else p.role_label(track)}")

    if p.places:
        if place is not None:
            score += 15; a.reasons.append(f"+15 zona {place}"); a.flags.append(place)
        else:
            score += 8; a.reasons.append("+8 da remoto")
    else:
        where = f" ({', '.join(f.countries)})" if f.countries else ""
        if tier in ("A", "IT"):
            score += 15; a.reasons.append(f"+15 niente visto{where}")
            if tier == "IT":
                a.flags.append({"IT": "Italia"}.get(p.countries.home, p.countries.home or "nel tuo paese"))
        elif tier == "B":
            if f.no_visa:
                a.flags.append("nessuna sponsorship visto")
                caps.append((CAP_NO_VISA, f"serve il visto e l'annuncio non lo offre{where}"))
            elif f.visa_offered:
                score += 8; a.flags.append("visto offerto"); a.reasons.append(f"+8 visto offerto dall'azienda{where}")
                caps.append((CAP_VISA_OFFERED, f"serve il visto, anche se l'azienda lo offre{where}"))
            else:
                a.flags.append("serve il visto")
                caps.append((CAP_VISA, f"serve il visto{where}"))
        elif not f.remote:  # "?": the location names no country we know
            score += 5; a.reasons.append("+5 paese non indicato")
            caps.append((CAP_UNKNOWN_PLACE, "paese non chiaro"))
        else:
            score += 5; a.reasons.append("+5 da remoto, paese non indicato")
        favorite = [c for c in f.countries if c in p.countries.favorites]
        if favorite:
            score += 5; a.reasons.append(f"+5 paese preferito ({', '.join(favorite)})")

    if f.remote:
        a.flags.append("remoto")

    missing = [t for t in f.title_tech if t not in p.skills]
    if missing:
        score -= 15; a.reasons.append(f"-15 tecnologia nel titolo che non hai ({', '.join(missing)})")
    found = set(f.skills)
    hits = [t for t in p.skills if t in found]
    if hits:
        bonus = min(6, 2 * len(hits))
        score += bonus
        a.reasons.append(f"+{bonus} competenze tue nel testo ({', '.join(hits[:6])})")

    if a.sector in p.sectors.love:
        score += 6; a.reasons.append(f"+6 settore che ami ({_sector_name(a.sector)})")
    elif a.sector in p.sectors.like:
        score += 3; a.reasons.append(f"+3 settore che ti piace ({_sector_name(a.sector)})")
    elif f.ai_lab and {"ai_eng", "ai_product"} & set(p.roles[:2]):
        score += 3; a.reasons.append("+3 AI lab")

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

    # ---- requirements: they weigh only when they clash with the user's own situation
    student_only = f.enrolled_only or f.enrolled_title
    if student_only and not p.enrolled:  # for a student it is no news
        a.flags.append("richiede iscrizione all'università")
        caps.append((CAP_ENROLLED, "solo per chi è ancora iscritto all'università"))
    if f.enrolled_title and not p.enrolled:
        a.flags.append("working student/tesi: part-time o tesi, non 6 mesi pieni")
    if f.grad_from and not p.enrolled and not experienced and f.grad_from > p.start_year * 10 + 1:
        year, season = divmod(f.grad_from, 10)
        when = f"{'autunno ' if season == 2 else ''}{year}"
        a.flags.append(f"laurea dal {when}")
        caps.append((CAP_GRAD_LATER, f"chiede di laurearsi dal {when} in poi"))
    if f.phd:
        a.flags.append("PhD")
        caps.append((CAP_PHD, "richiede un dottorato"))
    if f.no_grads and not experienced:
        a.flags.append("non per neolaureati")
        caps.append((CAP_NO_GRADS, "esclude neolaureati e studenti"))
    if f.senior_desc and not experienced:
        a.flags.append("livello senior")
        caps.append((CAP_SENIOR, "cerca un profilo senior"))
    if f.years_exp is not None:
        need = f.years_exp
        gap = need - max(0, p.experience_years)  # years asked beyond the ones the user has
        if gap >= 2:
            a.flags.append(f"{need}+ anni esperienza")
            caps.append((CAP_YEARS.get(gap, 5), f"chiede {need}+ anni di esperienza"))
        elif gap == 1:
            score -= 5; a.reasons.append(f"-5 chiede {need} anni")
    langs = {_LANG_IT_BY_ISO[iso] for iso in f.langs_required if iso not in spoken}
    if written_in and written_in not in ("en", HOME_LANG.get(p.countries.home, "")):
        a.flags.append(f"annuncio in {_LANG_NAMES[written_in]} (lo parli)")
    if langs:
        score -= 10; a.flags.append("lingua: " + ", ".join(sorted(langs))); a.reasons.append("-10 lingua che non parli")
    own = sorted(iso for iso in f.own_langs if iso in spoken - {"en"})
    if own:
        score += 3; a.flags.append(f"lingua tua richiesta ({'/'.join(x.upper() for x in own)})")
        a.reasons.append("+3 lingua che parli")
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
            if age > 365:
                score -= 10; a.flags.append(f"pubblicata {age} giorni fa"); a.reasons.append("-10 annuncio di oltre un anno fa")
            elif age > 120:
                score -= 5; a.flags.append(f"pubblicata {age} giorni fa"); a.reasons.append("-5 annuncio vecchio")
        except ValueError:
            pass
    if f.desc_empty:
        a.flags.append("descrizione assente: controlla lingua/requisiti sul link")
        caps.append((CAP_NO_DESC, "niente descrizione, valutata solo dal titolo"))

    score = max(0, min(100, score))
    if caps:
        caps.sort()
        limit = max(2, caps[0][0] - CAP_EACH_MORE * (len(caps) - 1))
        if score > limit:
            a.reasons.append(f"max {limit}: " + "; ".join(why for _, why in caps))
            score = limit
    a.score = score
    a.keep = a.score >= MIN_KEEP
    return a


def assess(job: Job, today: date | None = None, prefs: Prefs | None = None) -> Assessment:
    p = prefs or load_prefs()
    return score_facts(extract_facts(job, p.skills), today, p)


def _sector_name(key: str) -> str:
    return SECTOR_SHORT.get(key) or SECTORS.get(key, key).lower()
