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
  type JobDetail, type JobSummary, type Overview, type PackageFiles, type SectorCount, type Status, type TailorQueue,
} from '../shared/types.ts'
import { splitSections } from './sections.ts'
import { TaskRunner, publicTask } from './tasks.ts'

const PASSION_SECTORS = ['sports', 'music', 'film']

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
  root: string                // repository root (data/, output/)
  dbPath?: string
  appsDir?: string
  runner?: TaskRunner
  claudeAvailable?: () => boolean
  /** Saves a pasted description through the Python CLI (it rescores the posting). */
  describe?: (id: number, text: string) => Promise<void>
  openFolder?: (dir: string) => void
}

type Row = Record<string, any>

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
  const dbPath = opts.dbPath ?? path.join(opts.root, 'data', 'jobs.db')
  const appsDir = opts.appsDir ?? path.join(opts.root, 'output', 'candidature')
  const runner = opts.runner ?? new TaskRunner(opts.root)
  const claudeAvailable = opts.claudeAvailable ?? (() => onPath('claude'))
  const describe = opts.describe ?? ((id, text) => runDescribe(opts.root, dbPath, id, text))
  const openFolder = opts.openFolder ??
    ((dir) => spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [dir], { detached: true, stdio: 'ignore' }).unref())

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
    if (runner.running('tailor') || !claudeAvailable()) return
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
    const host = new URL(c.req.url).hostname
    if (host !== '127.0.0.1' && host !== 'localhost') return c.json({ error: 'solo locale' }, 403)
    if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('x-jobhunt') !== '1') {
      return c.json({ error: 'header mancante' }, 403)
    }
    await next()
  })

  app.get('/api/overview', (c) => {
    const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>
    for (const r of all('SELECT status, COUNT(*) n FROM jobs WHERE keep=1 AND active=1 GROUP BY status')) {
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
      lastRun: (last as Overview['lastRun']) ?? null, claude: claudeAvailable(), top: top.map(summary),
    }
    return c.json(body)
  })

  app.get('/api/jobs', (c) => {
    const q = c.req.query()
    const where = ['keep=1']
    const params: SQLInputValue[] = []
    const statuses = (q.status ?? 'new').split(',').filter(Boolean)
    if (!statuses.includes('all')) {
      if (statuses.some((s) => !(STATUSES as readonly string[]).includes(s))) {
        throw new HTTPException(400, { message: 'stato non valido' })
      }
      where.push(`status IN (${statuses.map(() => '?').join(',')})`)
      params.push(...statuses)
    }
    if (q.closed !== '1') where.push('active=1')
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
      // "passioni" = the three industries the user loves; otherwise one industry
      const sectors = q.sector === 'passioni' ? PASSION_SECTORS : [q.sector]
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
    const where = ['keep=1', 'active=1']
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
    if (!claudeAvailable()) throw new HTTPException(400, { message: "Claude Code non trovato: installa la CLI 'claude'" })
    if (runner.running('tailor', id)) throw new HTTPException(409, { message: 'Claude sta già preparando questo pacchetto' })
    if (!queue.includes(id)) queue.push(id) // asked by hand: prepare it even if a package already exists
    pump()
    return c.json(queueState())
  })

  // Puts every offer of "Da preparare" that has no package yet in the queue.
  app.post('/api/tailor/all', (c) => {
    if (!claudeAvailable()) throw new HTTPException(400, { message: "Claude Code non trovato: installa la CLI 'claude'" })
    enqueue(unprepared())
    return c.json(queueState())
  })

  app.get('/api/tailor/queue', (c) => c.json(queueState()))

  app.post('/api/collect', (c) => {
    if (runner.running('collect')) throw new HTTPException(409, { message: 'Una raccolta è già in corso' })
    return c.json(publicTask(runner.startCollect()))
  })

  app.get('/api/tasks', (c) => c.json(runner.list()))

  app.get('/api/tasks/:id', (c) => {
    const t = runner.tasks.get(c.req.param('id'))
    if (!t) throw new HTTPException(404, { message: 'attività sconosciuta' })
    return c.json(publicTask(t, true))
  })

  return { app, db, runner, pipeline: PIPELINE }
}

function onPath(bin: string): boolean {
  return (process.env.PATH ?? '').split(path.delimiter).some((d) => {
    try {
      fs.accessSync(path.join(d, bin), fs.constants.X_OK)
      return true
    } catch {
      return false
    }
  })
}

function runDescribe(root: string, dbPath: string, id: number, text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('uv', ['run', 'jobhunt-jobs', '--db', dbPath, 'describe', String(id)], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] })
    let err = ''
    child.stderr.on('data', (d) => (err += d))
    child.on('error', () => reject(new HTTPException(500, { message: "Impossibile avviare 'uv'" })))
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new HTTPException(400, { message: err.trim().split('\n').at(-1) || 'Salvataggio non riuscito' })))
    child.stdin.end(text)
  })
}
