// A posting's text, as stored (plain text with line breaks and "- " bullets), cut into blocks the page can show
// as headings, paragraphs and lists. Some boards hand the text over as one long line: those get paragraphs of a
// few sentences each, and their usual section titles become headings.

export type Block =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: string[] }

const BULLET = /^\s*(?:[-*•·▪◦‣–]|\d{1,2}[.)])\s+/

// Section titles that flattened postings run into the text ("... at scale. Key job responsibilities As an intern ...")
const INLINE_HEADINGS = [
  'Key job responsibilities', 'Basic qualifications', 'Preferred qualifications', 'A day in the life',
  'About the team', 'About the role', 'About you', 'About us', 'Your team', 'Your role', 'Your profile',
  'Your responsibilities', 'What you will do', "What you'll do", 'What we offer', "What you'll bring",
  'Responsibilities', 'Requirements', 'Qualifications', 'Benefits',
]

/** A short line that introduces a section: "Responsibilities:", "ABOUT THE ROLE", "Who you are". */
function isHeading(line: string, next: string | undefined, startsBlock: boolean): boolean {
  const t = line.trim()
  if (t.length < 3 || t.length > 70 || BULLET.test(t) || /[.!?;,]$/.test(t)) return false
  if (/:$/.test(t)) return true
  if (/[a-z]/i.test(t) && t === t.toUpperCase() && t.split(/\s+/).length <= 6) return true
  // a short title-like line that opens a block and has text after it
  return startsBlock && !!next && t.split(/\s+/).length <= 6 && /^[A-ZÀ-Ý]/.test(t)
}

const tidy = (s: string) => s.replace(/:$/, '').replace(/\s+/g, ' ').trim()

/** One long line: split it at the known section titles, then into paragraphs of about three sentences. */
function unflatten(text: string): Block[] {
  const titles = INLINE_HEADINGS.map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  // the leading word some boards print in capitals ("DESCRIPTION Join ...") is a heading too
  const parts = text
    .replace(/^([A-Z]{4,}(?: [A-Z]{2,})*)\s+(?=[A-Z][a-z])/, '\n§$1\n')
    .replace(new RegExp(`(^|[.;:!?]\\s+|\\s)(${titles})\\b[:;]?\\s*`, 'g'), '$1\n§$2\n')
    .split('\n')
    .map((p) => p.trim())
    .filter(Boolean)
  const blocks: Block[] = []
  for (const part of parts) {
    if (part.startsWith('§')) {
      blocks.push({ kind: 'heading', text: sentenceCase(part.slice(1)) })
      continue
    }
    blocks.push(...paragraphs(part, 0))
  }
  return blocks
}

/** Text longer than `keep` characters as paragraphs of about three sentences. */
function paragraphs(text: string, keep = 700): Block[] {
  if (text.length <= keep) return [{ kind: 'paragraph', text }]
  // a sentence ends at . ! ? followed by a space and a capital: the dots inside web addresses and numbers stay put
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý"“(])/)
  const out: Block[] = []
  for (let i = 0; i < sentences.length; i += 3) out.push({ kind: 'paragraph', text: sentences.slice(i, i + 3).join(' ').trim() })
  return out
}

const sentenceCase = (t: string) => (t === t.toUpperCase() ? t.charAt(0) + t.slice(1).toLowerCase() : t)

export function toBlocks(raw: string): Block[] {
  const text = raw.replace(/\r\n?/g, '\n').trim()
  if (!text) return []
  const lines = text.split('\n')
  if (lines.length <= 2 && text.length > 600) return unflatten(text)

  const blocks: Block[] = []
  let para: string[] = []
  const flush = () => {
    if (para.length) blocks.push(...paragraphs(para.join(' ')))
    para = []
  }
  const content = lines.map((l) => l.trim())
  content.forEach((line, i) => {
    if (!line) return flush()
    const next = content.slice(i + 1).find(Boolean)
    if (BULLET.test(line)) {
      flush()
      const item = line.replace(BULLET, '').trim()
      if (!item) return
      const last = blocks[blocks.length - 1]
      if (last?.kind === 'list') last.items.push(item)
      else blocks.push({ kind: 'list', items: [item] })
    } else if (isHeading(line, next, i === 0 || !content[i - 1] || BULLET.test(content[i - 1]))) {
      flush()
      blocks.push({ kind: 'heading', text: sentenceCase(tidy(line)) })
    } else {
      para.push(line)
    }
  })
  flush()
  return blocks
}

/** Text with its web addresses marked, so the page can turn them into links. */
export function splitLinks(text: string): { text: string; href?: string }[] {
  const out: { text: string; href?: string }[] = []
  let at = 0
  for (const m of text.matchAll(/https?:\/\/[^\s<>()"]+[^\s<>()".,;:!?]/g)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) })
    out.push({ text: m[0].replace(/^https?:\/\/(www\.)?/, ''), href: m[0] })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ text: text.slice(at) })
  return out
}
