import { CalendarClock, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useCollect, useOverview, useTasks } from '@/lib/api'
import { ago } from '@/lib/format'

export function CollectButton({ variant = 'outline' }: { variant?: 'outline' | 'default' }) {
  const { data: overview } = useOverview()
  const { data: tasks } = useTasks()
  const collect = useCollect()
  const running = tasks?.some((t) => t.kind === 'collect' && t.status === 'running')
  const last = overview?.lastRun?.finished ?? overview?.lastRun?.started
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant={variant} size="lg" disabled={running || collect.isPending} onClick={() => collect.mutate()}>
          {running ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
          {running ? 'Ricerca in corso…' : 'Cerca nuove offerte'}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {last ? `Ultima ricerca ${ago(last)}` : 'Nessuna ricerca ancora'} · scarica le offerte da oltre 100 aziende, Indeed e LinkedIn
      </TooltipContent>
    </Tooltip>
  )
}

/** Web version: offers are collected every night, so instead of the button it says how fresh they are. */
export function DataUpdated() {
  const { data: overview } = useOverview()
  const last = overview?.lastRun?.finished
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground">
      <CalendarClock className="size-4" />
      {last ? `Offerte aggiornate ${ago(last)}` : 'Offerte in arrivo'} · nuove ogni notte
    </p>
  )
}
