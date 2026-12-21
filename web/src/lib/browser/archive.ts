// The web version's data layer: answers what the local server answers (overview, list, detail,
// status, notes, settings), but in the browser.
//
//   offers      the nightly files (index.json, jobs/<id>.json): the same for everyone
//   score       computed here with scoreFacts() and this user's preferences
//   personal    preferences, status, history and notes: in IndexedDB (KV), never sent anywhere
//
// Ids: the export names each posting with 12 hex digits (48 bits). As a number that is still an exact
// integer in JavaScript (up to 2^53), so the pages keep using numeric ids and routes like /offerte/123.

import { STATUSES, type CustomRole, type JobDetail, type JobList, type JobSummary, type Overview, type Place, type Prefs, type SectorCount,
  type SettingsData, type Status, type Track } from '@shared/types'
import { type Assessment, type Facts, localToday, scoreFacts } from '@shared/score'
import type { KV } from './kv'

export const DATA_SCHEMA = 1
export const BACKUP_SCHEMA = 1
const WEEKLY_TARGET: [number, number] = [15, 20]
const MAX_NOTES = 20_000

export interface IndexJob {
  id: string
  title: string
  company: string
  source: string
  location: string
  postedAt: string | null
  firstSeen: string
  hasDescription: boolean
  facts: Facts
}

export interface IndexFile {
  schema: number
  updated: string | null
  count: number
  sectors: Record<string, string>
  skills: string[]
  tracks: Record<string, string>
  languages: Record<string, string>
  defaults: Prefs
  jobs: IndexJob[]
}

export interface DetailFile {
  id: string
  title: string
  company: string
  source: string
  url: string
  applyUrl: string
  locations: string[]
  department: string
  employmentType: string
  description: string
}

/** Where the offers come from: the static files in production, a fake in tests. */
export interface Source {
  index(): Promise<IndexFile>
  detail(hex: string): Promise<DetailFile | null>
}

/** What the user did with one posting. `saved` is a copy of the posting, so it stays in Candidature
 *  after the company closes it and it leaves the nightly files. */
export interface JobState {
  status: Status
  notes: string
  events: { status: Status; at: string }[]
  saved?: { job: IndexJob; detail: DetailFile | null }
}

interface PrefsRecord {
  prefs: Prefs
  savedByUser: boolean
}

/** The file "Esporta i tuoi dati" writes and "Importa" reads back. */
export interface Backup {
  app: 'jobhunt'
  kind: 'archivio'
  schema: number
  exportedAt: string
  prefs: PrefsRecord | null
  jobs: Record<string, JobState>
}

export class ArchiveError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

const HEX_ID = /^[0-9a-f]{12}$/
export const toNumber = (hex: string) => Number.parseInt(hex, 16)
export const toHex = (id: number) => id.toString(16).padStart(12, '0')

const nowIso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z')
const isStatus = (s: unknown): s is Status => (STATUSES as readonly unknown[]).includes(s)

interface Row {
  hex: string
  job: IndexJob
  active: boolean
  state: JobState | undefined
  a: Assessment
}

export class Archive {
  private indexP: Promise<IndexFile> | null = null
  private scored: { key: string; byHex: Map<string, Assessment> } | null = null

  private kv: KV
  private source: Source
  private now: () => Date

  constructor(kv: KV, source: Source, now: () => Date = () => new Date()) {
    this.kv = kv
    this.source = source
    this.now = now
  }

  // ------------------------------------------------------------------ reading
  private index(): Promise<IndexFile> {
    this.indexP ??= this.source.index().then((ix) => {
      if (ix?.schema !== DATA_SCHEMA || !Array.isArray(ix.jobs)) {
        throw new ArchiveError('Le offerte sono in un formato che questa pagina non conosce: ricarica la pagina', 500)
      }
      return ix
    })
    this.indexP.catch(() => (this.indexP = null)) // try again on the next request
    return this.indexP
  }

  private async prefsRecord(ix: IndexFile): Promise<PrefsRecord> {
    const stored = await this.kv.get<PrefsRecord>('prefs')
    if (!stored) return { prefs: normalizePrefs(ix.defaults, ix.defaults, ix), savedByUser: false }
    return { prefs: normalizePrefs(stored.prefs, ix.defaults, ix), savedByUser: !!stored.savedByUser }
  }

  private async states(): Promise<Map<string, JobState>> {
    return new Map((await this.kv.entries<JobState>('job:')).map(([k, v]) => [k.slice(4), v]))
  }

  /** Every posting this user can see: tonight's open ones, plus the closed ones they had moved. */
  private async rows(): Promise<{ ix: IndexFile; prefs: PrefsRecord; rows: Row[] }> {
    const ix = await this.index()
    const prefs = await this.prefsRecord(ix)
    const states = await this.states()
    const score = this.scorer(prefs.prefs)
    const rows: Row[] = ix.jobs.map((job) => ({ hex: job.id, job, active: true, state: states.get(job.id), a: score(job) }))
    const open = new Set(ix.jobs.map((j) => j.id))
    for (const [hex, state] of states) {
      if (!open.has(hex) && state.saved) rows.push({ hex, job: state.saved.job, active: false, state, a: score(state.saved.job) })
    }
    return { ix, prefs, rows }
  }

  /** Scores depend only on the facts and the preferences: computed once per set of preferences. */
  private scorer(p: Prefs) {
    const today = localToday(this.now()) // a posting gets older at midnight
    const key = `${today} ${JSON.stringify(p)}`
    if (this.scored?.key !== key) this.scored = { key, byHex: new Map() }
    const cache = this.scored.byHex
    return (job: IndexJob) => {
      let a = cache.get(job.id)
      if (!a) cache.set(job.id, (a = scoreFacts(job.facts, p, today)))
      return a
    }
  }

  private summary(r: Row): JobSummary {
    return {
      id: toNumber(r.hex), title: r.job.title, company: r.job.company, score: r.a.score, level: r.a.level,
      track: r.a.track as Track, tier: r.a.tier, countries: r.a.countries, location: r.job.location,
      postedAt: r.job.postedAt, firstSeen: r.job.firstSeen, statusAt: r.state?.events.at(-1)?.at ?? null,
      status: r.state?.status ?? 'new', flags: r.a.flags, source: r.job.source, sector: r.job.facts.sector || 'other',
      active: r.active, hasDescription: r.job.hasDescription, hasPackage: false,
    }
  }

  // ------------------------------------------------------------------ what the pages ask
  async overview(): Promise<Overview> {
    const { ix, prefs, rows } = await this.rows()
    const shown = rows.filter((r) => listed(r, false))
    const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>
    for (const r of shown) byStatus[status(r)]++
    const weekAgo = nowIso(new Date(this.now().getTime() - 7 * 864e5))
    const appliedWeek = rows.filter((r) => r.state?.events.some((e) => e.status === 'applied' && e.at >= weekAgo)).length
    const fresh = shown.filter((r) => status(r) === 'new')
    const dayBefore = ix.updated ? nowIso(new Date(Date.parse(ix.updated) - 864e5)) : ''
    return {
      byStatus, appliedWeek, weeklyTarget: WEEKLY_TARGET,
      newTop: fresh.filter((r) => r.a.score >= 70).length,
      lastRun: ix.updated
        ? { id: 1, started: ix.updated, finished: ix.updated, fetched: ix.count, kept: rows.filter((r) => r.active && r.a.keep).length,
            new: ix.jobs.filter((j) => j.firstSeen >= dayBefore).length }
        : null,
      agent: { id: 'claude', label: 'jobhunt', short: 'jobhunt', installed: false, install: '' },
      profileReady: false,
      passions: prefs.prefs.sectors.love,
      top: fresh.sort(ORDER.score).slice(0, 5).map((r) => this.summary(r)),
    }
  }

  async jobs(q: URLSearchParams): Promise<JobList> {
    const { prefs, rows } = await this.rows()
    const statuses = statusFilter(q.get('status'))
    const sort = q.get('sort') || 'score'
    if (!Object.hasOwn(ORDER, sort)) throw new ArchiveError('ordinamento non valido')
    const order = ORDER[sort as keyof typeof ORDER]
    const minScore = Number(q.get('min_score')) || 0
    const sector = q.get('sector')
    const sectors = sector ? (sector === 'passioni' ? prefs.prefs.sectors.love : [sector]) : null
    const words = (q.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    const hits = rows.filter((r) => {
      if (!listed(r, q.get('closed') === '1') || (statuses && !statuses.includes(status(r)))) return false
      if (r.a.score < minScore) return false
      if (q.get('track') && r.a.track !== q.get('track')) return false
      if (q.get('tier') && r.a.tier !== q.get('tier')) return false
      if (q.get('level') && r.a.level !== q.get('level')) return false
      if (sectors && !sectors.includes(r.job.facts.sector || 'other')) return false
      const text = `${r.job.title}\n${r.job.company}\n${(r.state?.saved?.detail?.locations ?? [r.job.location]).join('\n')}`.toLowerCase()
      return words.every((w) => text.includes(w))
    })
    const limit = Math.min(Number(q.get('limit')) || 50, 500)
    const offset = Number(q.get('offset')) || 0
    return { total: hits.length, items: hits.sort(order).slice(offset, offset + limit).map((r) => this.summary(r)) }
  }

  async sectors(statusParam: string | null): Promise<SectorCount[]> {
    const { rows } = await this.rows()
    const statuses = statusFilter(statusParam)
    const counts = new Map<string, number>()
    for (const r of rows) {
      if (!listed(r, false) || (statuses && !statuses.includes(status(r)))) continue
      const s = r.job.facts.sector || 'other'
      counts.set(s, (counts.get(s) ?? 0) + 1)
    }
    return [...counts].map(([sector, count]) => ({ sector, count }))
  }

  private async row(id: number): Promise<Row> {
    const hex = toHex(id)
    const r = (await this.rows()).rows.find((x) => x.hex === hex)
    if (!r) throw new ArchiveError(`Nessuna offerta con id ${id}`, 404)
    return r
  }

  private async detailOf(r: Row): Promise<DetailFile | null> {
    if (!r.active) return r.state?.saved?.detail ?? null
    return (await this.source.detail(r.hex).catch(() => null)) ?? r.state?.saved?.detail ?? null
  }

  async job(id: number): Promise<JobDetail> {
    const r = await this.row(id)
    const d = await this.detailOf(r)
    return {
      ...this.summary(r),
      url: d?.url ?? '', applyUrl: d?.applyUrl ?? '', locations: d?.locations ?? (r.job.location ? [r.job.location] : []),
      description: d?.description ?? '', reasons: r.a.reasons, notes: r.state?.notes ?? '', department: d?.department ?? '',
      package: { dir: null, files: {} }, events: r.state?.events ?? [], tailoring: false,
    }
  }

  // ------------------------------------------------------------------ what the user changes
  async patch(id: number, body: { status?: unknown; notes?: unknown }): Promise<JobDetail> {
    const r = await this.row(id)
    const state: JobState = r.state ? structuredClone(r.state) : { status: 'new', notes: '', events: [] }
    if (body.status !== undefined) {
      if (!isStatus(body.status)) throw new ArchiveError('stato non valido')
      if (body.status !== state.status) {
        state.status = body.status
        state.events.push({ status: body.status, at: nowIso(this.now()) })
      }
    }
    if (typeof body.notes === 'string') {
      if (body.notes.length > MAX_NOTES) throw new ArchiveError('Note troppo lunghe')
      state.notes = body.notes
    }
    // keep a copy of the posting while it is still open, for when it closes
    if (r.active) state.saved = { job: r.job, detail: await this.detailOf(r) }
    await this.kv.set(`job:${r.hex}`, state)
    return this.job(id)
  }

  async settings(): Promise<SettingsData> {
    const ix = await this.index()
    const { prefs, savedByUser } = await this.prefsRecord(ix)
    return { prefs, savedByUser, agents: [], tracks: ix.tracks, languages: ix.languages, home: '' }
  }

  async saveSettings(body: { prefs?: unknown }): Promise<SettingsData> {
    const p = body.prefs as Partial<Prefs> | undefined
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new ArchiveError('Preferenze non valide')
    if (p.roles !== undefined && (!Array.isArray(p.roles) || !p.roles.length)) throw new ArchiveError('Scegli almeno un ruolo')
    const ix = await this.index()
    const current = (await this.prefsRecord(ix)).prefs
    await this.kv.set('prefs', { prefs: normalizePrefs({ ...current, ...p }, ix.defaults, ix), savedByUser: true })
    return this.settings()
  }

  // ------------------------------------------------------------------ export and import
  async exportData(): Promise<Backup> {
    const prefs = (await this.kv.get<PrefsRecord>('prefs')) ?? null
    return {
      app: 'jobhunt', kind: 'archivio', schema: BACKUP_SCHEMA, exportedAt: nowIso(this.now()), prefs,
      jobs: Object.fromEntries((await this.states()).entries()),
    }
  }

  /** Replaces everything with the file's contents, only if the whole file is valid. */
  async importData(text: string): Promise<{ jobs: number; prefs: boolean }> {
    const ix = await this.index()
    const backup = parseBackup(text)
    const pairs: [string, unknown][] = Object.entries(backup.jobs).map(([hex, s]) => [`job:${hex}`, s])
    if (backup.prefs) pairs.push(['prefs', { prefs: normalizePrefs(backup.prefs.prefs, ix.defaults, ix), savedByUser: !!backup.prefs.savedByUser }])
    await this.kv.replaceAll(pairs)
    return { jobs: pairs.length - (backup.prefs ? 1 : 0), prefs: !!backup.prefs }
  }
}

// ------------------------------------------------------------------ rules shared by the views
const status = (r: Row): Status => r.state?.status ?? 'new'

/** Kept by the score, or moved by the user: a posting you applied to never disappears because of a
 *  change in Settings. */
const visible = (r: Row) => r.a.keep || status(r) !== 'new'

/** In the lists: visible, and still open, unless the user had moved it (an application you sent
 *  stays in Candidature after the company closes the posting) or closed ones are asked for. */
const listed = (r: Row, closed: boolean) => visible(r) && (r.active || closed || status(r) !== 'new')

function statusFilter(raw: string | null): Status[] | null {
  const statuses = (raw ?? 'new').split(',').filter(Boolean)
  if (statuses.includes('all')) return null
  if (!statuses.every(isStatus)) throw new ArchiveError('stato non valido')
  return statuses
}

// Orders of the local server (SQL), with missing values last as SQLite puts NULLs in DESC order.
type Cmp = (a: Row, b: Row) => number
const desc = (f: (r: Row) => string | number | null | undefined): Cmp => (a, b) => {
  const x = f(a) ?? null
  const y = f(b) ?? null
  if (x === y) return 0
  if (x === null) return 1
  if (y === null) return -1
  return x < y ? 1 : -1
}
const asc = (f: (r: Row) => string): Cmp => (a, b) => (f(a) < f(b) ? -1 : f(a) > f(b) ? 1 : 0)
const chain = (...cmps: Cmp[]): Cmp => (a, b) => {
  for (const c of cmps) {
    const d = c(a, b)
    if (d) return d
  }
  return a.hex < b.hex ? -1 : a.hex > b.hex ? 1 : 0 // same everything: always the same order
}
const byScore = desc((r) => r.a.score)
const ORDER = {
  score: chain(byScore, desc((r) => r.job.postedAt)),
  recent: chain(desc((r) => r.job.firstSeen), byScore),
  posted: chain(desc((r) => r.job.postedAt), byScore),
  company: chain(asc((r) => r.job.company.toLowerCase()), byScore),
  updated: chain(desc((r) => r.state?.events.at(-1)?.at), byScore),
}

// ------------------------------------------------------------------ preferences
const strs = (v: unknown, fallback: string[], allowed?: Record<string, unknown> | readonly string[], upper = false): string[] => {
  if (!Array.isArray(v)) return fallback
  const ok = (x: string) => !allowed || (Array.isArray(allowed) ? allowed.includes(x) : Object.hasOwn(allowed, x))
  const out: string[] = []
  for (const raw of v) {
    if (typeof raw !== 'string' || !raw.trim()) continue
    const x = upper ? raw.trim().toUpperCase() : raw.trim()
    if (ok(x) && !out.includes(x)) out.push(x)
  }
  return out
}
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const int = (v: unknown, fallback: number, min: number, max: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback

/** Same rules as prefs.from_dict() (anything missing or malformed falls back to the default), plus
 *  sensible ranges for the numbers. */
export function normalizePrefs(raw: unknown, defaults: Prefs, ix: Pick<IndexFile, 'tracks' | 'languages'>): Prefs {
  const d = obj(raw)
  const c = obj(d.countries)
  const s = obj(d.sectors)
  const q = obj(d.search)
  const customRoles = customRolesOf(d.custom_roles, ix.tracks)
  const roles = strs(d.roles, defaults.roles, [...Object.keys(ix.tracks), ...customRoles.map((r) => r.id)])
  const levels = strs(d.levels, defaults.levels, ['internship', 'graduate', 'experienced']) as Prefs['levels']
  const languages = strs(d.languages, defaults.languages, ix.languages)
  return {
    agent: (['claude', 'codex', 'gemini'] as const).find((a) => a === d.agent) ?? defaults.agent,
    roles: roles.length ? roles : defaults.roles,
    custom_roles: customRoles,
    levels: levels.length ? levels : defaults.levels,
    experience_years: int(d.experience_years, defaults.experience_years ?? 0, 0, 60),
    contracts: strs(d.contracts, [], ['permanent', 'fixed_term', 'freelance', 'apprenticeship']),
    hours: strs(d.hours, [], ['full_time', 'part_time']),
    nights_ok: typeof d.nights_ok === 'boolean' ? d.nights_ok : (defaults.nights_ok ?? true),
    places: placesOf(d.places),
    remote_ok: typeof d.remote_ok === 'boolean' ? d.remote_ok : (defaults.remote_ok ?? true),
    countries: countriesOf(c, defaults.countries),
    languages: languages.length ? languages : defaults.languages,
    cv_language: (['auto', 'it', 'en'] as const).find((x) => x === d.cv_language) ?? defaults.cv_language ?? 'auto',
    sectors: { love: strs(s.love, defaults.sectors.love), like: strs(s.like, defaults.sectors.like) },
    skills: strs(d.skills, defaults.skills).map((x) => x.toLowerCase()),
    start_year: int(d.start_year, defaults.start_year, 1900, 2100),
    duration_months: int(d.duration_months, defaults.duration_months, 1, 60),
    enrolled: typeof d.enrolled === 'boolean' ? d.enrolled : defaults.enrolled,
    search: { terms: strs(q.terms, []) },
  }
}

const words = (v: unknown) => strs(v, []).map((w) => w.toLowerCase())

/** Same rules as prefs._custom_roles(). */
function customRolesOf(v: unknown, tracks: Record<string, string>): CustomRole[] {
  const out: CustomRole[] = []
  ;(Array.isArray(v) ? v : []).forEach((raw, i) => {
    const r = obj(raw)
    if (typeof r.label !== 'string' || !r.label.trim()) return
    const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `r${i + 1}`
    if (Object.hasOwn(tracks, id) || out.some((o) => o.id === id)) return
    const label = r.label.trim()
    const w = words(r.words)
    out.push({ id, label, words: w.length ? w : [label.toLowerCase()], exclude: words(r.exclude) })
  })
  return out
}

/** Same rules as prefs._places(). */
/** Where to look, the favourites among them, home. Older settings had a second list ("also", fine with
 * a visa): it joins the first, as prefs.from_dict does. */
function countriesOf(c: Record<string, unknown>, defaults: Prefs['countries']): Prefs['countries'] {
  const first = [...strs(c.first, defaults.first, undefined, true)]
  for (const x of strs(c.also, [], undefined, true)) if (!first.includes(x)) first.push(x)
  return {
    first,
    favorites: strs(c.favorites, [], undefined, true).filter((x) => first.includes(x)),
    home: typeof c.home === 'string' ? c.home.trim().toUpperCase() : defaults.home,
  }
}

function placesOf(v: unknown): Place[] {
  const out: Place[] = []
  for (const raw of Array.isArray(v) ? v : []) {
    const r = obj(raw)
    if (typeof r.name !== 'string' || !r.name.trim()) continue
    const country = typeof r.country === 'string' && r.country.trim().length === 2 ? r.country.trim().toUpperCase() : 'IT'
    out.push({ name: r.name.trim(), words: words(r.words), radius_km: int(r.radius_km, 25, 1, 1000), country })
  }
  return out
}

// ------------------------------------------------------------------ checking an imported file
// The file comes from the user's disk: it may be old, edited by hand or not ours at all. Every
// field is checked; one bad field rejects the whole file, and the archive is left as it was.

const FACT_TYPES: Record<keyof Facts, 'bool' | 'str' | 'strs' | 'nums' | 'num' | 'num?'> = {
  level: 'str', senior: 'bool', track: 'str', tracks: 'strs', countries: 'strs', europe: 'bool', remote: 'bool',
  sector: 'str', ai_lab: 'bool', grad_signal: 'bool', enrolled_title: 'bool', enrolled_only: 'bool', phd: 'bool',
  years_exp: 'num?', langs_required: 'strs', langs_strict: 'strs', posting_lang: 'str', own_langs: 'strs', no_visa: 'bool', unpaid: 'bool',
  visa_offered: 'bool', no_grads: 'bool', senior_desc: 'bool', title_tech: 'strs', grad_from: 'num',
  years: 'nums', summer_years: 'nums', durations: 'nums', desc_empty: 'bool', skills: 'strs', posted_at: 'str',
  title: 'str', locations: 'strs', near: 'strs', contracts: 'strs', hours: 'strs', nights: 'bool', shifts: 'bool',
}
// Facts added later: files written before them still load, with these values.
const NEW_FACTS: Partial<Facts> = {
  title: '', locations: [], near: [], contracts: [], hours: [], nights: false, shifts: false, langs_strict: [],
  visa_offered: false, no_grads: false, senior_desc: false, title_tech: [], grad_from: 0,
}
const isStr = (v: unknown, max = 2000): v is string => typeof v === 'string' && v.length <= max
const isStrs = (v: unknown) => Array.isArray(v) && v.length <= 500 && v.every((x) => isStr(x, 200))
const isNums = (v: unknown) => Array.isArray(v) && v.length <= 100 && v.every((x) => Number.isInteger(x))

function isFacts(v: unknown): v is Facts {
  const f = obj(v)
  for (const [k, x] of Object.entries(NEW_FACTS)) if (f[k] === undefined) f[k] = structuredClone(x)
  const ok = (Object.keys(FACT_TYPES) as (keyof Facts)[]).every((k) => {
    const x = f[k]
    switch (FACT_TYPES[k]) {
      case 'bool': return typeof x === 'boolean'
      case 'str': return isStr(x, 200)
      case 'strs': return isStrs(x)
      case 'nums': return isNums(x)
      case 'num': return Number.isInteger(x)
      case 'num?': return x === null || Number.isInteger(x)
    }
  })
  return ok && ['internship', 'graduate', 'unknown'].includes(f.level as string)
}

function isIndexJob(v: unknown, hex: string): v is IndexJob {
  const j = obj(v)
  return j.id === hex && isStr(j.title, 500) && isStr(j.company, 500) && isStr(j.source, 100) && isStr(j.location, 500)
    && (j.postedAt === null || isStr(j.postedAt, 40)) && isStr(j.firstSeen, 40) && typeof j.hasDescription === 'boolean'
    && isFacts(j.facts)
}

function isDetail(v: unknown, hex: string): v is DetailFile {
  const d = obj(v)
  return d.id === hex && ['title', 'company', 'source', 'url', 'applyUrl', 'department', 'employmentType']
    .every((k) => isStr(d[k], 2000)) && isStrs(d.locations) && isStr(d.description, 200_000)
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/

function checkState(hex: string, v: unknown): JobState {
  const s = obj(v)
  const bad = (what: string) => new ArchiveError(`File non valido: offerta ${hex}, ${what}`)
  if (!isStatus(s.status)) throw bad('stato sconosciuto')
  if (!isStr(s.notes, MAX_NOTES)) throw bad('note non valide')
  if (!Array.isArray(s.events) || s.events.length > 500) throw bad('storia non valida')
  const events = s.events.map((e) => {
    const x = obj(e)
    if (!isStatus(x.status) || !isStr(x.at, 40) || !ISO_TIME.test(x.at)) throw bad('storia non valida')
    return { status: x.status, at: x.at }
  })
  const state: JobState = { status: s.status, notes: s.notes, events }
  if (s.saved !== undefined) {
    const saved = obj(s.saved)
    if (!isIndexJob(saved.job, hex) || !(saved.detail === null || isDetail(saved.detail, hex))) throw bad('copia dell’annuncio non valida')
    state.saved = { job: saved.job, detail: saved.detail }
  }
  return state
}

export function parseBackup(text: string): Backup {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new ArchiveError('Il file non è un archivio di jobhunt (non è JSON)')
  }
  const b = obj(raw)
  if (b.app !== 'jobhunt' || b.kind !== 'archivio') throw new ArchiveError('Il file non è un archivio di jobhunt')
  if (b.schema !== BACKUP_SCHEMA) throw new ArchiveError('Archivio di una versione diversa di jobhunt: non so leggerlo')
  const jobs: Record<string, JobState> = {}
  const entries = Object.entries(obj(b.jobs))
  if (entries.length > 20_000) throw new ArchiveError('File non valido: troppe offerte')
  for (const [hex, s] of entries) {
    if (!HEX_ID.test(hex)) throw new ArchiveError('File non valido: id di offerta sconosciuto')
    jobs[hex] = checkState(hex, s)
  }
  let prefs: PrefsRecord | null = null
  if (b.prefs !== null && b.prefs !== undefined) {
    const p = obj(b.prefs)
    if (!p.prefs || typeof p.prefs !== 'object') throw new ArchiveError('File non valido: preferenze')
    prefs = { prefs: p.prefs as Prefs, savedByUser: p.savedByUser === true }
  }
  return { app: 'jobhunt', kind: 'archivio', schema: BACKUP_SCHEMA, exportedAt: String(b.exportedAt ?? ''), prefs, jobs }
}
