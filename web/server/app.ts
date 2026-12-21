// HTTP API of the local app. Listens on 127.0.0.1 only; requests that change something must carry the
// X-Jobhunt header and a localhost Host, so a web page open in another tab cannot drive the app
// (CSRF / DNS rebinding).

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import {
  PIPELINE, STATUSES,
  type AgentInfo, type JobDetail, type JobSummary, type Overview, type PackageFiles, type Prefs, type ProfileState,
  type SectorCount, type SettingsData, type Status, type TailorQueue,
} from '../shared/types.ts'
import { AGENTS, type AgentId, makeCommands, onPath, spawnPortable } from './agents.ts'
import { Home } from './home.ts'
import { splitSections } from './sections.ts'
import { TaskRunner, publicTask, type Task } from './tasks.ts'
import { explainFailure } from '../shared/failure.ts'

const DEFAULT_PASSIONS = ['sports', 'music', 'film']
const CV_TYPES = /\.(pdf|tex|txt|md)$/i
const MAX_CV_BYTES = 10 * 1024 * 1024
/** The names the app answers to: jobhunt.localhost is what the browser shows (any *.localhost is this machine). */
const LOCAL_HOSTS = new Set(['jobhunt.localhost', 'localhost', '127.0.0.1'])

/** What `jobhunt-jobs prefs` prints: the preferences with defaults, and the choices for the page. */
export interface PrefsDump {
  prefs: Prefs
  saved_by_user: boolean
  tracks: Record<string, string>
  languages: Record<string, string>
}

export const WEEKLY_TARGET: [number, number] = [15, 20]
const PDF_SUFFIX = { cv: '_CV.pdf', letter: '_Cover_Letter.pdf' } as const
const TEXT_FILES = ['report', 'answers', 'outreach'] as const

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY, source TEXT NOT NULL, source_id TEXT NOT NULL, company TEXT NOT NULL,
  company_category TEXT, sector TEXT, title TEXT NOT NULL, url TEXT, apply_url TEXT, locations TEXT, countries TEXT,
  tier TEXT, remote INTEGER, description TEXT, department TEXT, employment_type TEXT, level_hint TEXT,
  level TEXT, track TEXT, posted_at TEXT, score INTEGER, keep INTEGER, rejected TEXT, reasons TEXT,
  flags TEXT, dup_key TEXT, status TEXT NOT NULL DEFAULT 'new', notes TEXT, first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, UNIQUE(source, source_id));
CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY, started TEXT, finished TEXT, scope TEXT,
  fetched INTEGER, kept INTEGER, new INTEGER, errors TEXT);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL REFERENCES jobs(id),
  status TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS events_status ON events(status, at);
`

export interface AppOptions {
  root: string                // the project: commands run here
  home?: string               // the user's data folder (default: root)
  dbPath?: string
  appsDir?: string
  runner?: TaskRunner
  agentAvailable?: (id: AgentId) => boolean
  /** Reads the preferences through the Python CLI (it fills in the defaults). */
  loadPrefs?: () => Promise<PrefsDump>
  /** Turns an uploaded CV into HOME/onboarding/cv.txt. */
  extractCv?: (file: string, out: string) => Promise<void>
  /** Saves a pasted description through the Python CLI (it rescores the posting). */
  describe?: (id: number, text: string) => Promise<void>
  openFolder?: (dir: string) => void
}

type Row = Record<string, any>

/** In the lists: an untouched posting while it is kept and still online; one the user moved, always.
 *  An application sent before the company took the ad down must not vanish from Candidature.
 *  Same rule as the web version (web/src/lib/browser/archive.ts, `listed`). */
const LISTED = "(status<>'new' OR (keep=1 AND active=1))"
const LISTED_OR_CLOSED = "(status<>'new' OR keep=1)"
const SELECT_JOBS = 'SELECT jobs.*, (SELECT MAX(at) FROM events e WHERE e.job_id = jobs.id) AS status_at FROM jobs'

const json = <T>(v: unknown, fallback: T): T => {
  try {
    return v ? (JSON.parse(String(v)) as T) : fallback
  } catch {
    return fallback
  }
}

const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')

export function createApp(opts: AppOptions) {
  const home = new Home(opts.home ?? opts.root)
  const dbPath = opts.dbPath ?? home.file('data', 'jobs.db')
  const appsDir = opts.appsDir ?? home.file('output', 'candidature')
  const runner = opts.runner ??
    new TaskRunner(opts.root, makeCommands({ app: opts.root, home: home.dir, db: dbPath, agent: () => home.agent() }), { home: home.dir })
  const agentAvailable = opts.agentAvailable ?? ((id: AgentId) => onPath(AGENTS[id].bin))
  const uv = (args: string[], input?: string) => runUv(opts.root, home.dir, args, input)
  const describe = opts.describe ?? (async (id, text) => void (await uv(['run', 'jobhunt-jobs', '--db', dbPath, 'describe', String(id)], text)))
  const loadPrefs = opts.loadPrefs ?? (async () => JSON.parse(await uv(['run', 'jobhunt-jobs', 'prefs'])) as PrefsDump)
  const extractCv = opts.extractCv ?? (async (file, out) => void (await uv(['run', 'jobhunt-cv', 'extract', file, '--out', out])))
  const openFolder = opts.openFolder ?? ((dir) => {
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
    spawn(opener, [dir], { detached: true, stdio: 'ignore' }).unref()
  })

  const agentInfo = (id: AgentId): AgentInfo => ({ id, ...AGENTS[id], installed: agentAvailable(id) })
  const agent = () => agentInfo(home.agent())
  const notReady = (): string | null => {
    const a = agent()
    if (!a.installed) return `${a.label} non trovato: installa la CLI '${AGENTS[a.id].bin}' oppure scegli un altro agente in Impostazioni`
    if (!home.hasMaster()) return 'Prima crea il tuo profilo: carica il CV in Impostazioni'
    return null
  }
  const passions = () => {
    const love = (home.readSettings().sectors as { love?: unknown } | undefined)?.love
    return Array.isArray(love) ? love.filter((x): x is string => typeof x === 'string') : DEFAULT_PASSIONS
  }

  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA busy_timeout = 10000')
  db.exec(SCHEMA)
  if (!(db.prepare('PRAGMA table_info(jobs)').all() as Row[]).some((c) => c.name === 'sector')) {
    db.exec('ALTER TABLE jobs ADD COLUMN sector TEXT') // the Python CLI fills it on the next rescore
  }

  const one = (sql: string, ...p: SQLInputValue[]) => db.prepare(sql).get(...p) as Row | undefined
  const all = (sql: string, ...p: SQLInputValue[]) => db.prepare(sql).all(...p) as Row[]

  // ------------------------------------------------------------------ helpers
  const packageDir = (id: number): string | null => {
    if (!fs.existsSync(appsDir)) return null
    const hit = fs.readdirSync(appsDir).filter((n) => n.startsWith(`${id}_`)).sort()[0]
    return hit ? path.join(appsDir, hit) : null
  }

  const packageFiles = (dir: string | null): PackageFiles => {
    if (!dir) return {}
    const names = fs.readdirSync(dir).sort()
    const files: PackageFiles = {}
    for (const [key, suffix] of Object.entries(PDF_SUFFIX)) {
      const hit = names.find((n) => n.endsWith(suffix))
      if (hit) files[key as 'cv' | 'letter'] = hit
    }
    for (const key of TEXT_FILES) if (names.includes(`${key}.md`)) files[key] = `${key}.md`
    return files
  }

  const summary = (r: Row): JobSummary => {
    const locations = json<string[]>(r.locations, [])
    return {
      id: r.id, title: r.title, company: r.company, score: r.score ?? 0, level: r.level, track: r.track,
      tier: r.tier, countries: json(r.countries, []), location: locations[0] ?? '', postedAt: r.posted_at,
      firstSeen: r.first_seen, statusAt: r.status_at ?? null, status: r.status, flags: json(r.flags, []), source: r.source,
      sector: r.sector || 'other',
      active: !!r.active, hasDescription: !!r.description, hasPackage: packageDir(r.id) !== null,
    }
  }

  const rowOr404 = (id: number): Row => {
    const r = one(`${SELECT_JOBS} WHERE id=?`, id)
    if (!r) throw new HTTPException(404, { message: `Nessuna offerta con id ${id}` })
    return r
  }

  const detail = (id: number): JobDetail => {
    const r = rowOr404(id)
    const dir = packageDir(id)
    return {
      ...summary(r),
      url: r.url ?? '', applyUrl: r.apply_url ?? '', locations: json(r.locations, []),
      description: r.description ?? '', reasons: json(r.reasons, []), notes: r.notes ?? '',
      department: r.department ?? '',
      package: { dir, files: packageFiles(dir) },
      events: all('SELECT status, at FROM events WHERE job_id=? ORDER BY at', id) as JobDetail['events'],
      tailoring: !!runner.running('tailor', id),
    }
  }

  // ------------------------------------------------------------------ automatic /tailor queue
  // Every offer moved into "Da preparare" (with its posting text and no package yet) waits here;
  // Claude prepares one package at a time and starts the next one as soon as the previous ends.
  const queue: number[] = []
  const waiting = (id: number) => {
    const r = one('SELECT status, description FROM jobs WHERE id=?', id)
    return !!r && r.status === 'shortlisted' && !!r.description
  }
  const pump = () => {
    if (runner.running('tailor') || notReady()) return
    while (queue.length) {
      const id = queue.shift()!
      if (waiting(id)) {
        runner.startTailor(id)
        return
      }
    }
  }
  const enqueue = (ids: number[]) => {
    for (const id of ids) {
      if (!queue.includes(id) && !runner.running('tailor', id)) queue.push(id)
    }
    pump()
  }
  const unqueue = (id: number) => {
    const i = queue.indexOf(id)
    if (i >= 0) queue.splice(i, 1)
    runner.cancel('tailor', id)
  }
  const prev = runner.onFinish
  runner.onFinish = (t) => {
    prev?.(t)
    if (t.kind === 'tailor') pump()
    // the interview proposed preferences: they apply until the user saves their own
    if (t.kind === 'onboard' && t.status === 'done' && home.applyProposedPrefs()) rescore()
    if (t.kind === 'onboard' && t.status === 'done') {
      home.clearCvUpdate() // the new CV has been merged in
      pump() // the profile may have just been created
    }
  }
  const rescore = () => {
    if (!runner.running('rescore') && !runner.running('collect')) runner.startRescore()
  }
  /** Offers in "Da preparare" that could be prepared automatically: posting text, no package, not queued. */
  const unprepared = () =>
    all("SELECT id, description FROM jobs WHERE status='shortlisted' AND active=1 ORDER BY score DESC")
      .filter((r) => r.description && !packageDir(r.id) && !queue.includes(r.id) && !runner.running('tailor', r.id))
      .map((r) => r.id as number)

  const queueState = (): TailorQueue => ({
    running: runner.running('tailor')?.jobId ?? null,
    queue: [...queue],
    unprepared: unprepared().length,
  })

  const jobId = (raw: string) => {
    const id = Number(raw)
    if (!Number.isInteger(id) || id <= 0) throw new HTTPException(400, { message: 'id non valido' })
    return id
  }

  // ------------------------------------------------------------------ app
  const app = new Hono()

  app.onError((err, c) => {
    if (err instanceof HTTPException) return c.json({ error: err.message }, err.status)
    console.error(err)
    return c.json({ error: 'Errore interno' }, 500)
  })

  app.use('/api/*', async (c, next) => {
    if (!LOCAL_HOSTS.has(new URL(c.req.url).hostname)) return c.json({ error: 'solo locale' }, 403)
    if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('x-jobhunt') !== '1') {
      return c.json({ error: 'header mancante' }, 403)
    }
    await next()
  })

  app.get('/api/overview', (c) => {
    const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>
    for (const r of all(`SELECT status, COUNT(*) n FROM jobs WHERE ${LISTED} GROUP BY status`)) {
      byStatus[r.status as Status] = r.n
    }
    const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().replace(/\.\d{3}Z$/, 'Z')
    const appliedWeek = one(
      "SELECT COUNT(DISTINCT job_id) n FROM events WHERE status='applied' AND at>=?", weekAgo)?.n ?? 0
    const last = one('SELECT id, started, finished, fetched, kept, new FROM runs ORDER BY id DESC LIMIT 1')
    const newTop = one("SELECT COUNT(*) n FROM jobs WHERE keep=1 AND active=1 AND status='new' AND score>=70")?.n ?? 0
    const top = all(`${SELECT_JOBS} WHERE keep=1 AND active=1 AND status='new' ORDER BY score DESC, posted_at DESC LIMIT 5`)
    const body: Overview = {
      byStatus, appliedWeek, weeklyTarget: WEEKLY_TARGET, newTop,
      lastRun: (last as Overview['lastRun']) ?? null, agent: agent(), profileReady: home.hasMaster(), passions: passions(), top: top.map(summary),
    }
    return c.json(body)
  })

  app.get('/api/jobs', (c) => {
    const q = c.req.query()
    const where = [q.closed === '1' ? LISTED_OR_CLOSED : LISTED]
    const params: SQLInputValue[] = []
    const statuses = (q.status ?? 'new').split(',').filter(Boolean)
    if (!statuses.includes('all')) {
      if (statuses.some((s) => !(STATUSES as readonly string[]).includes(s))) {
        throw new HTTPException(400, { message: 'stato non valido' })
      }
      where.push(`status IN (${statuses.map(() => '?').join(',')})`)
      params.push(...statuses)
    }
    if (q.min_score) {
      where.push('score>=?')
      params.push(Number(q.min_score) || 0)
    }
    for (const col of ['track', 'tier', 'level'] as const) {
      if (q[col]) {
        where.push(`${col}=?`)
        params.push(q[col])
      }
    }
    if (q.sector) {
      // "passioni" = the industries the user loves; otherwise one industry
      const sectors = q.sector === 'passioni' ? passions() : [q.sector]
      where.push(`COALESCE(NULLIF(sector, ''), 'other') IN (${sectors.map(() => '?').join(',')})`)
      params.push(...sectors)
    }
    for (const word of (q.q ?? '').split(/\s+/).filter(Boolean)) {
      where.push('(title LIKE ? OR company LIKE ? OR locations LIKE ?)')
      params.push(`%${word}%`, `%${word}%`, `%${word}%`)
    }
    const order = {
      score: 'score DESC, posted_at DESC',
      recent: 'first_seen DESC, score DESC',
      posted: 'posted_at DESC, score DESC',
      company: 'company COLLATE NOCASE, score DESC',
      updated: 'status_at DESC, score DESC',
    }[q.sort ?? 'score']
    if (!order) throw new HTTPException(400, { message: 'ordinamento non valido' })
    const limit = Math.min(Number(q.limit) || 50, 500)
    const offset = Number(q.offset) || 0
    const sqlWhere = where.join(' AND ')
    const total = one(`SELECT COUNT(*) n FROM jobs WHERE ${sqlWhere}`, ...params)?.n ?? 0
    const rows = all(`${SELECT_JOBS} WHERE ${sqlWhere} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, limit, offset)
    return c.json({ total, items: rows.map(summary) })
  })

  // How many offers each industry has, for the same view (status) as the list.
  app.get('/api/sectors', (c) => {
    const statuses = (c.req.query('status') ?? 'new').split(',').filter(Boolean)
    const where = [LISTED]
    if (!statuses.includes('all')) {
      if (statuses.some((s) => !(STATUSES as readonly string[]).includes(s))) {
        throw new HTTPException(400, { message: 'stato non valido' })
      }
      where.push(`status IN (${statuses.map(() => '?').join(',')})`)
    }
    const rows = all(
      `SELECT COALESCE(NULLIF(sector, ''), 'other') AS sector, COUNT(*) AS n FROM jobs WHERE ${where.join(' AND ')} GROUP BY 1`,
      ...(statuses.includes('all') ? [] : statuses),
    )
    const body: SectorCount[] = rows.map((r) => ({ sector: r.sector, count: r.n }))
    return c.json(body)
  })

  app.get('/api/jobs/:id', (c) => c.json(detail(jobId(c.req.param('id')))))

  app.patch('/api/jobs/:id', async (c) => {
    const id = jobId(c.req.param('id'))
    const body = await c.req.json<{ status?: Status; notes?: string }>().catch(() => ({}) as Record<string, never>)
    const r = rowOr404(id)
    if (body.status !== undefined) {
      if (!STATUSES.includes(body.status)) throw new HTTPException(400, { message: 'stato non valido' })
      if (body.status !== r.status) {
        db.prepare('UPDATE jobs SET status=? WHERE id=?').run(body.status, id)
        db.prepare('INSERT INTO events (job_id, status, at) VALUES (?, ?, ?)').run(id, body.status, nowIso())
        if (body.status === 'shortlisted') {
          if (r.description && !packageDir(id)) enqueue([id])
        } else if (r.status === 'shortlisted') unqueue(id)
      }
    }
    if (typeof body.notes === 'string') db.prepare('UPDATE jobs SET notes=? WHERE id=?').run(body.notes, id)
    return c.json(detail(id))
  })

  app.put('/api/jobs/:id/description', async (c) => {
    const id = jobId(c.req.param('id'))
    rowOr404(id)
    const { text } = await c.req.json<{ text?: string }>().catch(() => ({ text: '' }))
    const clean = String(text ?? '').trim()
    if (clean.length < 80) throw new HTTPException(400, { message: "Incolla il testo completo dell'annuncio" })
    await describe(id, clean)
    if (rowOr404(id).status === 'shortlisted' && !packageDir(id)) enqueue([id]) // it was only waiting for the text
    return c.json(detail(id))
  })

  app.get('/api/jobs/:id/text/:name', (c) => {
    const id = jobId(c.req.param('id'))
    const name = c.req.param('name')
    if (!(TEXT_FILES as readonly string[]).includes(name)) throw new HTTPException(404, { message: 'file sconosciuto' })
    const dir = packageDir(id)
    const file = dir ? path.join(dir, `${name}.md`) : null
    if (!file || !fs.existsSync(file)) throw new HTTPException(404, { message: 'File non ancora generato' })
    const markdown = fs.readFileSync(file, 'utf8')
    return c.json({ name, markdown, sections: splitSections(markdown) })
  })

  app.get('/api/jobs/:id/pdf/:kind', (c) => {
    const id = jobId(c.req.param('id'))
    const kind = c.req.param('kind')
    const dir = packageDir(id)
    const name = kind === 'cv' || kind === 'letter' ? packageFiles(dir)[kind] : undefined
    if (!dir || !name) throw new HTTPException(404, { message: 'PDF non ancora generato' })
    const data = fs.readFileSync(path.join(dir, name))
    return c.body(data, 200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${name}"`,
      'Cache-Control': 'no-store',
    })
  })

  app.post('/api/jobs/:id/open-folder', (c) => {
    const dir = packageDir(jobId(c.req.param('id')))
    if (!dir) throw new HTTPException(404, { message: 'Nessuna cartella per questa offerta' })
    openFolder(dir)
    return c.json({ ok: true })
  })

  app.post('/api/jobs/:id/tailor', (c) => {
    const id = jobId(c.req.param('id'))
    const r = rowOr404(id)
    if (!r.description) {
      throw new HTTPException(400, { message: "Manca il testo dell'annuncio: incollalo prima di preparare il pacchetto" })
    }
    const problem = notReady()
    if (problem) throw new HTTPException(400, { message: problem })
    if (runner.running('tailor', id)) throw new HTTPException(409, { message: `${agent().short} sta già preparando questo pacchetto` })
    if (!queue.includes(id)) queue.push(id) // asked by hand: prepare it even if a package already exists
    pump()
    return c.json(queueState())
  })

  // Puts every offer of "Da preparare" that has no package yet in the queue.
  app.post('/api/tailor/all', (c) => {
    const problem = notReady()
    if (problem) throw new HTTPException(400, { message: problem })
    enqueue(unprepared())
    return c.json(queueState())
  })

  app.get('/api/tailor/queue', (c) => c.json(queueState()))

  app.post('/api/collect', (c) => {
    if (runner.running('collect')) throw new HTTPException(409, { message: 'Una raccolta è già in corso' })
    // the defaults are someone else's search: nothing is collected until the user has checked theirs
    if (!home.readSettings().saved_by_user) {
      throw new HTTPException(409, { message: 'Prima scegli cosa cerchi in Impostazioni e salva' })
    }
    return c.json(publicTask(runner.startCollect()))
  })

  // ------------------------------------------------------------------ settings and profile
  const settingsData = async (): Promise<SettingsData> => {
    const dump = await loadPrefs()
    return {
      prefs: dump.prefs, savedByUser: dump.saved_by_user, tracks: dump.tracks, languages: dump.languages,
      agents: (Object.keys(AGENTS) as AgentId[]).map(agentInfo), home: home.dir,
    }
  }

  app.get('/api/settings', async (c) => c.json(await settingsData()))

  app.put('/api/settings', async (c) => {
    const body = await c.req.json<{ prefs?: Partial<Prefs> }>().catch(() => ({}) as { prefs?: undefined })
    const prefs = body.prefs
    if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) throw new HTTPException(400, { message: 'Preferenze non valide' })
    if (prefs.agent !== undefined && !(prefs.agent in AGENTS)) throw new HTTPException(400, { message: 'Agente sconosciuto' })
    if (prefs.roles !== undefined && (!Array.isArray(prefs.roles) || !prefs.roles.length)) {
      throw new HTTPException(400, { message: 'Scegli almeno un ruolo' })
    }
    home.writeSettings({ ...home.readSettings(), ...prefs, saved_by_user: true })
    rescore() // the scores depend on what the user is looking for
    pump()    // a newly chosen agent may be able to start the queue
    return c.json(await settingsData())
  })

  let resetAt = 0 // rounds from before "Ricomincia da zero" no longer count
  const profileState = (): ProfileState => {
    const last = [...runner.tasks.values()].filter((t) => t.kind === 'onboard' && t.started >= resetAt)
      .sort((a, b) => b.started - a.started)[0]
    return {
      hasMaster: home.hasMaster(), cvFile: home.cvFile(), questions: home.questions(), answered: home.answeredCount(),
      running: last?.status === 'running', lastFailed: last?.status === 'failed',
      failure: last?.status === 'failed' ? explainFailure(last.lines, agent().label) : null,
    }
  }
  const startOnboard = () => {
    if (runner.running('onboard')) return
    const a = agent()
    if (!a.installed) throw new HTTPException(400, { message: `${a.label} non trovato: installalo o scegli un altro agente qui sotto` })
    if (!fs.existsSync(home.file('onboarding', 'cv.txt'))) throw new HTTPException(400, { message: 'Carica prima il tuo CV' })
    runner.startOnboard()
  }

  app.get('/api/profile', (c) => c.json(profileState()))

  // The CV: saved in HOME/cv/originali, turned into text, then the agent builds the profile from it.
  app.post('/api/profile/cv', async (c) => {
    const body = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>)
    const file = body.file
    if (!(file instanceof File)) throw new HTTPException(400, { message: 'Nessun file ricevuto' })
    if (!CV_TYPES.test(file.name)) throw new HTTPException(400, { message: 'Carica il CV in PDF (oppure .tex, .txt, .md)' })
    if (file.size > MAX_CV_BYTES) throw new HTTPException(400, { message: 'File troppo grande (massimo 10 MB)' })
    const ext = path.extname(file.name).toLowerCase()
    const dir = home.file('cv', 'originali')
    fs.mkdirSync(dir, { recursive: true })
    fs.mkdirSync(home.file('onboarding'), { recursive: true })
    const saved = path.join(dir, `cv_${new Date().toISOString().slice(0, 10)}${ext}`)
    fs.writeFileSync(saved, Buffer.from(await file.arrayBuffer()))
    try {
      await extractCv(saved, home.file('onboarding', 'cv.txt'))
    } catch (e) {
      throw new HTTPException(400, { message: e instanceof HTTPException ? e.message : 'Non riesco a leggere il CV' })
    }
    // a profile already exists: this CV is newer, its facts win over the old ones
    if (home.hasMaster()) home.markCvUpdate(path.basename(saved))
    startOnboard()
    return c.json(profileState())
  })

  app.post('/api/profile/answers', async (c) => {
    const body = await c.req.json<{ answers?: Record<string, string> }>().catch(() => ({}) as { answers?: undefined })
    const questions = home.questions()
    const answers = questions
      .map((q) => ({ question: q.question, answer: String(body.answers?.[q.id] ?? '').slice(0, 4000) }))
      .filter((a) => a.answer.trim())
    if (!answers.length) throw new HTTPException(400, { message: 'Rispondi ad almeno una domanda' })
    home.saveAnswers(answers)
    startOnboard()
    return c.json(profileState())
  })

  app.post('/api/profile/onboard', (c) => {
    startOnboard()
    return c.json(profileState())
  })

  // Start over, e.g. after uploading someone else's CV: everything moves to HOME/archivio, nothing is deleted.
  app.post('/api/profile/reset', (c) => {
    if (runner.running('onboard')) throw new HTTPException(409, { message: 'Aspetta che finisca il giro sul profilo, poi riprova' })
    if (runner.running('tailor')) throw new HTTPException(409, { message: 'Aspetta che finisca il pacchetto in preparazione, poi riprova' })
    const archived = home.resetProfile()
    resetAt = Date.now()
    rescore() // the preferences may have changed
    return c.json({ ...profileState(), archived })
  })

  // a failed agent run says why, in plain words (the CLI's own error is in its log)
  const withFailure = (t: Task) => ({
    ...publicTask(t),
    ...(t.status === 'failed' && (t.kind === 'tailor' || t.kind === 'onboard') ? { failure: explainFailure(t.lines, agent().label) } : {}),
  })
  app.get('/api/tasks', (c) => c.json([...runner.tasks.values()].sort((a, b) => b.started - a.started).map(withFailure)))

  app.get('/api/tasks/:id', (c) => {
    const t = runner.tasks.get(c.req.param('id'))
    if (!t) throw new HTTPException(404, { message: 'attività sconosciuta' })
    return c.json(publicTask(t, true))
  })

  return { app, db, runner, pipeline: PIPELINE }
}

/** Runs `uv ...` in the project with the user's data folder; resolves with stdout, rejects with the last error line. */
function runUv(root: string, home: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawnPortable('uv', args, {
      cwd: root, env: { ...process.env, JOBHUNT_HOME: home }, stdio: ['pipe', 'pipe', 'pipe'],
    })
    let out = ''
    let err = ''
    child.stdout!.on('data', (d) => (out += d))
    child.stderr!.on('data', (d) => (err += d))
    child.on('error', () => reject(new HTTPException(500, { message: "Impossibile avviare 'uv'" })))
    child.on('close', (code) =>
      code === 0 ? resolve(out) : reject(new HTTPException(400, { message: err.trim().split('\n').at(-1) || 'Operazione non riuscita' })))
    child.stdin!.end(input ?? '')
  })
}
