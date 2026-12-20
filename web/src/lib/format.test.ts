import { describe, expect, it } from 'vitest'
import { reasonLabel } from './format'

describe('reasonLabel', () => {
  it('writes the role and the zone in plain words', () => {
    expect(reasonLabel('ruolo ai_eng')).toBe('ruolo: AI Engineering')
    expect(reasonLabel('zona A (CH)')).toBe('paese tra quelli dove vuoi andare (Svizzera)')
    expect(reasonLabel('zona B (GB, US)')).toBe('paese che va bene con un visto (Regno Unito, Stati Uniti)')
    expect(reasonLabel('zona ?')).toBe('sede non chiara')
  })

  it('leaves the other lines as they are', () => {
    expect(reasonLabel('tirocinio')).toBe('tirocinio')
    expect(reasonLabel('settore che ti piace (software e tech)')).toBe('settore che ti piace (software e tech)')
  })
})
