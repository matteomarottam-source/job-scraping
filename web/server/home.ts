// The user's data folder (HOME): settings, profile, interview. Same rule as src/jobhunt/paths.py:
// $JOBHUNT_HOME, else the repository when it already holds data (the original setup), else ~/jobhunt-data.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ProfileQuestion } from '../shared/types.ts'
import { AGENT_IDS, type AgentId } from './agents.ts'

export function resolveHome(app: string, env = process.env): string {
  const own = env.JOBHUNT_HOME?.trim()
  if (own) return path.resolve(own.replace(/^~(?=$|[/\\])/, os.homedir()))
  if (fs.existsSync(path.join(app, 'cv', 'master', 'master_profile.yaml')) || fs.existsSync(path.join(app, 'data', 'jobs.db'))) {
    return app
  }
  return path.join(os.homedir(), 'jobhunt-data')
}

export class Home {
  constructor(readonly dir: string) {}

  file(...parts: string[]) {
    return path.join(this.dir, ...parts)
  }

  /** settings.json as written (the Python side fills in the defaults). */
  readSettings(): Record<string, unknown> {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file('settings.json'), 'utf8'))
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
    } catch {
      return {}
    }
  }

  writeSettings(value: Record<string, unknown>) {
    fs.mkdirSync(this.dir, { recursive: true })
    const tmp = this.file('settings.json.tmp')
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n')
    fs.renameSync(tmp, this.file('settings.json'))
  }

  agent(): AgentId {
    const a = this.readSettings().agent
    return (AGENT_IDS as readonly unknown[]).includes(a) ? (a as AgentId) : 'claude'
  }

  hasMaster() {
    return fs.existsSync(this.file('cv', 'master', 'master_profile.yaml'))
  }

  /** The most recent CV the user uploaded. */
  cvFile(): string | null {
    const dir = this.file('cv', 'originali')
    if (!fs.existsSync(dir)) return null
    const files = fs.readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isFile() && /\.(pdf|tex|txt|md)$/i.test(d.name))
      .map((d) => ({ name: d.name, t: fs.statSync(path.join(dir, d.name)).mtimeMs }))
      .sort((a, b) => b.t - a.t)
    return files[0]?.name ?? null
  }

  questions(): ProfileQuestion[] {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file('onboarding', 'questions.json'), 'utf8'))
      if (!Array.isArray(raw)) return []
      return raw
        .filter((q) => q && typeof q.question === 'string' && q.question.trim())
        .slice(0, 12)
        .map((q, i) => ({ id: String(q.id ?? `q${i + 1}`), question: String(q.question), hint: q.hint ? String(q.hint) : '' }))
    } catch {
      return []
    }
  }

  /** Saves the answers to the interview (appended, so later rounds see the earlier ones too). */
  saveAnswers(answers: { question: string; answer: string }[]) {
    const dir = this.file('onboarding')
    fs.mkdirSync(dir, { recursive: true })
    const day = new Date().toISOString().slice(0, 10)
    const text = answers.map((a) => `## ${a.question}\n\n${a.answer.trim()}\n`).join('\n')
    fs.appendFileSync(path.join(dir, 'answers.md'), `\n<!-- risposte del ${day} -->\n\n${text}`)
    fs.rmSync(path.join(dir, 'questions.json'), { force: true }) // answered: the next round writes new ones
  }

  /**
   * A new CV replaces the one the profile was built from: the next onboarding round reads this marker
   * and lets the new CV win over the old facts (see the onboard skill). Gone once a round has finished.
   */
  markCvUpdate(file: string) {
    fs.mkdirSync(this.file('onboarding'), { recursive: true })
    const day = new Date().toISOString().slice(0, 10)
    fs.writeFileSync(this.file('onboarding', 'cv_aggiornato.json'), JSON.stringify({ date: day, file }, null, 2) + '\n')
    fs.rmSync(this.file('onboarding', 'questions.json'), { force: true }) // they were about the old CV
  }

  clearCvUpdate() {
    fs.rmSync(this.file('onboarding', 'cv_aggiornato.json'), { force: true })
  }

  /**
   * Start over (e.g. someone else's CV was uploaded): the profile, the uploaded CVs, the interview and
   * the base CV move to HOME/archivio/profilo_<time>/, nothing is deleted. Preferences only the agent
   * proposed go too; the ones the user saved stay. Returns the archive folder, relative to HOME.
   */
  resetProfile(): string {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15)
    const rel = path.join('archivio', `profilo_${stamp}`)
    const dest = this.file(rel)
    const move = (...parts: string[]) => {
      const from = this.file(...parts)
      if (!fs.existsSync(from)) return
      const to = path.join(dest, ...parts)
      fs.mkdirSync(path.dirname(to), { recursive: true })
      fs.renameSync(from, to)
    }
    move('cv', 'master')
    move('cv', 'originali')
    move('onboarding')
    move('output', 'base')
    const settings = this.readSettings()
    if (Object.keys(settings).length && !settings.saved_by_user) {
      fs.mkdirSync(dest, { recursive: true })
      fs.copyFileSync(this.file('settings.json'), path.join(dest, 'settings.json'))
      this.writeSettings(settings.agent ? { agent: settings.agent } : {})
    }
    return rel
  }

  answeredCount(): number {
    try {
      return (fs.readFileSync(this.file('onboarding', 'answers.md'), 'utf8').match(/^## /gm) ?? []).length
    } catch {
      return 0
    }
  }

  /**
   * After an interview round: the preferences the agent proposed become the settings, unless the user
   * has already saved their own from the Settings page. Returns whether anything changed.
   */
  applyProposedPrefs(): boolean {
    const file = this.file('onboarding', 'proposta_preferenze.json')
    let proposal: unknown
    try {
      proposal = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      return false
    }
    const current = this.readSettings()
    if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal) || current.saved_by_user) return false
    const { agent: _ignored, saved_by_user: _also, ...rest } = proposal as Record<string, unknown>
    // the defaults are the original user's passions: someone else starts with none until they say so
    rest.sectors ??= current.sectors ?? { love: [], like: [] }
    this.writeSettings({ ...current, ...rest })
    return true
  }
}
