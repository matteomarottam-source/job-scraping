import { Check, X } from 'lucide-react'
import { Link } from 'react-router'
import type { JobSummary } from '@shared/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { CompanyMark, ScoreBadge, SectorTag } from '@/components/job-bits'
import { LEVEL_LABEL, TRACK_LABEL, ago, place } from '@/lib/format'
import { cn } from '@/lib/utils'

interface Props {
  job: JobSummary
  selected?: boolean
  onInterested?: () => void
  onDiscard?: () => void
  onFocus?: () => void
}

export function JobRow({ job, selected, onInterested, onDiscard, onFocus }: Props) {
  return (
    <li
      data-selected={selected || undefined}
      onMouseEnter={onFocus}
      className={cn(
        'group relative flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-muted/70 sm:px-5',
        'data-[selected]:bg-sky/40',
      )}
    >
      <ScoreBadge score={job.score} className="hidden sm:inline-flex" />
      <span className="hidden sm:contents">
        <CompanyMark name={job.company} />
      </span>
      <div className="min-w-0 flex-1">
        <Link
          to={`/offerte/${job.id}`}
          className="line-clamp-2 font-medium outline-none sm:line-clamp-1 after:absolute after:inset-0 focus-visible:underline"
        >
          {job.title}
        </Link>
        <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
          {/* phone: the score sits on this line, so the title gets the width */}
          <ScoreBadge score={job.score} className="h-5 min-w-8 shrink-0 rounded-[5px] px-1 text-xs sm:hidden" />
          <SectorTag sector={job.sector} />
          <span className="truncate">{job.company} · {place(job.location, job.countries)}</span>
        </p>
      </div>
      <div className="hidden shrink-0 items-center gap-2 md:flex">
        <Badge variant="secondary" className="h-6 rounded-[6px] px-2.5 font-medium">
          {LEVEL_LABEL[job.level]}
        </Badge>
        <Badge variant="secondary" className="hidden h-6 rounded-[6px] px-2.5 font-medium lg:inline-flex">
          {TRACK_LABEL[job.track]}
        </Badge>
      </div>
      <span className="hidden w-24 shrink-0 text-right text-xs text-muted-foreground lg:block">
        {ago(job.postedAt ?? job.firstSeen)}
      </span>
      {(onInterested || onDiscard) && (
        <div className="relative z-10 flex shrink-0 items-center gap-1 max-sm:-mr-2">
          {onDiscard && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Scarta" onClick={onDiscard} className="text-muted-foreground hover:text-destructive max-sm:size-11">
                  <X />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Scarta (X)</TooltipContent>
            </Tooltip>
          )}
          {onInterested && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Mi interessa" onClick={onInterested} className="text-muted-foreground hover:bg-primary hover:text-ink max-sm:size-11">
                  <Check />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Mi interessa (S)</TooltipContent>
            </Tooltip>
          )}
        </div>
      )}
    </li>
  )
}
