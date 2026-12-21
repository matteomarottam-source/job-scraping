import { describe, expect, it } from 'vitest'
import { reasonLabel } from './format'

describe('reasonLabel', () => {
  it('writes the role and the zone in plain words', () => {
    expect(reasonLabel('ruolo ai_eng')).toBe('ruolo: AI Engineering')
    expect(reasonLabel('zona A (CH)')).toBe('paese tra quelli dove vuoi andare (Svizzera)')
    expect(reasonLabel('zona B (GB, US)')).toBe('paese che va bene con un visto (Regno Unito, Stati Uniti)')
    expect(reasonLabel('zona ?')).toBe('sede non chiara')
  })

  it('writes the country codes of the new reasons as names', () => {
    expect(reasonLabel('niente visto (DE, NL)')).toBe('niente visto (Germania, Paesi Bassi)')
    expect(reasonLabel('serve il visto (US); chiede 3+ anni di esperienza')).toBe(
      'serve il visto (Stati Uniti); chiede 3+ anni di esperienza')
  })

  it('leaves the other lines as they are', () => {
    expect(reasonLabel('tirocinio')).toBe('tirocinio')
    expect(reasonLabel('settore che ti piace (software e tech)')).toBe('settore che ti piace (software e tech)')
  })
})
