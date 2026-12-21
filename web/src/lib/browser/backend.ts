// The web version answers the pages' requests (/api/...) here, in the browser, instead of on the
// local server. Same addresses, same answers: the pages do not know which one they are talking to.
// What needs the AI or the computer (packages, profile from the CV, collecting offers) is not
// online yet: those requests get a clear message instead.

import { Archive, ArchiveError, type DetailFile, type IndexFile, type Source } from './archive'
import { IndexedKV } from './kv'

/** The nightly files, served next to the site (VITE_DATA_URL changes where). */
export function httpSource(base: string): Source {
  const get = async <T>(path: string): Promise<T | null> => {
    const res = await fetch(`${base}/${path}`, { cache: 'no-cache' })
    if (res.status === 404) return null
    if (res.status === 401) {
      // online, the session ended (logout elsewhere, 30 days, blocked): back to the login page
      location.assign('/auth/login')
      throw new ArchiveError('Accedi di nuovo per vedere le offerte', 401)
    }
    if (!res.ok) throw new ArchiveError(`Non riesco a scaricare le offerte (errore ${res.status})`, 502)
    return res.json() as Promise<T>
  }
  return {
    index: async () => {
      const ix = await get<IndexFile>('index.json')
      if (!ix) throw new ArchiveError('Le offerte non sono ancora state pubblicate', 503)
      return ix
    },
    detail: (hex) => get<DetailFile>(`jobs/${hex}.json`),
  }
}

let archive: Archive | null = null
export function getArchive(): Archive {
  archive ??= new Archive(new IndexedKV(), httpSource(import.meta.env.VITE_DATA_URL ?? '/data'))
  return archive
}

const LATER = 'Nella versione web questa funzione arriva più avanti'
const NO_TASKS = { running: null, queue: [], unprepared: 0 }
const NO_PROFILE = { hasMaster: false, cvFile: null, questions: [], answered: 0, running: false, lastFailed: false, failure: null }

/** Answers one request of the pages, as the local server would. Throws ArchiveError on errors. */
export async function handle(url: string, init: RequestInit | undefined, a: Archive = getArchive()): Promise<unknown> {
  const u = new URL(url, 'http://jobhunt.invalid')
  const method = (init?.method ?? 'GET').toUpperCase()
  const body = typeof init?.body === 'string' && init.body ? JSON.parse(init.body) : {}
  const path = u.pathname
  const job = /^\/api\/jobs\/(\d{1,16})(\/.*)?$/.exec(path)

  if (method === 'GET') {
    if (path === '/api/overview') return a.overview()
    if (path === '/api/jobs') return a.jobs(u.searchParams)
    if (path === '/api/sectors') return a.sectors(u.searchParams.get('status'))
    if (path === '/api/settings') return a.settings()
    if (path === '/api/profile') return NO_PROFILE
    if (path === '/api/tasks') return []
    if (path === '/api/tailor/queue') return NO_TASKS
    if (job && !job[2]) return a.job(jobId(job[1]))
    if (job && job[2].startsWith('/text/')) throw new ArchiveError('File non ancora generato', 404)
  }
  if (method === 'PATCH' && job && !job[2]) return a.patch(jobId(job[1]), body)
  if (method === 'PUT' && path === '/api/settings') return a.saveSettings(body)
  throw new ArchiveError(LATER, 501)
}

function jobId(raw: string): number {
  const id = Number(raw)
  if (!Number.isSafeInteger(id) || id <= 0 || id >= 2 ** 48) throw new ArchiveError('id non valido')
  return id
}
