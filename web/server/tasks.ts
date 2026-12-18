// Background jobs started from the app: a collection or rescore run (Python), or an agent CLI preparing
// a package (/tailor) or the profile (/onboard). One child process each; output is kept in memory and
// in HOME/data/tasks/<id>.log so the page can follow it.

import fs from 'node:fs'
import path from 'node:path'
import { type Command, type Commands, makeCommands, spawnPortable } from './agents.ts'

export type { Command } from './agents.ts'
export type TaskKind = 'collect' | 'tailor' | 'onboard' | 'rescore'
export type TaskStatus = 'running' | 'done' | 'failed'

export interface Task {
  id: string
  kind: TaskKind
  label: string
  jobId: number | null
  status: TaskStatus
  started: number
  finished: number | null
  lines: string[]
}

export interface PublicTask extends Omit<Task, 'lines'> {
  last: string
  log?: string[]
}

export class TaskRunner {
  tasks = new Map<string, Task>()
  /** Called once a task has ended (done, failed or cancelled). */
  onFinish?: (task: Task) => void
  private n = 0
  private children = new Map<string, ReturnType<typeof spawnPortable>>()

  private home: string

  /** root: the project (commands run there); home: the user's data folder (logs go there). */
  constructor(
    private root: string,
    private commands: Commands = makeCommands({ app: root, home: root, db: path.join(root, 'data', 'jobs.db'), agent: () => 'claude' }),
    opts: { home?: string } = {},
  ) {
    this.home = opts.home ?? root
  }

  running(kind?: TaskKind, jobId?: number): Task | undefined {
    for (const t of this.tasks.values()) {
      if (t.status === 'running' && (!kind || t.kind === kind) && (jobId === undefined || t.jobId === jobId)) return t
    }
  }

  startCollect(): Task {
    return this.start('collect', 'Raccolta offerte', null, this.commands.collect())
  }

  startTailor(jobId: number): Task {
    return this.start('tailor', `Pacchetto per #${jobId}`, jobId, this.commands.tailor(jobId))
  }

  startOnboard(): Task {
    if (!this.commands.onboard) throw new Error('onboard non configurato')
    return this.start('onboard', 'Profilo dal CV', null, this.commands.onboard())
  }

  startRescore(): Task {
    if (!this.commands.rescore) throw new Error('rescore non configurato')
    return this.start('rescore', 'Ricalcolo punteggi', null, this.commands.rescore())
  }

  /** Stops the running task for a job (e.g. the user took it back out of Candidature). */
  cancel(kind: TaskKind, jobId: number): boolean {
    const t = this.running(kind, jobId)
    const child = t && this.children.get(t.id)
    if (!t || !child) return false
    t.lines.push('Annullato: l’offerta non è più tra quelle da preparare')
    child.kill('SIGTERM')
    return true
  }

  list(): PublicTask[] {
    return [...this.tasks.values()].sort((a, b) => b.started - a.started).map((t) => publicTask(t))
  }

  private start(kind: TaskKind, label: string, jobId: number | null, c: Command): Task {
    this.n += 1
    const task: Task = {
      id: `${Date.now()}-${this.n}`, kind, label, jobId, status: 'running',
      started: Date.now(), finished: null, lines: [],
    }
    this.tasks.set(task.id, task)

    const logDir = path.join(this.home, 'data', 'tasks')
    fs.mkdirSync(logDir, { recursive: true })
    const log = fs.createWriteStream(path.join(logDir, `${task.id}.log`))
    log.on('error', () => {}) // the log is a convenience: never let it crash the app
    const emit = (line: string) => {
      line = line.trimEnd()
      if (!line) return
      task.lines.push(line)
      if (!log.writableEnded) log.write(line + '\n')
    }
    const finish = (status: TaskStatus) => {
      if (task.status !== 'running') return
      task.status = status
      task.finished = Date.now()
      this.children.delete(task.id)
      log.end()
      this.onFinish?.(task)
    }

    const child = spawnPortable(c.cmd, c.args, {
      cwd: this.root, env: { ...process.env, JOBHUNT_HOME: this.home }, stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.children.set(task.id, child)
    let buf = ''
    const onData = (chunk: Buffer) => {
      buf += chunk.toString('utf8')
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const raw = buf.slice(0, i)
        buf = buf.slice(i + 1)
        for (const line of c.json ? describeEvent(raw) : [raw]) emit(line)
      }
    }
    child.stdout!.on('data', onData)
    child.stderr!.on('data', onData)
    child.on('error', (err: NodeJS.ErrnoException) => {
      emit(err.code === 'ENOENT' ? `Comando non trovato: ${c.cmd}` : String(err))
      finish('failed')
    })
    child.on('close', (code, signal) => {
      if (task.status !== 'running') return
      if (buf) for (const line of c.json ? describeEvent(buf) : [buf]) emit(line)
      if (code || signal) emit(signal ? `Interrotto (${signal})` : `Terminato con codice ${code}`)
      finish(code === 0 ? 'done' : 'failed')
    })
    return task
  }
}

export function publicTask(t: Task, withLog = false): PublicTask {
  const { lines, ...rest } = t
  return { ...rest, last: lines.at(-1) ?? '', ...(withLog ? { log: lines.slice(-400) } : {}) }
}

/** One line of `claude -p --output-format stream-json` -> readable progress lines. */
export function describeEvent(raw: string): string[] {
  let ev: any
  try {
    ev = JSON.parse(raw)
  } catch {
    return [raw]
  }
  const out: string[] = []
  if (ev?.type === 'assistant') {
    for (const block of ev.message?.content ?? []) {
      if (block.type === 'text' && block.text?.trim()) out.push(block.text.trim())
      else if (block.type === 'tool_use') {
        const inp = block.input ?? {}
        const detail = inp.command ?? inp.file_path ?? inp.pattern ?? ''
        out.push(`→ ${block.name}: ${detail}`.slice(0, 300))
      }
    }
  } else if (ev?.type === 'result') {
    out.push(ev.is_error ? `✗ Errore: ${String(ev.result ?? '').slice(0, 300)}` : '✓ Finito')
    if (ev.num_turns) out.push(`${ev.num_turns} passaggi`)
  }
  return out
}
