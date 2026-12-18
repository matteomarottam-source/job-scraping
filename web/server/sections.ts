// answers.md / outreach.md -> one block per '## Title', so each answer gets its own copy button.
// Lines starting with '>' are notes for the user (shown, never copied). Paragraphs wrapped over several
// lines are joined, so the copied text has no line breaks in the middle of sentences.

export interface Section {
  title: string
  text: string
  note: string
}

const ITEM = /^([-*]|\d+\.)\s/

export function splitSections(markdown: string): Section[] {
  const out: Section[] = []
  let title: string | null = null
  let body: string[] = []
  let notes: string[] = []
  const flush = () => {
    if (title !== null) out.push({ title, text: unwrap(body), note: notes.join(' ') })
  }
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^##\s+(.*)/.exec(line)
    if (m) {
      flush()
      title = m[1].trim()
      body = []
      notes = []
    } else if (title !== null && line.trimStart().startsWith('>')) {
      notes.push(line.trimStart().slice(1).trim())
    } else if (title !== null) {
      body.push(line)
    }
  }
  flush()
  return out
}

export function unwrap(lines: string[]): string {
  const paras: string[] = []
  let cur: string[] = []
  for (const line of [...lines, '']) {
    const stripped = line.trim()
    const isItem = ITEM.test(stripped)
    if (!stripped || isItem) {
      if (cur.length) {
        paras.push(cur.join(' '))
        cur = []
      }
      if (isItem) paras.push(stripped)
      else if (paras.length && paras.at(-1) !== '') paras.push('')
    } else if (paras.length && ITEM.test(paras.at(-1)!) && !cur.length && line.startsWith(' ')) {
      paras[paras.length - 1] += ' ' + stripped // continuation of a list item
    } else {
      cur.push(stripped)
    }
  }
  return paras.join('\n').trim().replace(/\n{2,}/g, '\n\n')
}
