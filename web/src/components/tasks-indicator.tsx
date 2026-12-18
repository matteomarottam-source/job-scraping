// Shows what is running in the background (collection, the agent preparing a package or the profile) and its live log.

import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, CircleX, Loader2 } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import type { PublicTask } from '@shared/types'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar'
import { useTask, useTasks } from '@/lib/api'

export function TasksIndicator() {
  const { data: tasks = [] } = useTasks()
  const [open, setOpen] = useState<string | null>(null)
  useFinishedToasts(tasks)

  const recent = tasks.filter((t) => t.status === 'running' || (t.finished && Date.now() - t.finished < 10 * 60_000))
  if (!recent.length) return null

  return (
    <>
      <SidebarMenu>
        {recent.slice(0, 3).map((t) => (
          <SidebarMenuItem key={t.id}>
            <SidebarMenuButton onClick={() => setOpen(t.id)} tooltip={t.label} className="h-auto py-2">
              <TaskIcon task={t} />
              <span className="grid min-w-0 leading-tight">
                <span className="truncate text-sm">{t.label}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {t.status === 'running' ? t.last || 'Avvio…' : t.status === 'done' ? 'Completato' : 'Non riuscito'}
                </span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
      <TaskDialog id={open} onClose={() => setOpen(null)} />
    </>
  )
}

function TaskIcon({ task }: { task: PublicTask }) {
  if (task.status === 'running') return <Loader2 className="animate-spin text-primary-strong" />
  if (task.status === 'done') return <CheckCircle2 className="text-primary-strong" />
  return <CircleX className="text-destructive" />
}

export function TaskDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data } = useTask(id)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => end.current?.scrollIntoView({ block: 'end' }), [data?.log?.length])
  return (
    <Dialog open={!!id} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{data?.label ?? 'Attività'}</DialogTitle>
          <DialogDescription>
            {data?.status === 'running' ? 'In corso: il registro si aggiorna da solo.' : data?.status === 'done' ? 'Completata.' : 'Terminata con un errore.'}
          </DialogDescription>
        </DialogHeader>
        <ScrollArea className="h-96 rounded-lg border bg-muted/40">
          <div className="p-3 font-mono text-xs leading-relaxed">
            {(data?.log ?? []).map((line, i) => (
              <div key={i} className="break-words whitespace-pre-wrap">{line}</div>
            ))}
            <div ref={end} />
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  )
}

/** A toast (and fresh data) when a background task finishes. */
function useFinishedToasts(tasks: PublicTask[]) {
  const qc = useQueryClient()
  const seen = useRef<Map<string, string>>(new Map())
  useEffect(() => {
    for (const t of tasks) {
      const before = seen.current.get(t.id)
      seen.current.set(t.id, t.status)
      if (before === 'running' && t.status !== 'running') {
        qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'task' })
        if (t.status === 'done') {
          const done = { tailor: 'Pacchetto pronto', onboard: 'Profilo aggiornato', rescore: 'Punteggi ricalcolati', collect: 'Raccolta completata' }
          toast.success(done[t.kind] ?? 'Completato', { description: t.label })
        } else {
          toast.error(`${t.label}: non riuscito`, { description: t.last })
        }
      }
    }
  }, [tasks, qc])
}
