import { describe, expect, it } from 'vitest'
import { explainFailure } from './failure.ts'

describe('explainFailure', () => {
  it('names the cause the CLI printed, not a generic one', () => {
    const log = ['Avvio…', "error: unexpected argument '--full-auto' found", 'Terminato con codice 2']
    const f = explainFailure(log, 'Codex CLI')
    expect(f.kind).toBe('version')
    expect(f.title).toContain('Codex CLI')
    expect(f.detail).toContain('--full-auto')
  })

  it('recognises the common cases', () => {
    expect(explainFailure(['Comando non trovato: codex'], 'Codex CLI').kind).toBe('missing')
    expect(explainFailure(['Error: Not logged in. Please run /login'], 'Claude Code').kind).toBe('auth')
    expect(explainFailure(["You've hit your usage limit. Try again at 6pm"], 'Codex CLI').kind).toBe('limit')
    expect(explainFailure(['getaddrinfo ENOTFOUND api.openai.com'], 'Codex CLI').kind).toBe('network')
  })

  it('lets the latest error win over an early warning', () => {
    const f = explainFailure(['warning: sandbox not available, continuing', 'error: unexpected argument'], 'Codex CLI')
    expect(f.kind).toBe('version')
  })

  it('falls back to a plain message, still with the details to copy', () => {
    const f = explainFailure(['something odd happened', 'Terminato con codice 1'], 'Gemini CLI')
    expect(f.kind).toBe('unknown')
    expect(f.detail).toContain('something odd')
  })
})
