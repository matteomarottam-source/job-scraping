import type { Level, Status, Track } from '@shared/types'
import { WEB } from '@/lib/mode'

export const STATUS_LABEL: Record<Status, string> = {
  new: 'Da valutare',
  shortlisted: WEB ? 'Da inviare' : 'Da preparare', // web version: no packages to prepare yet
  prepared: 'Pronta da inviare',
  applied: 'Inviata',
  interview: 'Colloquio',
  offer: 'Offerta',
  rejected: 'Rifiutata',
  ignored: 'Scartata',
}

export const TRACK_LABEL: Record<Track, string> = {
  ai_eng: 'AI Engineering',
  ai_product: 'AI Product',
  data: 'Data & ML',
  product: 'Product',
  swe: 'Software',
  consulting: 'Consulenza',
  engineering: 'Ingegneria',
  mechanical: 'Ing. meccanica',
  aerospace: 'Ing. aerospaziale',
  biomedical: 'Ing. biomedica',
  electronics: 'Ing. elettronica',
  automation: 'Automazione e robotica',
  chemical: 'Ing. chimica e materiali',
  civil: 'Ing. civile',
  energy: 'Ing. energetica',
  industrial: 'Ing. gestionale',
  it_security: 'Sistemi e cybersecurity',
  operations: 'Operations',
  finance: 'Finanza',
}

/** Industries, in the order the app lists them (same keys as src/jobhunt/jobs/sectors.py). */
export const SECTORS = [
  'sports', 'music', 'film', 'gaming', 'ai', 'tech', 'finance', 'consulting', 'mobility',
  'aerospace', 'energy', 'health', 'consumer', 'industry', 'public', 'other',
] as const
export const DEFAULT_PASSIONS: string[] = []

export const SECTOR_LABEL: Record<string, string> = {
  passioni: 'I settori che ami',
  sports: 'Sport e calcio',
  music: 'Musica e audio',
  film: 'Cinema e video',
  gaming: 'Videogiochi',
  ai: 'AI e machine learning',
  tech: 'Software e tech',
  finance: 'Finanza e fintech',
  consulting: 'Consulenza',
  mobility: 'Auto e mobilità',
  aerospace: 'Aerospazio e difesa',
  energy: 'Energia e clima',
  health: 'Salute e pharma',
  consumer: 'Consumo, retail e food',
  industry: 'Industria e manifattura',
  public: 'Pubblico e no profit',
  other: 'Altro',
}

export const LEVEL_LABEL: Record<Level, string> = {
  internship: 'Tirocinio',
  graduate: 'Graduate',
  unknown: 'Livello non indicato',
}

export const TIER_LABEL: Record<string, string> = {
  A: 'UE, Svizzera, Norvegia',
  B: 'Regno Unito',
  C: 'Fuori Europa',
  IT: 'Italia',
  '?': 'Sede non chiara',
}

const regions = new Intl.DisplayNames(['it'], { type: 'region' })
export const countryName = (iso: string) => {
  try {
    return regions.of(iso) ?? iso
  } catch {
    return iso
  }
}

export function place(location: string, countries: string[]) {
  if (location) return location
  return countries.map(countryName).join(', ') || 'Sede non indicata'
}

const rtf = new Intl.RelativeTimeFormat('it', { numeric: 'auto' })
export function ago(iso: string | null | undefined): string {
  if (!iso) return ''
  const t = Date.parse(iso.length === 10 ? `${iso}T12:00:00Z` : iso)
  if (Number.isNaN(t)) return ''
  const sec = (t - Date.now()) / 1000
  const abs = Math.abs(sec)
  if (abs < 3600) return rtf.format(Math.round(sec / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(sec / 3600), 'hour')
  if (abs < 86400 * 30) return rtf.format(Math.round(sec / 86400), 'day')
  return rtf.format(Math.round(sec / (86400 * 30)), 'month')
}

export function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })
}

export function greeting() {
  const h = new Date().getHours()
  return h < 13 ? 'Buongiorno' : h < 18 ? 'Buon pomeriggio' : 'Buonasera'
}

const PASSION_SHORT: Record<string, string> = { sports: 'sport', music: 'musica', film: 'cinema', gaming: 'videogiochi' }

/** "Sport, musica e cinema": the sectors the user loves, as a heading. */
export function passionsTitle(passions: string[]): string {
  const names = passions.map((s) => PASSION_SHORT[s] ?? (SECTOR_LABEL[s] ?? s).toLowerCase())
  if (!names.length) return 'I settori che ami'
  const text = names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names[0]
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * A line of "Perché questo punteggio" in plain words. The score writes some lines with internal codes
 * ("+40 ruolo ai_eng", "+20 zona A (CH)"): the stored text stays as it is, only the page translates it.
 */
export function reasonLabel(reason: string): string {
  const role = /^ruolo (\w+)$/.exec(reason)
  if (role) return `ruolo: ${TRACK_LABEL[role[1] as Track] ?? role[1]}`
  const zone = /^zona (A|B|C|IT|\?)(?: \(([^)]*)\))?$/.exec(reason)  // scores computed before December 2026
  if (zone) {
    const where = zone[2] ? ` (${zone[2].split(/,\s*/).map(countryName).join(', ')})` : ''
    return ZONE_REASON[zone[1]] + where
  }
  // country codes in brackets, "niente visto (DE, NL)" -> "niente visto (Germania, Paesi Bassi)"
  return reason.replace(/\(([A-Z]{2}(?:, [A-Z]{2})*)\)/g, (_, codes: string) =>
    `(${codes.split(', ').map(countryName).join(', ')})`)
}

const ZONE_REASON: Record<string, string> = {
  A: 'paese tra quelli dove vuoi andare',
  B: 'paese che va bene con un visto',
  C: 'paese fuori dalla tua lista',
  IT: 'il tuo paese',
  '?': 'sede non chiara',
}
