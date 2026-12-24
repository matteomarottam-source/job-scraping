import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  type Assessment, type Facts, type ScorePrefs, bandOf, bestTier, daysSince, localToday, scoreFacts, visaFree,
} from './score.ts'

// Same file as tests/test_score_cases.py: Python wrote the expected results, TypeScript must match them.
interface Cases {
  today: string
  prefs: Record<string, ScorePrefs>
  facts: Facts[]
  cases: { facts: number; prefs: string; expected: Assessment }[]
}
const file = path.resolve(import.meta.dirname, '../../tests/fixtures/score_cases.json')
const data = JSON.parse(fs.readFileSync(file, 'utf-8')) as Cases

describe('scoreFacts matches score.py', () => {
  it.each(data.cases.map((c, i) => [i, c] as const))('case %i', (_, c) => {
    expect(scoreFacts(data.facts[c.facts], data.prefs[c.prefs], data.today)).toStrictEqual(c.expected)
  })

  it('covers every case in the file', () => {
    expect(data.cases.length).toBe(data.facts.length * Object.keys(data.prefs).length)
  })

  it('does not change the facts or the preferences', () => {
    const facts = structuredClone(data.facts[0])
    const prefs = structuredClone(data.prefs.default)
    scoreFacts(facts, prefs, data.today)
    expect(facts).toStrictEqual(data.facts[0])
    expect(prefs).toStrictEqual(data.prefs.default)
  })
})

describe('dates', () => {
  it('counts days like Python date subtraction', () => {
    expect(daysSince('2026-08-20', '2026-12-18')).toBe(120)
    expect(daysSince('2026-08-20T23:59:00Z', '2026-12-18')).toBe(120)
    expect(daysSince('20260820', '2026-12-18')).toBe(120)
    expect(daysSince('2027-01-05', '2026-12-18')).toBe(-18)
    expect(daysSince('2026-03-29', '2026-03-30')).toBe(1) // across a daylight-saving change
  })

  it('ignores what Python could not read as a date', () => {
    for (const bad of ['2026-02-30', '2026-13-01', 'yesterday', '2026-1218', '0000-01-01', '']) {
      expect(daysSince(bad, '2026-12-18')).toBeNull()
    }
  })

  it('takes today from the local calendar', () => {
    expect(localToday(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05')
  })
})

it('picks the best tier, with Europe as A only when no country is known', () => {
  const p = data.prefs.default
  expect(bestTier(['US', 'IT'], false, p)).toBe('IT') // home ranks before a country not chosen, as in location.py
  expect(bestTier([], true, p)).toBe('A')
  expect(bestTier(['US'], true, p)).toBe('C')
  expect(bestTier([], false, p)).toBe('?')
  const abroad = data.prefs.abroad
  expect(bestTier(['US'], false, abroad)).toBe('B') // chosen, but needs a visa
  expect(bestTier(['US', 'DE'], false, abroad)).toBe('A')
})

it('knows where an EU citizen needs no visa, and puts the score in a band', () => {
  expect(visaFree('CH', 'IT') && visaFree('IT', 'IT') && !visaFree('US', 'IT') && !visaFree('DE', 'US')).toBe(true)
  expect([90, 85, 84, 70, 69, 50, 49, 0].map((s) => bandOf(s).key))
    .toEqual(['top', 'top', 'good', 'good', 'maybe', 'maybe', 'weak', 'weak'])
})
