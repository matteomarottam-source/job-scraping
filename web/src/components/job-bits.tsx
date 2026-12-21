// Small building blocks used across pages: score, company mark, status badge, sector tag.

import { type Band, bandOf } from '@shared/score'
import type { Status } from '@shared/types'
import { Badge } from '@/components/ui/badge'
import { SECTOR_LABEL, STATUS_LABEL } from '@/lib/format'
import { sectorStyle } from '@/lib/sector-style'
import { cn } from '@/lib/utils'

// The band's colour: green "apply now", light green "good", yellow "worth a look", grey "weak".
const BAND_TONE: Record<Band['key'], string> = {
  top: 'bg-[#8fdcae]', good: 'bg-[#d4f1df]', maybe: 'bg-sun', weak: 'bg-muted',
}

export function ScoreBadge({ score, className }: { score: number; className?: string }) {
  const band = bandOf(score)
  const tone = BAND_TONE[band.key]
  return (
    <span
      title={`${band.label}: ${score} su 100`}
      className={cn(
        'tabular inline-flex h-7 min-w-11 items-center justify-center rounded-[7px] border-[1.5px] border-ink px-2 font-heading text-sm font-bold text-ink',
        tone,
        className,
      )}
    >
      {score}
    </span>
  )
}

const MARK_COLORS = ['#ffd9c2', '#9ad1ff', '#d7cdfb', '#bfe8d4', '#ffd166', '#ffc2d1', '#cfe3ff']

export function CompanyMark({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' }) {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean)
  const initials = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)).toUpperCase()
  const hash = [...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7)
  return (
    <span
      aria-hidden
      style={{ backgroundColor: MARK_COLORS[hash % MARK_COLORS.length] }}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-xl border-[1.5px] border-ink font-heading font-bold text-ink',
        size === 'sm' && 'size-8 text-xs',
        size === 'md' && 'size-10 text-sm',
        size === 'lg' && 'size-14 rounded-2xl text-lg',
      )}
    >
      {initials}
    </span>
  )
}

const STATUS_TONE: Record<Status, string> = {
  new: 'bg-muted',
  shortlisted: 'bg-sky',
  prepared: 'bg-primary',
  applied: 'bg-[#d7cdfb]',
  interview: 'bg-sun',
  offer: 'bg-primary',
  rejected: 'bg-[#ffc9c2]',
  ignored: 'bg-muted',
}

export function StatusBadge({ status }: { status: Status }) {
  return (
    <Badge className={cn('h-6 rounded-[6px] border-[1.5px] border-ink px-2.5 text-ink', STATUS_TONE[status])}>
      {STATUS_LABEL[status]}
    </Badge>
  )
}

/** A small pastel key with the industry icon; with a label it becomes a pill. */
export function SectorTag({ sector, withLabel = false, className }: { sector: string; withLabel?: boolean; className?: string }) {
  const s = sectorStyle(sector)
  const label = SECTOR_LABEL[sector] ?? SECTOR_LABEL.other
  return (
    <span
      title={label}
      style={{ backgroundColor: s.color }}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-[5px] border border-ink text-ink',
        withLabel ? 'h-6 rounded-[6px] px-2 text-xs font-medium' : 'size-5 justify-center',
        className,
      )}
    >
      <s.icon className="size-3" aria-hidden />
      {withLabel ? <span className="whitespace-nowrap">{label}</span> : <span className="sr-only">{label}</span>}
    </span>
  )
}
