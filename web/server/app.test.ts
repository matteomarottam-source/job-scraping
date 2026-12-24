import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type PrefsDump, createApp } from './app.ts'
import { agentCommand, agentPrompt } from './agents.ts'
import { resolveHome } from './home.ts'
import { splitSections, unwrap } from './sections.ts'
import { TaskRunner, describeEvent } from './tasks.ts'

let root: string
const H = { 'x-jobhunt': '1', 'content-type': 'application/json' }

function setup(extra: Partial<Parameters<typeof createApp>[0]> = {}) {
  const made = createApp({ root, agentAvailable: () => false, openFolder: () => {}, ...extra })
  const ins = made.db.prepare(`INSERT INTO jobs (source, source_id, company, title, url, locations, countries, tier,
    description, level, track, score, keep, reasons, flags, status, first_seen, last_seen, active)
    VALUES ('greenhouse', ?, ?, ?, 'https://x', ?, ?, ?, ?, ?, ?, ?, 1, '["+30 tirocinio"]', '[]', ?, ?, ?, ?)`)
  ins.run('1', 'Acme', 'AI Engineer Intern', '["Berlin"]', '["DE"]', 'A', 'desc', 'internship', 'ai_eng', 90, 'new', '2026-12-01', '2026-12-01', 1)
  ins.run('2', 'Beta', 'Data Analyst', '["Paris"]', '["FR"]', 'A', '', 'graduate', 'data', 60, 'new', '2026-12-02', '2026-12-02', 1)
  ins.run('3', 'Gamma', 'ML Intern', '["Oslo"]', '["NO"]', 'B', 'desc', 'internship', 'ai_eng', 75, 'applied', '2026-12-03', '2026-12-03', 1)
  ins.run('4', 'Old', 'Closed role', '["Rome"]', '["IT"]', 'IT', 'desc', 'internship', 'ai_eng', 99, 'new', '2026-12-03', '2026-12-03', 0)
  return made
}

const writeMaster = () => {
  fs.mkdirSync(path.join(root, 'cv', 'master'), { recursive: true })
  fs.writeFileSync(path.join(root, 'cv', 'master', 'master_profile.yaml'), 'personal: {}\n')
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-'))
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe('api', () => {
  it('lists and filters jobs', async () => {
    const { app } = setup()
    const all = await (await app.request('http://localhost/api/jobs?status=new')).json()
    expect(all.total).toBe(2) // closed posting hidden
    expect(all.items[0].company).toBe('Acme')
    const q = await (await app.request('http://localhost/api/jobs?status=all&q=oslo')).json()
    expect(q.items.map((j: any) => j.company)).toEqual(['Gamma'])
    const min = await (await app.request('http://localhost/api/jobs?status=new,applied&min_score=70')).json()
    expect(min.total).toBe(2)
    expect((await app.request('http://localhost/api/jobs?sort=evil')).status).toBe(400)
    expect((await app.request('http://localhost/api/jobs?status=drop')).status).toBe(400)
  })

  it('keeps applications whose ad was taken down or fell below the threshold', async () => {
    const { app, db } = setup()
    // Gamma (applied): the company closed the ad and new preferences dropped its score; Beta (new) dropped too
    db.exec('UPDATE jobs SET active=0, keep=0 WHERE id=3; UPDATE jobs SET keep=0 WHERE id=2')
    const applied = await (await app.request('http://localhost/api/jobs?status=applied')).json()
    expect(applied.items.map((j: any) => [j.id, j.active])).toEqual([[3, false]])
    const fresh = await (await app.request('http://localhost/api/jobs?status=new')).json()
    expect(fresh.items.map((j: any) => j.id)).toEqual([1]) // untouched: closed or below threshold stay hidden
    const withClosed = await (await app.request('http://localhost/api/jobs?status=new&closed=1')).json()
    expect(withClosed.items.map((j: any) => j.id).sort()).toEqual([1, 4])
    const ov = await (await app.request('http://localhost/api/overview')).json()
    expect(ov.byStatus).toMatchObject({ new: 1, applied: 1 })
    const sectors = await (await app.request('http://localhost/api/sectors?status=applied')).json()
    expect(sectors).toEqual([{ sector: 'other', count: 1 }])
  })

  it('filters by sector, with "passioni" = the ones the user loves', async () => {
    const { app, db } = setup()
    fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ sectors: { love: ['sports', 'music', 'film'] } }))
    db.exec("UPDATE jobs SET sector='sports' WHERE id=1; UPDATE jobs SET sector='film' WHERE id=3; UPDATE jobs SET sector='finance' WHERE id=2")
    const passion = await (await app.request('http://localhost/api/jobs?status=all&sector=passioni')).json()
    expect(passion.items.map((j: any) => j.id).sort()).toEqual([1, 3])
    expect(passion.items.find((j: any) => j.id === 1).sector).toBe('sports')
    const film = await (await app.request('http://localhost/api/jobs?status=all&sector=film')).json()
    expect(film.items.map((j: any) => j.id)).toEqual([3])
    // job 4 has no sector yet: it counts as "other"; it is closed, so only "all" + closed would list it
    const counts = await (await app.request('http://localhost/api/sectors?status=all')).json()
    expect(counts.sort((a: any, b: any) => a.sector.localeCompare(b.sector)))
      .toEqual([{ sector: 'film', count: 1 }, { sector: 'finance', count: 1 }, { sector: 'sports', count: 1 }])
    const fresh = await (await app.request('http://localhost/api/sectors')).json()
    expect(fresh).toEqual(expect.arrayContaining([{ sector: 'sports', count: 1 }, { sector: 'finance', count: 1 }]))
    expect((await app.request('http://localhost/api/sectors?status=nope')).status).toBe(400)
  })

  it('changes status, logs events and counts the week', async () => {
    const { app } = setup()
    const res = await app.request('http://localhost/api/jobs/1', { method: 'PATCH', headers: H, body: JSON.stringify({ status: 'applied', notes: 'ok' }) })
    const job = await res.json()
    expect(job.status).toBe('applied')
    expect(job.notes).toBe('ok')
    expect(job.events).toHaveLength(1)
    const ov = await (await app.request('http://localhost/api/overview')).json()
    expect(ov.appliedWeek).toBe(1)
    expect(ov.byStatus.applied).toBe(2)
    expect(ov.top.map((j: any) => j.id)).toEqual([2])
    const bad = await app.request('http://localhost/api/jobs/1', { method: 'PATCH', headers: H, body: JSON.stringify({ status: 'nope' }) })
    expect(bad.status).toBe(400)
  })

  it('refuses foreign hosts and writes without the header', async () => {
    const { app } = setup()
    expect((await app.request('http://evil.com/api/jobs')).status).toBe(403)
    expect((await app.request('http://jobhunt.localhost:8765/api/jobs')).status).toBe(200) // the name the browser shows
    expect((await app.request('http://other.localhost/api/jobs')).status).toBe(403)
    const res = await app.request('http://localhost/api/jobs/1', { method: 'PATCH', body: JSON.stringify({ status: 'ignored' }) })
    expect(res.status).toBe(403)
    expect((await app.request('http://localhost/api/collect', { method: 'POST' })).status).toBe(403)
  })

  it('serves package files and blocks traversal', async () => {
    const { app } = setup()
    const dir = path.join(root, 'output', 'candidature', '1_Acme_AI')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'answers.md'), '# A\n\n## Why us?\nBecause\nyou are great.\n> nota\n')
    fs.writeFileSync(path.join(dir, 'Me_CV.pdf'), '%PDF-1.4')
    const job = await (await app.request('http://localhost/api/jobs/1')).json()
    expect(job.package.files).toEqual({ cv: 'Me_CV.pdf', answers: 'answers.md' })
    expect(job.hasPackage).toBe(true)
    const t = await (await app.request('http://localhost/api/jobs/1/text/answers')).json()
    expect(t.sections).toEqual([{ title: 'Why us?', text: 'Because you are great.', note: 'nota' }])
    const pdf = await app.request('http://localhost/api/jobs/1/pdf/cv')
    expect(pdf.headers.get('content-type')).toBe('application/pdf')
    expect((await app.request('http://localhost/api/jobs/1/text/..%2F..%2Fsecret')).status).toBe(404)
    expect((await app.request('http://localhost/api/jobs/1/pdf/report')).status).toBe(404)
    expect((await app.request('http://localhost/api/jobs/2/text/report')).status).toBe(404)
  })

  it('saves a pasted description through the CLI', async () => {
    const calls: [number, string][] = []
    const { app } = setup({ describe: async (id, text) => void calls.push([id, text]) })
    const short = await app.request('http://localhost/api/jobs/2/description', { method: 'PUT', headers: H, body: JSON.stringify({ text: 'corto' }) })
    expect(short.status).toBe(400)
    const text = 'x'.repeat(100)
    const ok = await app.request('http://localhost/api/jobs/2/description', { method: 'PUT', headers: H, body: JSON.stringify({ text }) })
    expect(ok.status).toBe(200)
    expect(calls).toEqual([[2, text]])
  })

  it('refuses /tailor without description or claude', async () => {
    const { app } = setup()
    const noDesc = await app.request('http://localhost/api/jobs/2/tailor', { method: 'POST', headers: H })
    expect(noDesc.status).toBe(400)
    expect((await noDesc.json()).error).toMatch(/testo dell'annuncio/)
    const noClaude = await app.request('http://localhost/api/jobs/1/tailor', { method: 'POST', headers: H })
    expect((await noClaude.json()).error).toMatch(/Claude Code non trovato/)
  })
})

describe('automatic packages', () => {
  it('prepares accepted offers one after another, and drops the ones taken back', async () => {
    const started: number[] = []
    const runner = new TaskRunner(root, {
      collect: () => ({ cmd: process.execPath, args: ['-e', ''], json: false }),
      tailor: (id) => {
        started.push(id)
        return { cmd: process.execPath, args: ['-e', 'setTimeout(() => {}, 300)'], json: false }
      },
    })
    const { app, db } = setup({ runner, agentAvailable: () => true })
    writeMaster()
    db.prepare("INSERT INTO jobs (source, source_id, company, title, description, status, keep, score, first_seen, last_seen) VALUES ('x', '5', 'Delta', 'AI Intern', 'desc', 'new', 1, 80, '2026-12-04', '2026-12-04')").run()
    const move = (id: number, status: string) =>
      app.request(`http://localhost/api/jobs/${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ status }) })
    const state = async () => (await app.request('http://localhost/api/tailor/queue')).json()

    await move(1, 'shortlisted')
    await move(2, 'shortlisted') // no posting text: never queued
    await move(3, 'shortlisted')
    await move(5, 'shortlisted')
    expect(await state()).toEqual({ running: 1, queue: [3, 5], unprepared: 0 })

    await move(5, 'new') // taken back before its turn
    expect((await state()).queue).toEqual([3])
    await new Promise((r) => setTimeout(r, 1500))
    expect(started).toEqual([1, 3])
    expect(await state()).toEqual({ running: null, queue: [], unprepared: 2 })

    const all = await (await app.request('http://localhost/api/tailor/all', { method: 'POST', headers: H })).json()
    expect(all.running).toBe(1)
    expect(all.queue).toEqual([3])
    runner.cancel('tailor', 1)
    await move(3, 'applied')
    await new Promise((r) => setTimeout(r, 300))
    expect(started).toEqual([1, 3, 1])
  })
})

describe('tasks', () => {
  it('runs a command and records its output', async () => {
    const runner = new TaskRunner(root, {
      collect: () => ({ cmd: process.execPath, args: ['-e', 'console.log("uno"); console.log("due")'], json: false }),
      tailor: () => ({ cmd: 'definitely-not-a-binary', args: [], json: true }),
    })
    const t = runner.startCollect()
    const f = runner.startTailor(5)
    await new Promise((r) => setTimeout(r, 800))
    expect(t.status).toBe('done')
    expect(t.lines).toEqual(['uno', 'due'])
    expect(f.status).toBe('failed')
    expect(f.lines[0]).toMatch(/Comando non trovato/)
  })

  it('describes claude stream events', () => {
    expect(describeEvent('{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"a.md"}}]}}'))
      .toEqual(['→ Read: a.md'])
    expect(describeEvent('{"type":"result","is_error":false,"num_turns":3}')).toEqual(['✓ Finito', '3 passaggi'])
    expect(describeEvent('plain')).toEqual(['plain'])
  })
})

describe('sections', () => {
  it('joins wrapped lines and keeps lists', () => {
    expect(unwrap(['first line', 'continues', '', '- item one', '  more', '- item two'])).toBe(
      'first line continues\n\n- item one more\n- item two')
    expect(splitSections('intro\n## A\ntext\n## B\n> only a note\n')).toEqual([
      { title: 'A', text: 'text', note: '' },
      { title: 'B', text: '', note: 'only a note' },
    ])
  })
})

const DUMP: PrefsDump = {
  prefs: {
    agent: 'claude', roles: ['ai_eng'], custom_roles: [], levels: ['internship'], experience_years: 0, contracts: [],
    hours: [], nights_ok: true, places: [], remote_ok: true, countries: { first: ['DE'], favorites: [], home: 'IT' },
    languages: ['en', 'it'], cv_language: 'auto', sectors: { love: ['music'], like: [] }, skills: ['python'], start_year: 2027,
    duration_months: 6, enrolled: false, search: { terms: [] },
  },
  saved_by_user: false, tracks: { ai_eng: 'AI' }, languages: { en: 'english' },
}

describe('settings and profile', () => {
  it('saves preferences, switches agent and rescores', async () => {
    const started: string[] = []
    const fake = (kind: string) => () => {
      started.push(kind)
      return { cmd: process.execPath, args: ['-e', ''], json: false }
    }
    const runner = new TaskRunner(root, { collect: fake('collect'), tailor: fake('tailor'), rescore: fake('rescore'), onboard: fake('onboard') })
    const { app } = setup({ runner, agentAvailable: (id) => id === 'codex', loadPrefs: async () => DUMP })
    const s = await (await app.request('http://localhost/api/settings')).json()
    expect(s.agents.map((a: { id: string; installed: boolean }) => [a.id, a.installed]))
      .toEqual([['claude', false], ['codex', true], ['gemini', false]])

    // nothing is collected with preferences the user has not checked (they are someone else's defaults)
    const early = await app.request('http://localhost/api/collect', { method: 'POST', headers: H })
    expect(early.status).toBe(409)
    expect((await early.json()).error).toMatch(/Impostazioni/)

    const bad = await app.request('http://localhost/api/settings', { method: 'PUT', headers: H, body: JSON.stringify({ prefs: { agent: 'gpt' } }) })
    expect(bad.status).toBe(400)
    const put = await app.request('http://localhost/api/settings', {
      method: 'PUT', headers: H, body: JSON.stringify({ prefs: { agent: 'codex', sectors: { love: ['music'], like: [] } } }),
    })
    expect(put.status).toBe(200)
    const saved = JSON.parse(fs.readFileSync(path.join(root, 'settings.json'), 'utf8'))
    expect(saved).toMatchObject({ agent: 'codex', saved_by_user: true })
    expect(started).toEqual(['rescore'])
    expect((await app.request('http://localhost/api/collect', { method: 'POST', headers: H })).status).toBe(200)

    // the overview names the chosen agent; "passioni" now means the sectors the user loves
    const ov = await (await app.request('http://localhost/api/overview')).json()
    expect(ov.agent).toMatchObject({ id: 'codex', short: 'Codex', installed: true })
    expect(ov.profileReady).toBe(false)
    const tailor = await app.request('http://localhost/api/jobs/1/tailor', { method: 'POST', headers: H })
    expect((await tailor.json()).error).toMatch(/profilo/)
    await new Promise((r) => setTimeout(r, 300)) // let the rescore end before the folder goes
  })

  it('builds the profile from an uploaded CV, then asks and takes answers', async () => {
    const runs: string[] = []
    const markers: unknown[] = []
    const runner = new TaskRunner(root, {
      collect: () => ({ cmd: process.execPath, args: ['-e', ''], json: false }),
      tailor: () => ({ cmd: process.execPath, args: ['-e', ''], json: false }),
      rescore: () => {
        runs.push('rescore')
        return { cmd: process.execPath, args: ['-e', ''], json: false }
      },
      onboard: () => {
        runs.push('onboard')
        const marker = path.join(root, 'onboarding', 'cv_aggiornato.json')
        markers.push(fs.existsSync(marker) ? JSON.parse(fs.readFileSync(marker, 'utf8')) : null)
        // what the agent writes: the profile, the proposed preferences and its questions
        const script = `const fs=require('fs');const p=require('path');const r=${JSON.stringify(root)};
          fs.mkdirSync(p.join(r,'cv','master'),{recursive:true});
          fs.writeFileSync(p.join(r,'cv','master','master_profile.yaml'),'personal: {}');
          fs.writeFileSync(p.join(r,'onboarding','proposta_preferenze.json'),JSON.stringify({roles:['consulting'],agent:'gemini'}));
          fs.writeFileSync(p.join(r,'onboarding','questions.json'),JSON.stringify([{id:'a',question:'Quando ti laurei?'}]));`
        return { cmd: process.execPath, args: ['-e', script], json: false }
      },
    })
    const { app } = setup({
      runner, agentAvailable: () => true, loadPrefs: async () => DUMP,
      extractCv: async (_file, out) => fs.writeFileSync(out, 'cv text'),
    })
    const empty = await app.request('http://localhost/api/profile/onboard', { method: 'POST', headers: H })
    expect((await empty.json()).error).toMatch(/CV/)

    const form = new FormData()
    form.append('file', new File(['%PDF-1.4'], 'Il mio CV.exe'))
    const wrong = await app.request('http://localhost/api/profile/cv', { method: 'POST', headers: { 'x-jobhunt': '1' }, body: form })
    expect(wrong.status).toBe(400)

    const ok = new FormData()
    ok.append('file', new File(['%PDF-1.4'], 'Il mio CV.pdf'))
    const up = await (await app.request('http://localhost/api/profile/cv', { method: 'POST', headers: { 'x-jobhunt': '1' }, body: ok })).json()
    expect(up.running).toBe(true)
    expect(up.cvFile).toMatch(/^cv_\d{4}-\d{2}-\d{2}\.pdf$/)
    await new Promise((r) => setTimeout(r, 800))

    const state = await (await app.request('http://localhost/api/profile')).json()
    expect(state).toMatchObject({ hasMaster: true, running: false, questions: [{ id: 'a', question: 'Quando ti laurei?', hint: '' }] })
    // proposed preferences applied (never the agent), then a rescore
    expect(JSON.parse(fs.readFileSync(path.join(root, 'settings.json'), 'utf8')))
      .toEqual({ roles: ['consulting'], sectors: { love: [], like: [] } })
    expect(runs).toEqual(['onboard', 'rescore'])

    const none = await app.request('http://localhost/api/profile/answers', { method: 'POST', headers: H, body: JSON.stringify({ answers: { a: ' ' } }) })
    expect(none.status).toBe(400)
    const ans = await app.request('http://localhost/api/profile/answers', {
      method: 'POST', headers: H, body: JSON.stringify({ answers: { a: 'Marzo 2027' } }),
    })
    expect(ans.status).toBe(200)
    expect(fs.readFileSync(path.join(root, 'onboarding', 'answers.md'), 'utf8')).toContain('## Quando ti laurei?\n\nMarzo 2027')
    expect(runs.at(-1)).toBe('onboard')
    await new Promise((r) => setTimeout(r, 500))

    // a newer CV on top of an existing profile: marked as an update, the old questions go,
    // and the marker is gone once the round has finished
    fs.writeFileSync(path.join(root, 'onboarding', 'questions.json'), JSON.stringify([{ id: 'old', question: 'Vecchia?' }]))
    const newer = new FormData()
    newer.append('file', new File(['%PDF-1.4'], 'CV 2026.pdf'))
    await app.request('http://localhost/api/profile/cv', { method: 'POST', headers: { 'x-jobhunt': '1' }, body: newer })
    expect(markers[0]).toBeNull() // the first CV builds the profile from scratch
    expect(markers.at(-1)).toMatchObject({ file: expect.stringMatching(/^cv_.*\.pdf$/) })
    await new Promise((r) => setTimeout(r, 800))
    expect(fs.existsSync(path.join(root, 'onboarding', 'cv_aggiornato.json'))).toBe(false)

    // someone else's CV: start over, everything archived and nothing deleted
    const reset = await (await app.request('http://localhost/api/profile/reset', { method: 'POST', headers: H })).json()
    expect(reset).toMatchObject({ hasMaster: false, cvFile: null, questions: [], answered: 0, running: false, lastFailed: false })
    const arch = path.join(root, reset.archived)
    expect(reset.archived).toMatch(/^archivio[/\\]profilo_\d{8}_\d{6}$/)
    expect(fs.existsSync(path.join(arch, 'cv', 'master', 'master_profile.yaml'))).toBe(true)
    expect(fs.readFileSync(path.join(arch, 'onboarding', 'answers.md'), 'utf8')).toContain('Marzo 2027')
    expect(fs.readdirSync(path.join(arch, 'cv', 'originali')).length).toBeGreaterThan(0)
    // preferences only the agent had proposed go too (archived)
    expect(JSON.parse(fs.readFileSync(path.join(root, 'settings.json'), 'utf8'))).toEqual({})
    expect(JSON.parse(fs.readFileSync(path.join(arch, 'settings.json'), 'utf8'))).toMatchObject({ roles: ['consulting'] })
    await new Promise((r) => setTimeout(r, 300))
  })

  it('keeps the preferences the user saved when starting over', async () => {
    const runner = new TaskRunner(root, {
      collect: () => ({ cmd: process.execPath, args: ['-e', ''], json: false }),
      tailor: () => ({ cmd: process.execPath, args: ['-e', ''], json: false }),
      rescore: () => ({ cmd: process.execPath, args: ['-e', ''], json: false }),
      onboard: () => ({ cmd: process.execPath, args: ['-e', 'setTimeout(()=>{},2000)'], json: false }),
    })
    const { app } = setup({ runner, agentAvailable: () => true, loadPrefs: async () => DUMP })
    fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ agent: 'codex', roles: ['data'], saved_by_user: true }))
    fs.mkdirSync(path.join(root, 'onboarding'), { recursive: true })
    fs.writeFileSync(path.join(root, 'onboarding', 'cv.txt'), 'cv')
    await app.request('http://localhost/api/profile/onboard', { method: 'POST', headers: H })
    const busy = await app.request('http://localhost/api/profile/reset', { method: 'POST', headers: H })
    expect(busy.status).toBe(409)
    await new Promise((r) => setTimeout(r, 2300))
    const ok = await app.request('http://localhost/api/profile/reset', { method: 'POST', headers: H })
    expect(ok.status).toBe(200)
    expect(JSON.parse(fs.readFileSync(path.join(root, 'settings.json'), 'utf8'))).toMatchObject({ roles: ['data'], saved_by_user: true })
    await new Promise((r) => setTimeout(r, 300))
  })
})

describe('agents', () => {
  it('starts each CLI its own way, with access to the data folder', () => {
    const where = { app: '/app', home: '/data' }
    const claude = agentCommand('claude', 'tailor', '7', where)
    expect(claude.cmd).toBe('claude')
    expect(claude.json).toBe(true)
    expect(claude.args).toEqual(expect.arrayContaining(['--add-dir', '/data', '--allowedTools']))
    expect(claude.args[1]).toMatch(/^\/tailor 7/)
    const codex = agentCommand('codex', 'onboard', '', where)
    expect(codex.args.slice(0, 5)).toEqual(['exec', '--sandbox', 'workspace-write', '-c', 'approval_policy="never"'])
    expect(codex.args).not.toContain('--full-auto')
    expect(codex.args).toEqual(expect.arrayContaining(['--add-dir', '/data']))
    expect(agentPrompt('gemini', 'tailor', '7')).toMatch(/\.claude\/skills\/tailor\/SKILL\.md.*argomenti: 7/)
    expect(agentCommand('gemini', 'tailor', '7', { app: '/app', home: '/app' }).args).not.toContain('--include-directories')
  })

  it('finds the data folder', () => {
    expect(resolveHome(root, { JOBHUNT_HOME: '/tmp/x' })).toBe('/tmp/x')
    expect(resolveHome(root, {})).toBe(path.join(os.homedir(), 'jobhunt-data'))
    writeMaster()
    expect(resolveHome(root, {})).toBe(root)
  })
})
