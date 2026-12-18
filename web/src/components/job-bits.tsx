// Small building blocks used across pages: score, company mark, status badge, sector tag.

import { Clapperboard, Gamepad2, Music, Trophy, type LucideIcon } from 'lucide-react'
import type { Status } from '@shared/types'
import { Badge } from '@/components/ui/badge'
import { SECTOR_LABEL, STATUS_LABEL } from '@/lib/format'
import { cn } from '@/lib/utils'

export function ScoreBadge({ score, className }: { score: number; className?: string }) {
  const tone =
    score >= 80
      ? 'bg-primary/12 text-primary ring-primary/25'
      : score >= 60
        ? 'bg-amber-500/12 text-amber-700 ring-amber-500/25 dark:text-amber-300'
        : 'bg-muted text-muted-foreground ring-border'
  return (
    <span
      title={`Compatibilità ${score} su 100`}
      className={cn(
        'tabular inline-flex h-7 min-w-10 items-center justify-center rounded-full px-2 text-sm font-semibold ring-1 ring-inset',
        tone,
        className,
      )}
    >
      {score}
    </span>
  )
}

const MARK_COLORS = [
  'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  'bg-teal-500/15 text-teal-700 dark:text-teal-300',
  'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
]

export function CompanyMark({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' }) {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean)
  const initials = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)).toUpperCase()
  const hash = [...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7)
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-lg font-semibold',
        MARK_COLORS[hash % MARK_COLORS.length],
        size === 'sm' && 'size-8 text-xs',
        size === 'md' && 'size-10 text-sm',
        size === 'lg' && 'size-14 rounded-xl text-lg',
      )}
    >
      {initials}
    </span>
  )
}

const STATUS_TONE: Record<Status, string> = {
  new: 'bg-muted text-muted-foreground',
  shortlisted: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  prepared: 'bg-primary/12 text-primary',
  applied: 'bg-violet-500/12 text-violet-700 dark:text-violet-300',
  interview: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  offer: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  rejected: 'bg-rose-500/12 text-rose-700 dark:text-rose-300',
  ignored: 'bg-muted text-muted-foreground',
}

export function StatusBadge({ status }: { status: Status }) {
  return <Badge className={cn('h-6 rounded-full px-2.5', STATUS_TONE[status])}>{STATUS_LABEL[status]}</Badge>
}

const SECTOR_ICON: Record<string, { icon: LucideIcon; tone: string }> = {
  sports: { icon: Trophy, tone: 'text-emerald-600 dark:text-emerald-400' },
  music: { icon: Music, tone: 'text-violet-600 dark:text-violet-400' },
  film: { icon: Clapperboard, tone: 'text-rose-600 dark:text-rose-400' },
  gaming: { icon: Gamepad2, tone: 'text-sky-600 dark:text-sky-400' },
}

/** Icon for the industries the user cares about; nothing for the others. */
export function SectorTag({ sector, withLabel = false, className }: { sector: string; withLabel?: boolean; className?: string }) {
  const s = SECTOR_ICON[sector]
  if (!s) return null
  const label = SECTOR_LABEL[sector]
  return (
    <span title={label} className={cn('inline-flex shrink-0 items-center gap-1', s.tone, className)}>
      <s.icon className="size-3.5" aria-hidden />
      {withLabel ? <span className="text-xs font-medium">{label}</span> : <span className="sr-only">{label}</span>}
    </span>
  )
}
