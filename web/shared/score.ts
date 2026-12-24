// One user's score for a posting, computed in the browser from the facts that the nightly export
// writes (index.json). Port of score_facts() in src/jobhunt/jobs/score.py: same rules, same points,
// same reasons and flags, word for word. Both are checked against tests/fixtures/score_cases.json,
// so a rule changed on one side only makes a test fail.
// Field names stay snake_case, as in index.json and settings.json.

import { TRACK_GROUPS } from './types.ts'

export type Level = 'internship' | 'graduate' | 'unknown'
export type Tier = 'A' | 'B' | 'C' | 'IT' | '?'

/** What a posting says, independent of who reads it (Facts in score.py). */
export interface Facts {
  title: string
  locations: string[]
  near: string[]
  level: Level
  senior: boolean
  track: string
  tracks: string[]
  countries: string[]
  europe: boolean
  remote: boolean
  sector: string
  ai_lab: boolean
  grad_signal: boolean
  enrolled_title: boolean
  enrolled_only: boolean
  phd: boolean
  years_exp: number | null
  langs_required: string[]
  langs_strict: string[]
  posting_lang: string
  own_langs: string[]
  no_visa: boolean
  visa_offered: boolean
  no_grads: boolean
  senior_desc: boolean
  title_tech: string[]
  grad_from: number
  unpaid: boolean
  years: number[]
  summer_years: number[]
  durations: number[]
  desc_empty: boolean
  skills: string[]
  posted_at: string
  contracts: string[]
  hours: string[]
  nights: boolean
  shifts: boolean
}

export interface CustomRole {
  id: string
  label: string
  words: string[]
  exclude: string[]
}

export interface Place {
  name: string
  words: string[]
  radius_km: number
  country: string
}

/** The preferences the score needs (the matching fields of settings.json, already checked). */
export interface ScorePrefs {
  roles: string[]
  custom_roles: CustomRole[]
  levels: string[]
  experience_years: number
  contracts: string[]
  hours: string[]
  nights_ok: boolean
  places: Place[]
  remote_ok: boolean
  countries: { first: string[]; favorites: string[]; home: string }
  languages: string[]
  sectors: { love: string[]; like: string[] }
  skills: string[]
  start_year: number
  duration_months: number
  enrolled: boolean
}

export interface Assessment {
  score: number
  keep: boolean
  level: Level
  track: string
  tier: Tier
  countries: string[]
  reasons: string[]
  flags: string[]
  rejected: string
  sector: string
}

export const MIN_KEEP = 30
export const RANK_POINTS = [40, 30, 22, 18, 12, 10, 8, 6, 5]
const NO_ROLE_POINTS = 20 // the user has not chosen any role yet: every role counts the same

const TIER_ORDER: Record<Tier, number> = { A: 0, IT: 1, B: 2, C: 3, '?': 4 }

// Countries where an EU citizen works without a visa: EU, EEA, Switzerland (FREE_MOVEMENT in prefs.py).
export const FREE_MOVEMENT = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'LV', 'LT', 'LU', 'MT', 'NL',
  'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'CH', 'NO', 'IS', 'LI', 'IT',
])

/** Can someone from `home` work in `iso` without a visa? */
export function visaFree(iso: string, home: string): boolean {
  return iso === home || (FREE_MOVEMENT.has(home) && FREE_MOVEMENT.has(iso))
}

// Ceilings: what makes an offer unlikely to be had (the CAP_* constants in score.py).
const CAP_VISA = 40
const CAP_VISA_OFFERED = 70
const CAP_NO_VISA = 10
const CAP_ENROLLED = 35
const CAP_GRAD_LATER = 10
const CAP_PHD = 5
const CAP_NO_GRADS = 5
const CAP_SENIOR = 15
const CAP_YEARS: Record<number, number> = { 2: 40, 3: 15, 4: 15 }
const CAP_UNKNOWN_PLACE = 50
const CAP_NO_DESC = 60
const CAP_LEVEL_UNKNOWN = 40
const CAP_EACH_MORE = 10

/** Score bands, with what each one tells the user. */
export const BANDS = [
  { min: 85, key: 'top', label: 'Candidati subito' },
  { min: 70, key: 'good', label: 'Buona' },
  { min: 50, key: 'maybe', label: 'Da valutare' },
  { min: 0, key: 'weak', label: 'Debole' },
] as const
export type Band = (typeof BANDS)[number]

export function bandOf(score: number): Band {
  return BANDS.find((b) => score >= b.min) ?? BANDS[BANDS.length - 1]
}

// Italian names of the languages a posting may require (ISO 639-1).
const LANG_IT: Record<string, string> = {
  de: 'tedesco', fr: 'francese', nl: 'olandese', sv: 'svedese', da: 'danese', no: 'norvegese',
  fi: 'finlandese', pl: 'polacco', cs: 'ceco', ja: 'giapponese', zh: 'cinese', ko: 'coreano',
  he: 'ebraico', ar: 'arabo', el: 'greco', hu: 'ungherese', ro: 'rumeno', es: 'spagnolo',
  pt: 'portoghese', it: 'italiano', th: 'thailandese', vi: 'vietnamita', ru: 'russo',
}
// Languages a description can be written in (posting_language in score.py).
const POSTING_LANG_IT: Record<string, string> = {
  de: 'tedesco', fr: 'francese', nl: 'olandese', sv: 'svedese', es: 'spagnolo', pt: 'portoghese',
  it: 'italiano', en: 'inglese', ja: 'giapponese', zh: 'cinese', ko: 'coreano', th: 'thailandese',
  ru: 'russo', ar: 'arabo', he: 'ebraico', el: 'greco', vi: 'vietnamita',
}
// The language people speak at home in a country: postings in it need no flag (HOME_LANG).
const HOME_LANG: Record<string, string> = {
  IT: 'it', DE: 'de', AT: 'de', FR: 'fr', ES: 'es', PT: 'pt', NL: 'nl', SE: 'sv', GB: 'en', IE: 'en', US: 'en',
}
const BRANCHES: string[] = TRACK_GROUPS[0].tracks.filter((t) => t !== 'engineering')
const TRACK_KEYS = new Set<string>(TRACK_GROUPS.flatMap((g) => g.tracks))
const CONTRACT_IT: Record<string, string> = {
  permanent: 'tempo indeterminato', fixed_term: 'tempo determinato', freelance: 'libera professione',
  apprenticeship: 'apprendistato',
}
const HOURS_IT: Record<string, string> = { full_time: 'tempo pieno', part_time: 'part-time' }

/** Lower case, no accents, single spaces (norm_text in score.py). */
export function normText(text: string): string {
  return text.normalize('NFKD').replace(/[^\x00-\x7f]/g, '').toLowerCase().replace(/\s+/g, ' ')
}

/** Is `word` (or a phrase) in the normalised text, as whole words? */
export function hasWord(text: string, word: string): boolean {
  const w = normText(word).trim()
  if (!w) return false
  return new RegExp('(?<![a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z0-9])').test(text)
}

/** Ids of the user's own roles whose words are in the title (and none of their exclusions). */
export function customMatches(title: string, p: ScorePrefs): string[] {
  const t = normText(title)
  return p.custom_roles
    .filter((r) => r.words.some((w) => hasWord(t, w)) && !r.exclude.some((w) => hasWord(t, w)))
    .map((r) => r.id)
}

/** The user's place the posting is in (named in its location, or found by a search around it). */
function placeOf(f: Facts, p: ScorePrefs): string | null {
  const where = normText(f.locations.join(' | '))
  for (const pl of p.places) {
    if ([pl.name, ...pl.words].some((w) => hasWord(where, w))) return pl.name
  }
  for (const pl of p.places) {
    if (f.near.includes(pl.name) && (!f.countries.length || f.countries.includes(pl.country))) return pl.name
  }
  return null
}

// Sector names in the reasons: short ones for the passions, otherwise the label in lower case
// (SECTOR_SHORT and SECTORS in Python).
const SECTOR_SHORT: Record<string, string> = {
  sports: 'sport', music: 'musica', film: 'cinema e video', gaming: 'videogiochi',
}
const SECTOR_LABELS: Record<string, string> = {
  sports: 'Sport e calcio', music: 'Musica e audio', film: 'Cinema e video', gaming: 'Videogiochi',
  ai: 'AI e machine learning', tech: 'Software e tech', finance: 'Finanza e fintech',
  consulting: 'Consulenza', mobility: 'Auto e mobilità', aerospace: 'Aerospazio e difesa',
  energy: 'Energia e clima', health: 'Salute e pharma', consumer: 'Consumo, retail e food',
  industry: 'Industria e manifattura', public: 'Pubblico e no profit', other: 'Altro',
}

function sectorName(key: string): string {
  return SECTOR_SHORT[key] || (SECTOR_LABELS[key] ?? key).toLowerCase()
}

/** A = chosen, no visa needed; IT = the user's own country; B = chosen, needs a visa; C = not chosen. */
export function tierOf(iso: string, p: ScorePrefs): Tier {
  const c = p.countries
  if (!iso) return '?'
  if (iso === c.home) return 'IT'
  if (!c.first.includes(iso)) return 'C'
  return visaFree(iso, c.home) ? 'A' : 'B'
}

/** Best tier among the countries; "Europe/EMEA" with no country counts as A. */
export function bestTier(countries: string[], europe: boolean, p: ScorePrefs): Tier {
  let tiers = countries.map((c) => tierOf(c, p))
  if (!tiers.length && europe) tiers = ['A']
  if (!tiers.length) return '?'
  return tiers.reduce((best, t) => (TIER_ORDER[t] < TIER_ORDER[best] ? t : best))
}

/** Days since an ISO date (YYYY-MM-DD or YYYYMMDD), or null if it is not a real date. */
export function daysSince(posted: string, today: string): number | null {
  const a = parseDay(posted.slice(0, 10))
  const b = parseDay(today)
  return a === null || b === null ? null : Math.round((b - a) / 86_400_000)
}

function parseDay(s: string): number | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(s)
  if (!m || (s.length === 10) !== s.includes('-')) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const t = Date.UTC(y, mo - 1, d)
  const back = new Date(t)
  if (y < 1 || back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null
  return t
}

/** Today in the browser's time zone, as YYYY-MM-DD. */
export function localToday(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** The candidate role the user ranks highest, with its rank (Prefs.best_role in prefs.py). An engineering
 * title that names no branch ("Graduate Engineer") is a candidate for whoever chose any branch, one
 * step below it. */
export function bestRole(candidates: string[], roles: string[]): [string, number] | null {
  if (!roles.length) {
    const t = candidates.find((x) => TRACK_KEYS.has(x))
    return t === undefined ? null : [t, 0]
  }
  let best: [string, number] | null = null
  for (const t of candidates) {
    const r = roles.indexOf(t)
    if (r >= 0 && (best === null || r < best[1])) best = [t, r]
  }
  if (!best && candidates.includes('engineering') && !candidates.some((t) => BRANCHES.includes(t))) {
    const first = roles.findIndex((r) => BRANCHES.includes(r))
    if (first >= 0) return ['engineering', first + 1]
  }
  return best
}

/** One user's score for a posting, from its facts. `today` is YYYY-MM-DD (default: local today). */
export function scoreFacts(f: Facts, p: ScorePrefs, today: string = localToday()): Assessment {
  const tier = bestTier(f.countries, f.europe, p)

  // None of the candidate roles wanted -> rank null.
  const best = bestRole([...f.tracks, ...customMatches(f.title, p)], p.roles)
  const [track, rank] = best ?? [f.track, null]

  let level = f.level
  const a: Assessment = {
    score: 0, keep: false, level, track, tier, countries: [...f.countries],
    reasons: [], flags: [], rejected: '', sector: f.sector,
  }
  let score = 0
  const add = (points: number, reason: string) => {
    score += points
    a.reasons.push(reason)
  }

  const experienced = p.levels.includes('experienced')
  if (f.senior && level === 'unknown' && !experienced) return { ...a, rejected: 'ruolo senior' }
  if (rank === null || (rank >= 2 && level === 'unknown' && !experienced)) return { ...a, rejected: 'fuori target' }
  if (level !== 'unknown' && !p.levels.includes(level)) return { ...a, rejected: 'livello non cercato' }

  // Where and in which language are limits, not points.
  const place = p.places.length ? placeOf(f, p) : null
  if (p.places.length) {
    if (place === null && !(f.remote && p.remote_ok)) return { ...a, rejected: 'fuori zona' }
  } else if (tier === 'C') {
    return { ...a, rejected: 'paese non cercato' }
  }
  const spoken = new Set(p.languages)
  const writtenIn = f.posting_lang
  if (writtenIn && !spoken.has(writtenIn)) return { ...a, rejected: `annuncio in ${POSTING_LANG_IT[writtenIn] ?? writtenIn}` }
  const must = [...new Set(f.langs_strict.filter((iso) => !spoken.has(iso)).map((iso) => LANG_IT[iso] ?? iso))].sort()
  if (must.length) return { ...a, rejected: 'chiede ' + must.join(', ') }

  const caps: [number, string][] = []
  const cap = (limit: number, why: string) => caps.push([limit, why])

  // ---- what fits: level, role, place
  if (level === 'unknown' && f.grad_signal) {
    level = a.level = 'graduate'
    add(18, '+18 junior/neolaureati (dalla descrizione)')
  } else if (level === 'unknown' && experienced) {
    if (f.senior) {
      a.flags.push('ruolo senior')
      add(15, '+15 ruolo senior')
    } else {
      add(28, '+28 livello adatto a chi ha esperienza')
    }
  } else if (level === 'internship') {
    add(30, '+30 tirocinio')
  } else if (level === 'graduate') {
    add(28, '+28 graduate/junior')
  } else if (!experienced && f.years_exp === null) {
    cap(CAP_LEVEL_UNKNOWN, 'non dice che è per junior o neolaureati')
  }

  const points = p.roles.length ? RANK_POINTS[Math.min(rank, RANK_POINTS.length - 1)] : NO_ROLE_POINTS
  const roleName = TRACK_KEYS.has(track) ? track : (p.custom_roles.find((r) => r.id === track)?.label ?? track)
  add(points, `+${points} ruolo ${roleName}`)

  if (p.places.length) {
    if (place !== null) {
      add(15, `+15 zona ${place}`)
      a.flags.push(place)
    } else {
      add(8, '+8 da remoto')
    }
  } else {
    const where = f.countries.length ? ` (${f.countries.join(', ')})` : ''
    if (tier === 'A' || tier === 'IT') {
      add(15, `+15 niente visto${where}`)
      if (tier === 'IT') {
        const home = p.countries.home
        a.flags.push(home === 'IT' ? 'Italia' : home || 'nel tuo paese')
      }
    } else if (tier === 'B') {
      if (f.no_visa) {
        a.flags.push('nessuna sponsorship visto')
        cap(CAP_NO_VISA, `serve il visto e l'annuncio non lo offre${where}`)
      } else if (f.visa_offered) {
        a.flags.push('visto offerto')
        add(8, `+8 visto offerto dall'azienda${where}`)
        cap(CAP_VISA_OFFERED, `serve il visto, anche se l'azienda lo offre${where}`)
      } else {
        a.flags.push('serve il visto')
        cap(CAP_VISA, `serve il visto${where}`)
      }
    } else if (!f.remote) { // "?": the location names no country we know
      add(5, '+5 paese non indicato')
      cap(CAP_UNKNOWN_PLACE, 'paese non chiaro')
    } else {
      add(5, '+5 da remoto, paese non indicato')
    }
    const favorite = f.countries.filter((c) => p.countries.favorites.includes(c))
    if (favorite.length) add(5, `+5 paese preferito (${favorite.join(', ')})`)
  }

  if (f.remote) a.flags.push('remoto')

  const missing = f.title_tech.filter((t) => !p.skills.includes(t))
  if (missing.length) add(-15, `-15 tecnologia nel titolo che non hai (${missing.join(', ')})`)
  const found = new Set(f.skills)
  const hits = p.skills.filter((s) => found.has(s))
  if (hits.length) {
    const bonus = Math.min(6, 2 * hits.length)
    add(bonus, `+${bonus} competenze tue nel testo (${hits.slice(0, 6).join(', ')})`)
  }

  if (p.sectors.love.includes(a.sector)) {
    add(6, `+6 settore che ami (${sectorName(a.sector)})`)
  } else if (p.sectors.like.includes(a.sector)) {
    add(3, `+3 settore che ti piace (${sectorName(a.sector)})`)
  } else if (f.ai_lab && p.roles.slice(0, 2).some((r) => r === 'ai_eng' || r === 'ai_product')) {
    add(3, '+3 AI lab')
  }

  // ---- contract, hours, shifts: what the posting says against what the user wants
  for (const key of f.contracts) a.flags.push(CONTRACT_IT[key] ?? key)
  if (p.contracts.length && f.contracts.length) {
    if (f.contracts.some((c) => p.contracts.includes(c))) add(5, '+5 contratto che cerchi')
    else add(-15, '-15 contratto diverso da quello che cerchi')
  }
  if (p.hours.length && f.hours.length && !f.hours.some((h) => p.hours.includes(h))) {
    a.flags.push(HOURS_IT[f.hours[0]] ?? f.hours[0])
    add(-10, '-10 orario diverso da quello che cerchi')
  }
  if (f.nights) {
    a.flags.push('turni di notte')
    if (!p.nights_ok) add(-15, '-15 turni di notte')
  } else if (f.shifts) {
    a.flags.push('lavoro su turni')
  }

  // ---- requirements: they weigh only when they clash with the user's own situation
  if ((f.enrolled_only || f.enrolled_title) && !p.enrolled) {
    a.flags.push("richiede iscrizione all'università")
    cap(CAP_ENROLLED, "solo per chi è ancora iscritto all'università")
  }
  if (f.enrolled_title && !p.enrolled) a.flags.push('working student/tesi: part-time o tesi, non 6 mesi pieni')
  if (f.grad_from && !p.enrolled && !experienced && f.grad_from > p.start_year * 10 + 1) {
    const year = Math.floor(f.grad_from / 10)
    const when = `${f.grad_from % 10 === 2 ? 'autunno ' : ''}${year}`
    a.flags.push(`laurea dal ${when}`)
    cap(CAP_GRAD_LATER, `chiede di laurearsi dal ${when} in poi`)
  }
  if (f.phd) {
    a.flags.push('PhD')
    cap(CAP_PHD, 'richiede un dottorato')
  }
  if (f.no_grads && !experienced) {
    a.flags.push('non per neolaureati')
    cap(CAP_NO_GRADS, 'esclude neolaureati e studenti')
  }
  if (f.senior_desc && !experienced) {
    a.flags.push('livello senior')
    cap(CAP_SENIOR, 'cerca un profilo senior')
  }
  if (f.years_exp !== null) {
    const need = f.years_exp
    const gap = need - Math.max(0, p.experience_years) // years asked beyond the ones the user has
    if (gap >= 2) {
      a.flags.push(`${need}+ anni esperienza`)
      cap(CAP_YEARS[gap] ?? 5, `chiede ${need}+ anni di esperienza`)
    } else if (gap === 1) {
      add(-5, `-5 chiede ${need} anni`)
    }
  }
  const langs = new Set(f.langs_required.filter((iso) => !spoken.has(iso)).map((iso) => LANG_IT[iso]))
  if (writtenIn && writtenIn !== 'en' && writtenIn !== (HOME_LANG[p.countries.home] ?? '')) {
    a.flags.push(`annuncio in ${POSTING_LANG_IT[writtenIn]} (lo parli)`)
  }
  if (langs.size) {
    a.flags.push('lingua: ' + [...langs].sort().join(', '))
    add(-10, '-10 lingua che non parli')
  }
  const own = f.own_langs.filter((iso) => iso !== 'en' && spoken.has(iso)).sort()
  if (own.length) {
    a.flags.push(`lingua tua richiesta (${own.map((x) => x.toUpperCase()).join('/')})`)
    add(3, '+3 lingua che parli')
  }
  if (f.unpaid) {
    a.flags.push('non retribuito')
    add(-30, '-30 non retribuito')
  }
  if (p.levels.includes('internship')) { // start year and length only matter for an internship
    const y = p.start_year
    if (f.summer_years.includes(y)) {
      a.flags.push(`estate ${y}`)
    } else if (f.years.includes(y)) {
      a.flags.push(`cita il ${y}`)
      add(3, `+3 parla del ${y}`)
    }
    if (f.durations.length) {
      a.flags.push('durata: ' + f.durations.map((m) => `${m} mesi`).join('/'))
      if (f.durations.includes(p.duration_months)) add(3, `+3 durata ${p.duration_months} mesi`)
    }
  }
  if (f.posted_at) {
    const age = daysSince(f.posted_at, today)
    if (age !== null && age > 365) {
      a.flags.push(`pubblicata ${age} giorni fa`)
      add(-10, '-10 annuncio di oltre un anno fa')
    } else if (age !== null && age > 120) {
      a.flags.push(`pubblicata ${age} giorni fa`)
      add(-5, '-5 annuncio vecchio')
    }
  }
  if (f.desc_empty) {
    a.flags.push('descrizione assente: controlla lingua/requisiti sul link')
    cap(CAP_NO_DESC, 'niente descrizione, valutata solo dal titolo')
  }

  score = Math.max(0, Math.min(100, score))
  if (caps.length) {
    // the lowest ceiling, lowered again by every other one (sorted as Python sorts its tuples)
    caps.sort((x, y) => x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0))
    const limit = Math.max(2, caps[0][0] - CAP_EACH_MORE * (caps.length - 1))
    if (score > limit) {
      a.reasons.push(`max ${limit}: ` + caps.map(([, why]) => why).join('; '))
      score = limit
    }
  }
  a.score = score
  a.keep = a.score >= MIN_KEEP
  return a
}
