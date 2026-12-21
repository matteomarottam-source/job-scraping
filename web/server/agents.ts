// The agent CLIs that can prepare packages and build the profile: Claude Code, Codex or Gemini CLI.
// Each friend uses the one they already pay for; the procedures are the same files
// (.claude/skills/<name>/SKILL.md), so only the way of starting the CLI changes.

import { spawn, type SpawnOptions } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export const AGENT_IDS = ['claude', 'codex', 'gemini'] as const
export type AgentId = (typeof AGENT_IDS)[number]

export const AGENTS: Record<AgentId, { label: string; short: string; bin: string; install: string }> = {
  claude: { label: 'Claude Code', short: 'Claude', bin: 'claude', install: 'https://claude.com/claude-code' },
  codex: { label: 'Codex CLI', short: 'Codex', bin: 'codex', install: 'npm install -g @openai/codex' },
  gemini: { label: 'Gemini CLI', short: 'Gemini', bin: 'gemini', install: 'npm install -g @google/gemini-cli' },
}

export interface Command {
  cmd: string
  args: string[]
  json: boolean // stdout is claude's stream-json
}

export interface Commands {
  collect: () => Command
  tailor: (id: number) => Command
  onboard?: () => Command
  rescore?: () => Command
}

export type Skill = 'tailor' | 'onboard'

// What the agent may do when it runs unattended: only the project's own commands and files.
export const AGENT_TOOLS = [
  'Read', 'Write', 'Edit', 'Glob', 'Grep',
  'Bash(uv run jobhunt-jobs:*)', 'Bash(uv run jobhunt-cv:*)', 'Bash(ls:*)',
]

const NOTES: Record<Skill, string> = {
  tailor:
    'Sei avviato dalla dashboard, in modalità non interattiva: non puoi fare domande. ' +
    "Se manca la descrizione dell'annuncio fermati e scrivilo. Se trovi un segnale bloccante, prepara " +
    'comunque il pacchetto e mettilo in cima a report.md.',
  onboard:
    'Sei avviato dalla dashboard, in modalità non interattiva: non puoi fare domande in chat. ' +
    'Le domande per l’utente vanno in HOME/onboarding/questions.json, come dice la procedura.',
}

/** The prompt that starts a skill: a slash command for Claude Code, a pointer to the file for the others. */
export function agentPrompt(agent: AgentId, skill: Skill, args: string): string {
  const head = agent === 'claude'
    ? `/${skill} ${args}`.trim()
    : `Leggi per intero .claude/skills/${skill}/SKILL.md e segui quella procedura` +
      (args ? ` con questi argomenti: ${args}.` : '.') + ' Le regole generali sono in AGENTS.md.'
  return `${head}\n\n${NOTES[skill]}`
}

export function agentCommand(agent: AgentId, skill: Skill, args: string, where: { app: string; home: string }): Command {
  const prompt = agentPrompt(agent, skill, args)
  const outside = path.resolve(where.home) !== path.resolve(where.app) // the data folder is not the project
  switch (agent) {
    case 'codex':
      // workspace-write sandbox: it can only write in the project and in the data folder, with no network.
      // Spelled out instead of --full-auto, which recent Codex versions no longer accept.
      return {
        cmd: 'codex',
        args: ['exec', '--sandbox', 'workspace-write', '-c', 'approval_policy="never"', '--skip-git-repo-check',
          ...(outside ? ['--add-dir', where.home] : []), prompt],
        json: false,
      }
    case 'gemini':
      return {
        cmd: 'gemini',
        args: ['-p', prompt, '--approval-mode', 'auto_edit', ...(outside ? ['--include-directories', where.home] : []),
          '--allowed-tools', 'run_shell_command(uv run jobhunt-jobs)', 'run_shell_command(uv run jobhunt-cv)',
          'run_shell_command(ls)'],
        json: false,
      }
    default:
      return {
        cmd: 'claude',
        args: ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits',
          ...(outside ? ['--add-dir', where.home] : []), '--allowedTools', ...AGENT_TOOLS],
        json: true,
      }
  }
}

export function makeCommands(o: { app: string; home: string; db: string; agent: () => AgentId }): Required<Commands> {
  const py = (...args: string[]): Command => ({ cmd: 'uv', args: ['run', 'jobhunt-jobs', '--db', o.db, ...args], json: false })
  return {
    collect: () => py('collect'),
    rescore: () => py('rescore'),
    tailor: (id) => agentCommand(o.agent(), 'tailor', String(id), o),
    onboard: () => agentCommand(o.agent(), 'onboard', '', o),
  }
}

/** Is this program on PATH? (On Windows also as .exe/.cmd, the way npm installs CLIs.) */
export function onPath(bin: string): boolean {
  const exts = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : ['']
  return (process.env.PATH ?? '').split(path.delimiter).some((d) =>
    exts.some((ext) => {
      try {
        fs.accessSync(path.join(d, bin + ext.toLowerCase()), fs.constants.X_OK)
        return true
      } catch {
        try {
          fs.accessSync(path.join(d, bin + ext), fs.constants.X_OK)
          return true
        } catch {
          return false
        }
      }
    }))
}

/**
 * spawn() that also works on Windows, where npm installs CLIs as .cmd scripts that only start
 * through the shell: there every argument is quoted for cmd.exe, and line breaks become spaces.
 */
export function spawnPortable(cmd: string, args: string[], opts: SpawnOptions) {
  if (process.platform !== 'win32') return spawn(cmd, args, opts)
  const quote = (a: string) => `"${a.replace(/[\r\n]+/g, ' ').replace(/"/g, '""')}"`
  return spawn([cmd, ...args.map(quote)].join(' '), { ...opts, shell: true })
}
