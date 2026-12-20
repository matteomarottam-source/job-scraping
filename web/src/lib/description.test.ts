import { describe, expect, it } from 'vitest'
import { splitLinks, toBlocks } from './description'

describe('toBlocks', () => {
  it('reads headings, paragraphs and bullet lists from a posting with line breaks', () => {
    const text = [
      'About the role:',
      '',
      'We are looking for Research Engineers to help us redesign how Claude interacts with data.',
      '',
      'Responsibilities:',
      '',
      '- Designing new information architectures',
      '',
      '- Building eval sets',
      '',
      'WHAT WE OFFER',
      'A friendly team and a lot of coffee, every single day of the week.',
    ].join('\n')
    expect(toBlocks(text)).toEqual([
      { kind: 'heading', text: 'About the role' },
      { kind: 'paragraph', text: 'We are looking for Research Engineers to help us redesign how Claude interacts with data.' },
      { kind: 'heading', text: 'Responsibilities' },
      { kind: 'list', items: ['Designing new information architectures', 'Building eval sets'] },
      { kind: 'heading', text: 'What we offer' },
      { kind: 'paragraph', text: 'A friendly team and a lot of coffee, every single day of the week.' },
    ])
  })

  it('joins wrapped lines of the same paragraph and keeps sentences that end in a period as text', () => {
    expect(toBlocks('Company Description\nSportradar is a trailblazer\nin sports technology.')).toEqual([
      { kind: 'heading', text: 'Company Description' },
      { kind: 'paragraph', text: 'Sportradar is a trailblazer in sports technology.' },
    ])
  })

  it('gives a posting that arrived as one long line its paragraphs and section titles back', () => {
    const s = 'You will work with great people on hard problems every day. '
    const text = `DESCRIPTION Join the robotics team. ${s.repeat(6)}Key job responsibilities As an intern you will build models. ${s.repeat(4)}`
    const blocks = toBlocks(text)
    expect(blocks[0]).toEqual({ kind: 'heading', text: 'Description' })
    expect(blocks.filter((b) => b.kind === 'heading').map((b) => b.kind === 'heading' && b.text)).toEqual([
      'Description', 'Key job responsibilities',
    ])
    const paragraphs = blocks.filter((b) => b.kind === 'paragraph')
    expect(paragraphs.length).toBeGreaterThan(3)
    for (const p of paragraphs) expect(p.kind === 'paragraph' && p.text.length).toBeLessThan(400)
  })

  it('never cuts a web address or drops a character when it splits sentences', () => {
    const s = 'You will work with great people on hard problems every day. '
    const text = `${s.repeat(4)}See the links below; https://www.amazon.science/ https://amazon.jobs/content/en/x Then apply. ${s.repeat(3)}`
    const joined = toBlocks(text).map((b) => (b.kind === 'paragraph' ? b.text : '')).join(' ')
    expect(joined).toContain('https://amazon.jobs/content/en/x')
    expect(joined.replace(/\s+/g, '')).toBe(text.replace(/\s+/g, ''))
  })

  it('returns nothing for an empty text', () => {
    expect(toBlocks('  \n ')).toEqual([])
  })
})

describe('splitLinks', () => {
  it('marks web addresses and leaves the trailing punctuation out of the link', () => {
    expect(splitLinks('See https://www.amazon.science/ and https://amazon.jobs/x, then apply.')).toEqual([
      { text: 'See ' },
      { text: 'amazon.science/', href: 'https://www.amazon.science/' },
      { text: ' and ' },
      { text: 'amazon.jobs/x', href: 'https://amazon.jobs/x' },
      { text: ', then apply.' },
    ])
  })
})
