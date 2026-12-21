// Why an agent run (Claude Code, Codex, Gemini CLI) ended badly, in words a non-engineer can act on.
// The CLIs print their real error on stderr, which the task log already keeps: this reads the last
// lines, recognises the common cases and keeps the raw text so it can be copied for whoever helps.

export type FailureKind = 'missing' | 'version' | 'auth' | 'limit' | 'network' | 'permission' | 'document' | 'unknown'

export interface Failure {
  kind: FailureKind
  title: string   // one sentence: what went wrong
  hint: string    // one sentence: what to do
  detail: string  // the last lines of the log, to copy
}

const RULES: [FailureKind, RegExp][] = [
  ['missing', /comando non trovato|command not found|ENOENT|not recognized as an internal/i],
  ['version', /unexpected argument|unknown (option|argument|flag)|unrecognized (option|argument)|invalid (option|argument)|no such option/i],
  ['limit', /rate[ _-]?limit|usage limit|quota|too many requests|\b429\b|credit balance|limit reached|resets? at/i],
  ['auth', /not logged in|log ?in required|please (log|sign) ?in|unauthori[sz]ed|\b401\b|invalid api key|authenticat|expired token|\/login/i],
  ['network', /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|network error|getaddrinfo|socket hang up|fetch failed/i],
  ['permission', /EACCES|EPERM|permission denied|operation not permitted|sandbox/i],
  ['document', /cv\.txt|pdftotext|no text|scansione|could not read the (pdf|file)/i],
]

function words(kind: FailureKind, agent: string): { title: string; hint: string } {
  switch (kind) {
    case 'missing':
      return { title: `${agent} non è installato, o il computer non lo trova.`, hint: `Installalo dalla scheda "Agente AI" qui sotto, poi riprova.` }
    case 'version':
      return {
        title: `La versione di ${agent} installata non accetta il modo in cui jobhunt la avvia.`,
        hint: 'Aggiorna jobhunt e riprova. Se succede ancora, copia i dettagli e mandali a chi ti ha dato jobhunt.',
      }
    case 'limit':
      return { title: `Hai raggiunto il limite di utilizzo del tuo abbonamento a ${agent}.`, hint: 'Aspetta che il limite si azzeri (di solito qualche ora), poi riprova.' }
    case 'auth':
      return { title: `${agent} non ha l’accesso fatto.`, hint: `Apri il Terminale, scrivi il nome del programma (es. "${agent.split(' ')[0].toLowerCase()}"), fai l’accesso e riprova.` }
    case 'network':
      return { title: `${agent} non riesce a collegarsi a internet.`, hint: 'Controlla la connessione e riprova.' }
    case 'permission':
      return { title: `${agent} non ha il permesso di leggere o scrivere un file.`, hint: 'Copia i dettagli e mandali a chi ti ha dato jobhunt.' }
    case 'document':
      return { title: 'Il file del CV non si legge bene.', hint: 'Carica un PDF con testo selezionabile (non una scansione), oppure un file .txt.' }
    default:
      return { title: `${agent} si è fermato con un errore.`, hint: 'Riprova. Se succede ancora, copia i dettagli e mandali a chi ti ha dato jobhunt.' }
  }
}

/** The likely cause of a failed run, from its log (most recent lines count most). */
export function explainFailure(lines: string[], agent: string): Failure {
  const tail = lines.slice(-60)
  let kind: FailureKind = 'unknown'
  // the last line that matches wins: early warnings are often harmless
  for (let i = tail.length - 1; i >= 0 && kind === 'unknown'; i--) {
    for (const [k, rx] of RULES) {
      if (rx.test(tail[i])) { kind = k; break }
    }
  }
  return { kind, ...words(kind, agent), detail: tail.slice(-25).join('\n').trim() }
}
