// One user's score for a posting, computed in the browser from the facts that the nightly export
// writes (index.json). Port of score_facts() in src/jobhunt/jobs/score.py: same rules, same points,
// same reasons and flags, word for word. Both are checked against tests/fixtures/score_cases.json,
// so a rule changed on one side only makes a test fail.
// Field names stay snake_case, as in index.json and settings.json.

export type Level = 'internship' | 'graduate' | 'unknown'
export type Tier = 'A' | 'B' | 'C' | 'IT' | '?'

/** What a posting says, independent of who reads it (Facts in score.py). */
export interface Facts {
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
  posting_lang: string
  own_langs: string[]
  no_visa: boolean
  unpaid: boolean
  years: number[]
  summer_years: number[]
  durations: number[]
  desc_empty: boolean
  skills: string[]
  posted_at: string
}

/** The preferences the score needs (the matching fields of settings.json, already checked). */
export interface ScorePrefs {
  roles: string[]
  levels: string[]
  countries: { first: string[]; also: string[]; home: string }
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

const TIER_ORDER: Record<Tier, number> = { A: 0, B: 1, C: 2, IT: 3, '?': 4 }
const TIER_POINTS: Record<Tier, number> = { A: 20, B: 8, C: 0, IT: 0, '?': 6 }

// Italian names of the languages a posting may require (ISO 639-1).
const LANG_IT: Record<string, string> = {
  de: 'tedesco', fr: 'francese', nl: 'olandese', sv: 'svedese', da: 'danese', no: 'norvegese',
  fi: 'finlandese', pl: 'polacco', cs: 'ceco', ja: 'giapponese', zh: 'cinese', ko: 'coreano',
  he: 'ebraico', ar: 'arabo', el: 'greco', hu: 'ungherese', ro: 'rumeno', es: 'spagnolo',
  pt: 'portoghese', it: 'italiano',
}
// Languages a description can be written in, besides English (posting_language in score.py).
const POSTING_LANG_IT: Record<string, string> = {
  de: 'tedesco', fr: 'francese', nl: 'olandese', sv: 'svedese', es: 'spagnolo', pt: 'portoghese',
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

/** A = where the user wants to go, IT = their own country, B = fine with a visa, C = the rest. */
export function tierOf(iso: string, p: ScorePrefs): Tier {
  const c = p.countries
  if (iso && c.first.includes(iso)) return 'A'
  if (iso && iso === c.home) return 'IT'
  if (iso && c.also.includes(iso)) return 'B'
  return iso ? 'C' : '?'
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

/** One user's score for a posting, from its facts. `today` is YYYY-MM-DD (default: local today). */
export function scoreFacts(f: Facts, p: ScorePrefs, today: string = localToday()): Assessment {
  const tier = bestTier(f.countries, f.europe, p)

  // The candidate track the user ranks highest; none of them wanted -> rank null.
  let track = f.track
  let rank: number | null = null
  for (const t of f.tracks) {
    const r = p.roles.indexOf(t)
    if (r >= 0 && (rank === null || r < rank)) [rank, track] = [r, t]
  }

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

  if (f.senior && level === 'unknown') return { ...a, rejected: 'ruolo senior' }
  if (rank === null || (rank >= 2 && level === 'unknown')) return { ...a, rejected: 'fuori target' }
  if (level !== 'unknown' && !p.levels.includes(level)) return { ...a, rejected: 'livello non cercato' }

  if (level === 'unknown' && f.grad_signal) {
    level = a.level = 'graduate'
    add(18, '+18 junior/neolaureati (dalla descrizione)')
  } else if (level === 'internship') {
    add(30, '+30 tirocinio')
  } else if (level === 'graduate') {
    add(28, '+28 graduate/junior')
  }
  if (f.enrolled_title && !p.enrolled) {
    a.flags.push('working student/tesi: part-time o tesi, non 6 mesi pieni')
    add(-15, '-15 working student/tesi')
  }

  const points = RANK_POINTS[Math.min(rank, RANK_POINTS.length - 1)]
  add(points, `+${points} ruolo ${track}`)

  const tierPoints = TIER_POINTS[tier]
  add(tierPoints, `+${tierPoints} zona ${tier}` + (f.countries.length ? ` (${f.countries.join(', ')})` : ''))
  if (tier === 'IT') {
    const home = p.countries.home
    a.flags.push(home === 'IT' ? 'Italia' : home || 'nel tuo paese')
  }
  if (tier === 'B' || tier === 'C') a.flags.push('serve visto?')

  if (f.remote) a.flags.push('remoto')

  const found = new Set(f.skills)
  const hits = p.skills.filter((s) => found.has(s))
  if (hits.length) {
    const bonus = Math.min(8, 2 * hits.length)
    add(bonus, `+${bonus} competenze tue nel testo (${hits.slice(0, 6).join(', ')})`)
  }

  if (p.sectors.love.includes(a.sector)) {
    add(10, `+10 settore che ami (${sectorName(a.sector)})`)
  } else if (p.sectors.like.includes(a.sector)) {
    add(5, `+5 settore che ti piace (${sectorName(a.sector)})`)
  } else if (f.ai_lab && p.roles.slice(0, 2).some((r) => r === 'ai_eng' || r === 'ai_product')) {
    add(5, '+5 AI lab')
  }

  // ---- penalties and flags from the description
  if (!p.enrolled && f.enrolled_only) {
    a.flags.push("richiede iscrizione all'università")
    add(-5, '-5 solo per studenti iscritti (controlla la data di laurea)')
  }
  if (f.phd) {
    a.flags.push('PhD')
    add(-20, '-20 richiede PhD')
  }
  if (f.years_exp !== null) {
    const need = f.years_exp
    if (need >= 3) {
      a.flags.push(`${need}+ anni esperienza`)
      add(-20, `-20 chiede ${need}+ anni`)
    } else if (need === 2) {
      a.flags.push('2 anni esperienza')
      add(-5, '-5 chiede 2 anni')
    }
  }
  const spoken = new Set(p.languages)
  const langs = new Set(f.langs_required.filter((iso) => !spoken.has(iso)).map((iso) => LANG_IT[iso]))
  const writtenIn = f.posting_lang
  if (writtenIn && writtenIn !== 'en' && !spoken.has(writtenIn)) {
    langs.add(POSTING_LANG_IT[writtenIn])
    a.flags.push(`annuncio in ${POSTING_LANG_IT[writtenIn]}`)
  } else if (writtenIn && writtenIn !== 'en') {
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
  if (f.no_visa) {
    a.flags.push('nessuna sponsorship visto')
    if (tier === 'B' || tier === 'C') add(-10, '-10 niente visto fuori UE')
  }
  if (f.unpaid) {
    a.flags.push('non retribuito')
    add(-30, '-30 non retribuito')
  }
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
  if (f.posted_at) {
    const age = daysSince(f.posted_at, today)
    if (age !== null && age > 120) {
      a.flags.push(`pubblicata ${age} giorni fa`)
      add(-5, '-5 annuncio vecchio')
    }
  }
  if (f.desc_empty) {
    a.flags.push('descrizione assente: controlla lingua/requisiti sul link')
    add(-10, '-10 niente descrizione (valutato solo dal titolo)')
  }

  a.score = Math.max(0, Math.min(100, score))
  a.keep = a.score >= MIN_KEEP
  return a
}
