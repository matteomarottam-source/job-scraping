import { AlertTriangle, ArrowRight, BriefcaseBusiness, Loader2, Sparkles } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import type { JobSummary, Status } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { CompanyMark, StatusBadge } from '@/components/job-bits'
import { Page, PageHeader } from '@/components/page'
import { useMove } from '@/lib/actions'
import { useJobs, useOverview, useTailor, useTasks } from '@/lib/api'
import { ago, place } from '@/lib/format'
import { cn } from '@/lib/utils'

const STAGES: { key: string; label: string; statuses: Status[]; empty: string }[] = [
  { key: 'shortlisted', label: 'Da preparare', statuses: ['shortlisted'], empty: 'Scegli le offerte che ti interessano in Offerte: arrivano qui.' },
  { key: 'prepared', label: 'Pronte da inviare', statuses: ['prepared'], empty: 'Quando Claude finisce un pacchetto, lo trovi qui da rileggere e inviare.' },
  { key: 'applied', label: 'Inviate', statuses: ['applied'], empty: 'Le candidature inviate in attesa di risposta.' },
  { key: 'interview', label: 'Colloqui', statuses: ['interview'], empty: 'Qui finiscono le aziende che ti chiamano.' },
  { key: 'closed', label: 'Esito', statuses: ['offer', 'rejected'], empty: 'Offerte ricevute e candidature chiuse.' },
]

export function ApplicationsPage() {
  const [params, setParams] = useSearchParams()
  const { data: overview } = useOverview()
  const stage = STAGES.find((s) => s.key === params.get('fase')) ?? STAGES[0]
  const { data, isLoading } = useJobs({ status: stage.statuses.join(','), sort: 'updated', limit: 200 })
  const count = (s: (typeof STAGES)[number]) => s.statuses.reduce((n, st) => n + (overview?.byStatus[st] ?? 0), 0)

  return (
    <Page>
      <PageHeader title="Candidature" description="Ogni offerta scelta passa da qui: prepara, invia, segui la risposta." />

      <nav aria-label="Fasi" className="-mx-1 overflow-x-auto pb-1">
        <ol className="flex min-w-max items-center gap-1 px-1">
          {STAGES.map((s, i) => {
            const active = s.key === stage.key
            return (
              <li key={s.key} className="flex items-center gap-1">
                {i > 0 && <ArrowRight className="size-3.5 text-muted-foreground/60" aria-hidden />}
                <button
                  onClick={() => setParams(s.key === 'shortlisted' ? {} : { fase: s.key }, { replace: true })}
                  aria-current={active ? 'step' : undefined}
                  className={cn(
                    'flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors',
                    active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  {s.label}
                  <span
                    className={cn(
                      'tabular rounded-full px-1.5 text-xs',
                      active ? 'bg-primary-foreground/20' : 'bg-muted text-foreground',
                    )}
                  >
                    {count(s)}
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      </nav>

      <div className="mt-6">
        {isLoading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 w-full" />)}
          </div>
        ) : data?.items.length ? (
          <ul className="space-y-3">
            {data.items.map((job) => <ApplicationCard key={job.id} job={job} />)}
          </ul>
        ) : (
          <Card>
            <Empty className="py-14">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <BriefcaseBusiness />
                </EmptyMedia>
                <EmptyTitle>Nessuna candidatura in “{stage.label}”</EmptyTitle>
                <EmptyDescription>{stage.empty}</EmptyDescription>
              </EmptyHeader>
              {stage.key === 'shortlisted' && (
                <EmptyContent>
                  <Button asChild size="lg">
                    <Link to="/offerte">Vai alle offerte</Link>
                  </Button>
                </EmptyContent>
              )}
            </Empty>
          </Card>
        )}
      </div>
    </Page>
  )
}

function ApplicationCard({ job }: { job: JobSummary }) {
  const move = useMove()
  const tailor = useTailor()
  const { data: tasks } = useTasks()
  const task = tasks?.find((t) => t.kind === 'tailor' && t.jobId === job.id && t.status === 'running')
  const busy = tasks?.some((t) => t.kind === 'tailor' && t.status === 'running')

  let hint: React.ReactNode = null
  let actions: React.ReactNode = null
  switch (job.status) {
    case 'shortlisted':
      if (task) {
        hint = (
          <span className="flex items-center gap-1.5 text-primary">
            <Loader2 className="size-3.5 animate-spin" /> Claude sta preparando il pacchetto…
          </span>
        )
      } else if (!job.hasDescription) {
        hint = (
          <span className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
            <AlertTriangle className="size-3.5" /> Manca il testo dell’annuncio: aprila e incollalo
          </span>
        )
        actions = <Button asChild variant="outline"><Link to={`/offerte/${job.id}`}>Apri</Link></Button>
      } else {
        actions = (
          <Button onClick={() => tailor.mutate(job.id)} disabled={busy || tailor.isPending}>
            <Sparkles data-icon="inline-start" /> Prepara con Claude
          </Button>
        )
        if (busy) hint = 'In coda: Claude prepara un pacchetto alla volta'
      }
      break
    case 'prepared':
      hint = job.statusAt ? `Pacchetto pronto ${ago(job.statusAt)}` : 'Pacchetto pronto'
      actions = <Button asChild><Link to={`/offerte/${job.id}`}>Rivedi e invia</Link></Button>
      break
    case 'applied':
      hint = job.statusAt ? `Inviata ${ago(job.statusAt)}` : 'Inviata'
      actions = (
        <>
          <Button variant="ghost" onClick={() => move(job, 'rejected')}>Rifiutata</Button>
          <Button variant="outline" onClick={() => move(job, 'interview')}>Ho un colloquio</Button>
        </>
      )
      break
    case 'interview':
      hint = job.statusAt ? `Colloquio dal ${new Date(job.statusAt).toLocaleDateString('it-IT')}` : null
      actions = (
        <>
          <Button variant="ghost" onClick={() => move(job, 'rejected')}>Rifiutata</Button>
          <Button variant="outline" onClick={() => move(job, 'offer')}>Offerta ricevuta</Button>
        </>
      )
      break
    default:
      actions = <StatusBadge status={job.status} />
  }

  return (
    <li>
      <Card className="relative flex flex-row items-center gap-4 px-5 py-4 transition-colors hover:bg-accent/40">
        <CompanyMark name={job.company} />
        <div className="min-w-0 flex-1">
          <Link to={`/offerte/${job.id}`} className="block truncate font-medium after:absolute after:inset-0">
            {job.title}
          </Link>
          <p className="truncate text-sm text-muted-foreground">
            {job.company} · {place(job.location, job.countries)}
          </p>
          {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
        </div>
        <div className="relative z-10 flex shrink-0 items-center gap-2">{actions}</div>
      </Card>
    </li>
  )
}
