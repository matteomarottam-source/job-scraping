import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Prefs } from '@shared/types'
import { type Facts, type ScorePrefs, scoreFacts } from '@shared/score'
import { Archive, type DetailFile, type IndexFile, type IndexJob, type Source, normalizePrefs, toHex, toNumber } from './archive'
import { handle } from './backend'
import { MemoryKV } from './kv'

// Facts written by Python for the shared score cases: real postings and one change per rule.
const cases = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../../../tests/fixtures/score_cases.json'), 'utf-8')) as {
  prefs: Record<string, ScorePrefs>
  facts: Facts[]
}
const DEFAULTS: Prefs = {
  ...(cases.prefs.default as Prefs), agent: 'claude', cv_language: 'auto', search: { terms: [] },
}
const NOW = new Date('2026-12-18T10:00:00Z')
const hexOf = (i: number) => (0xa00000000000 + i).toString(16)

function makeIndex(n = cases.facts.length): IndexFile {
  const jobs: IndexJob[] = cases.facts.slice(0, n).map((facts, i) => ({
    id: hexOf(i), title: `Role ${i} ${facts.track}`, company: i % 2 ? 'Acme' : 'beta GmbH', source: 'greenhouse',
    location: i === 3 ? 'Zürich, Switzerland' : 'Berlin, Germany', postedAt: facts.posted_at || null,
    firstSeen: `2026-12-${String(10 + (i % 8)).padStart(2, '0')}T08:00:00Z`, hasDescription: !facts.desc_empty, facts,
  }))
  return {
    schema: 1, updated: '2026-12-18T02:00:00Z', count: jobs.length, sectors: {}, skills: [],
    tracks: { ai_eng: '', ai_product: '', data: '', product: '', swe: '', consulting: '', engineering: '', operations: '', finance: '' },
    languages: { en: '', it: '', pt: '', es: '', de: '', fr: '' }, defaults: DEFAULTS, jobs,
  }
}

class FakeSource implements Source {
  ix = makeIndex()
  detailCalls = 0
  async index() {
    return structuredClone(this.ix)
  }
  async detail(hex: string): Promise<DetailFile | null> {
    this.detailCalls++
    const j = this.ix.jobs.find((x) => x.id === hex)
    return j ? { id: hex, title: j.title, company: j.company, source: j.source, url: `https://jobs.example/${hex}`, applyUrl: '',
      locations: [j.location, 'Remote'], department: 'R&D', employmentType: '', description: `Text of ${j.title}` } : null
  }
}

let kv: MemoryKV
let src: FakeSource
let now: Date
let a: Archive
const fresh = () => new Archive(kv, src, () => now)
const q = (s = '') => new URLSearchParams(s)

beforeEach(() => {
  kv = new MemoryKV()
  src = new FakeSource()
  now = NOW
  a = fresh()
})

describe('ids', () => {
  it('turns the 12 hex digits of the export into an exact number and back', () => {
    for (const hex of ['000000000001', '00ff3edb1f49', 'e9c0ad83f2fb', 'ffffffffffff']) {
      expect(Number.isSafeInteger(toNumber(hex))).toBe(true)
      expect(toHex(toNumber(hex))).toBe(hex)
    }
  })
})

describe('the list', () => {
  it('scores every posting with scoreFacts and the saved preferences', async () => {
    const all = await a.jobs(q('status=all&limit=500&closed=1'))
    for (const item of all.items) {
      const facts = src.ix.jobs.find((j) => j.id === toHex(item.id))!.facts
      const want = scoreFacts(facts, DEFAULTS, '2026-12-18')
      expect([item.score, item.flags, item.tier, item.track]).toStrictEqual([want.score, want.flags, want.tier, want.track])
      expect(want.keep).toBe(true) // the ones below the threshold are not shown
    }
    const kept = src.ix.jobs.filter((j) => scoreFacts(j.facts, DEFAULTS, '2026-12-18').keep)
    expect(all.total).toBe(kept.length)
    expect(all.total).toBeLessThan(src.ix.jobs.length)
  })

  it('shows new postings by score, then by date, a page at a time', async () => {
    const page = await a.jobs(q())
    const scores = page.items.map((i) => i.score)
    expect(scores).toStrictEqual([...scores].sort((x, y) => y - x))
    const second = await a.jobs(q('limit=5&offset=5'))
    expect(second.items.map((i) => i.id)).toStrictEqual(page.items.slice(5, 10).map((i) => i.id))
    expect(second.total).toBe(page.total)
  })

  it('filters like the local server', async () => {
    const zurich = await a.jobs(q('q=zürich'))
    expect(zurich.items.map((i) => i.location)).toStrictEqual(['Zürich, Switzerland'])
    const acme = await a.jobs(q('q=ACME role'))
    expect(acme.items.every((i) => i.company === 'Acme')).toBe(true)
    const high = await a.jobs(q('min_score=90'))
    expect(high.items.every((i) => i.score >= 90)).toBe(true)
    const loved = await a.jobs(q('sector=passioni'))
    expect(loved.items.length).toBeGreaterThan(0)
    expect(loved.items.every((i) => DEFAULTS.sectors.love.includes(i.sector))).toBe(true)
    const byCompany = (await a.jobs(q('sort=company&limit=500'))).items.map((i) => i.company.toLowerCase())
    expect(byCompany).toStrictEqual([...byCompany].sort())
    await expect(a.jobs(q('sort=constructor'))).rejects.toThrow('ordinamento non valido')
    await expect(a.jobs(q('status=bogus'))).rejects.toThrow('stato non valido')
  })

  it('counts sectors for the same view', async () => {
    const counts = await a.sectors('new')
    const total = (await a.jobs(q('limit=500'))).total
    expect(counts.reduce((n, c) => n + c.count, 0)).toBe(total)
  })
})

describe('status and notes', () => {
  it('moves a posting, keeps its history and updates the counts', async () => {
    const [first] = (await a.jobs(q())).items
    const moved = await a.patch(first.id, { status: 'shortlisted' })
    expect(moved.status).toBe('shortlisted')
    expect(moved.events).toStrictEqual([{ status: 'shortlisted', at: '2026-12-18T10:00:00Z' }])
    expect((await a.patch(first.id, { status: 'shortlisted' })).events).toHaveLength(1) // same status: no new step
    await a.patch(first.id, { notes: 'Chiedere a Luca' })
    now = new Date('2026-12-19T09:00:00Z')
    await a.patch(first.id, { status: 'applied' })

    const o = await a.overview()
    expect(o.byStatus.applied).toBe(1)
    expect(o.byStatus.new).toBe((await a.jobs(q())).total)
    expect(o.appliedWeek).toBe(1)
    const job = await a.job(first.id)
    expect(job.notes).toBe('Chiedere a Luca')
    expect(job.statusAt).toBe('2026-12-19T09:00:00Z')
    expect((await a.jobs(q('status=applied&sort=updated'))).items.map((i) => i.id)).toStrictEqual([first.id])

    now = new Date('2026-12-27T09:00:00Z')
    expect((await fresh().overview()).appliedWeek).toBe(0) // more than a week ago
  })

  it('refuses what the server refuses', async () => {
    const [first] = (await a.jobs(q())).items
    await expect(a.patch(first.id, { status: 'hired' })).rejects.toThrow('stato non valido')
    await expect(a.patch(first.id, { notes: 'x'.repeat(20_001) })).rejects.toThrow('Note troppo lunghe')
    await expect(a.job(1)).rejects.toThrow('Nessuna offerta con id 1')
  })

  it('keeps an application after the company closes the posting', async () => {
    const [first] = (await a.jobs(q())).items
    await a.job(first.id)
    await a.patch(first.id, { status: 'applied', notes: 'inviata' })
    src.ix.jobs = src.ix.jobs.filter((j) => j.id !== toHex(first.id)) // gone from tonight's files
    const b = fresh()
    const [kept] = (await b.jobs(q('status=applied'))).items
    expect(kept).toMatchObject({ id: first.id, active: false, title: first.title, score: first.score })
    const detail = await b.job(first.id)
    expect(detail).toMatchObject({ description: `Text of ${first.title}`, notes: 'inviata', active: false })
    expect((await b.overview()).byStatus.applied).toBe(1)
  })

  it('reads the posting text only when it is opened', async () => {
    await a.jobs(q('limit=500'))
    await a.overview()
    expect(src.detailCalls).toBe(0)
    const [first] = (await a.jobs(q())).items
    expect((await a.job(first.id)).locations).toStrictEqual([first.location, 'Remote'])
    expect(src.detailCalls).toBe(1)
  })
})

describe('settings', () => {
  it('starts from the defaults and rescoring follows what you save', async () => {
    const s = await a.settings()
    expect(s.savedByUser).toBe(false)
    expect(s.prefs).toStrictEqual(DEFAULTS)
    const before = (await a.jobs(q('limit=500'))).items
    const saved = await a.saveSettings({ prefs: { ...s.prefs, roles: ['engineering', 'consulting'], levels: ['internship'] } })
    expect(saved.savedByUser).toBe(true)
    const after = (await a.jobs(q('limit=500'))).items
    expect(after).not.toStrictEqual(before)
    for (const item of after) {
      const facts = src.ix.jobs.find((j) => j.id === toHex(item.id))!.facts
      expect(item.score).toBe(scoreFacts(facts, saved.prefs, '2026-12-18').score)
    }
  })

  it('cleans what it saves, as prefs.from_dict does', async () => {
    await expect(a.saveSettings({ prefs: { roles: [] } })).rejects.toThrow('Scegli almeno un ruolo')
    await expect(a.saveSettings({ prefs: [] })).rejects.toThrow('Preferenze non valide')
    const p = normalizePrefs({
      roles: ['swe', 'astronaut', 'swe'], levels: [], languages: ['de', 'xx'], skills: ['Python', ' SQL ', 3],
      countries: { first: ['fr', ' nl '], also: ['us', 'FR'], favorites: ['nl', 'jp'], home: 'de' }, start_year: '2027',
      enrolled: 'yes', agent: 'other',
    }, DEFAULTS, makeIndex(0))
    expect(p).toMatchObject({
      roles: ['swe'], levels: DEFAULTS.levels, languages: ['de'], skills: ['python', 'sql'],
      // the old second list joins the first; a favourite must be one of the chosen countries
      countries: { first: ['FR', 'NL', 'US'], favorites: ['NL'], home: 'DE' }, start_year: DEFAULTS.start_year,
      enrolled: DEFAULTS.enrolled, agent: 'claude',
    })
  })
})

describe('export and import', () => {
  async function someData() {
    const [x, y] = (await a.jobs(q())).items
    await a.patch(x.id, { status: 'applied', notes: 'note' })
    await a.patch(y.id, { status: 'ignored' })
    await a.saveSettings({ prefs: { ...DEFAULTS, languages: ['en', 'de'] } })
    return [x, y]
  }

  it('gives back the same archive in another browser', async () => {
    const [x] = await someData()
    const file = JSON.stringify(await a.exportData())
    const other = new Archive(new MemoryKV(), src, () => now)
    expect(await other.importData(file)).toStrictEqual({ jobs: 2, prefs: true })
    expect(await other.overview()).toStrictEqual(await a.overview())
    expect(await other.job(x.id)).toStrictEqual(await a.job(x.id))
    expect((await other.settings()).prefs.languages).toStrictEqual(['en', 'de'])
  })

  it('replaces what was there', async () => {
    const file = JSON.stringify(await a.exportData()) // empty archive
    await someData()
    expect(await a.importData(file)).toStrictEqual({ jobs: 0, prefs: false })
    expect((await a.overview()).byStatus.applied).toBe(0)
    expect((await a.settings()).savedByUser).toBe(false)
  })

  it('rejects a bad file and leaves the archive as it was', async () => {
    const [x] = await someData()
    const good = await a.exportData()
    const hex = toHex(x.id)
    const broken: [string, unknown][] = [
      ['not json', '{'],
      ['another app', { ...good, app: 'other' }],
      ['newer version', { ...good, schema: 2 }],
      ['unknown status', { ...good, jobs: { [hex]: { ...good.jobs[hex], status: 'hired' } } }],
      ['bad id', { ...good, jobs: { '../../etc': good.jobs[hex] } }],
      ['bad date', { ...good, jobs: { [hex]: { ...good.jobs[hex], events: [{ status: 'applied', at: 'ieri' }] } } }],
      ['bad copy', { ...good, jobs: { [hex]: { ...good.jobs[hex], saved: { job: { ...good.jobs[hex].saved!.job, facts: { level: 'boss' } }, detail: null } } } }],
      ['copy of another posting', { ...good, jobs: { [hex]: { ...good.jobs[hex], saved: { ...good.jobs[hex].saved!, job: { ...good.jobs[hex].saved!.job, id: 'aaaaaaaaaaaa' } } } } }],
    ]
    const before = await a.exportData()
    for (const [what, content] of broken) {
      const text = typeof content === 'string' ? content : JSON.stringify(content)
      await expect(a.importData(text), what).rejects.toThrow(/file|archivio|versione/i)
    }
    expect(await a.exportData()).toStrictEqual(before)
  })
})

describe('requests from the pages', () => {
  it('answers the local API addresses', async () => {
    const list = (await handle('/api/jobs?status=new&limit=3', undefined, a)) as { items: { id: number }[] }
    expect(list.items).toHaveLength(3)
    const id = list.items[0].id
    expect(await handle(`/api/jobs/${id}`, undefined, a)).toMatchObject({ id })
    expect(await handle(`/api/jobs/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'shortlisted' }) }, a))
      .toMatchObject({ status: 'shortlisted' })
    expect(await handle('/api/tasks', undefined, a)).toStrictEqual([])
    expect(await handle('/api/profile', undefined, a)).toMatchObject({ hasMaster: false })
  })

  it('says clearly what is not online yet', async () => {
    await expect(handle('/api/collect', { method: 'POST', body: '{}' }, a)).rejects.toThrow('arriva più avanti')
    await expect(handle('/api/jobs/5/tailor', { method: 'POST' }, a)).rejects.toThrow('arriva più avanti')
    await expect(handle('/api/jobs/5/text/report', undefined, a)).rejects.toThrow('File non ancora generato')
    await expect(handle(`/api/jobs/${2 ** 48}`, undefined, a)).rejects.toThrow('id non valido')
  })
})
