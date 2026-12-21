import { useEffect, useRef } from 'react'
import { AlertTriangle, ArrowRight, BriefcaseBusiness, Clock, Loader2, RotateCcw, Sparkles } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import type { JobSummary, Status } from '@shared/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { CompanyMark, SectorTag, StatusBadge } from '@/components/job-bits'
import { Page, PageHeader } from '@/components/page'
import { useMove } from '@/lib/actions'
import { useAgentName, useJobs, useOverview, useQueueSpot, useTailor, useTailorAll, useTailorQueue, useTasks } from '@/lib/api'
import { ago, place } from '@/lib/format'
import { WEB } from '@/lib/mode'
import { cn } from '@/lib/utils'

const ALL_STAGES: { key: string; label: string; statuses: Status[]; empty: string }[] = [
  { key: 'shortlisted', label: 'Da preparare', statuses: ['shortlisted'], empty: 'Scegli le offerte che ti interessano in Offerte: arrivano qui.' },
  { key: 'prepared', label: 'Pronte da inviare', statuses: ['prepared'], empty: 'Quando un pacchetto è pronto, lo trovi qui da rileggere e inviare.' },
  { key: 'applied', label: 'Inviate', statuses: ['applied'], empty: 'Le candidature inviate in attesa di risposta.' },
  { key: 'interview', label: 'Colloqui', statuses: ['interview'], empty: 'Qui finiscono le aziende che ti chiamano.' },
  { key: 'closed', label: 'Esito', statuses: ['offer', 'rejected'], empty: 'Offerte ricevute e candidature chiuse.' },
]
// Web version: no packages yet, so nothing is ever "ready to send": you apply straight from your choices.
const STAGES = WEB
  ? ALL_STAGES.filter((st) => st.key !== 'prepared')
    .map((st) => (st.key === 'shortlisted' ? { ...st, label: 'Da inviare' } : st))
  : ALL_STAGES

export function ApplicationsPage() {
  const [params, setParams] = useSearchParams()
  const { data: overview } = useOverview()
  const stage = STAGES.find((s) => s.key === params.get('fase')) ?? STAGES[0]
  const { data, isLoading } = useJobs({ status: stage.statuses.join(','), sort: 'updated', limit: 200 })
  const { data: q } = useTailorQueue()
  // In "Da preparare" the list follows the agent's queue: the one being prepared, then the next ones.
  const rank = (id: number) => (q?.running === id ? -1 : (q?.queue.indexOf(id) ?? -1) >= 0 ? q!.queue.indexOf(id) : 1e9)
  const items = stage.key === 'shortlisted' && data
    ? [...data.items].sort((a, b) => rank(a.id) - rank(b.id))
    : data?.items
  const stagesRef = useRef<HTMLElement>(null)
  useEffect(() => {
    stagesRef.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [stage.key])
  const count = (s: (typeof STAGES)[number]) => s.statuses.reduce((n, st) => n + (overview?.byStatus[st] ?? 0), 0)

  return (
    <Page>
      <PageHeader title="Candidature" description={`Ogni offerta scelta passa da qui: ${WEB ? 'candidati' : 'prepara, invia'}, segui la risposta.`} />

      {/* phone: the stages scroll sideways, edge to edge, and the chosen one is kept in view */}
      <nav ref={stagesRef} aria-label="Fasi" className="-mx-4 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:-mx-1 sm:px-1">
        <ol className="flex min-w-max items-center gap-1">
          {STAGES.map((s, i) => {
            const active = s.key === stage.key
            return (
              <li key={s.key} className="flex items-center gap-1">
                {i > 0 && <ArrowRight className="size-3.5 text-muted-foreground/60" aria-hidden />}
                <button
                  onClick={() => setParams(s.key === 'shortlisted' ? {} : { fase: s.key }, { replace: true })}
                  aria-current={active ? 'step' : undefined}
                  className={cn(
                    'flex h-10 items-center gap-2 rounded-[10px] px-4 text-sm font-medium transition-colors',
                    active ? 'bg-ink text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  {s.label}
                  <span
                    className={cn(
                      'tabular rounded-[4px] px-1.5 text-xs',
                      active ? 'bg-white/20' : 'bg-muted text-foreground',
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

      {stage.key === 'shortlisted' && !WEB && <QueueBar />}

      <div className="mt-6">
        {isLoading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 w-full" />)}
          </div>
        ) : items?.length ? (
          <ul className="space-y-3">
            {items.map((job) => <ApplicationCard key={job.id} job={job} />)}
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

/** The agent works through "Da preparare" on its own: this says how far it is, or starts the leftovers. */
function QueueBar() {
  const { data: q } = useTailorQueue()
  const all = useTailorAll()
  const agent = useAgentName()
  if (!q) return null
  const waiting = q.queue.length + (q.running ? 1 : 0)
  if (!waiting && !q.unprepared) return null
  return (
    <Card className="mt-6 flex flex-row flex-wrap items-center gap-3 px-4 py-3.5 sm:flex-nowrap sm:px-5">
      {waiting ? <Loader2 className="size-4 shrink-0 animate-spin text-primary-strong" /> : <Sparkles className="size-4 shrink-0 text-primary-strong" />}
      <p className="min-w-0 flex-1 text-sm">
        {waiting ? (
          <>
            <span className="font-medium">{agent} sta preparando {waiting} {waiting === 1 ? 'pacchetto' : 'pacchetti'}</span>
            <span className="text-muted-foreground"> · uno alla volta, in automatico. Puoi chiudere questa pagina.</span>
          </>
        ) : (
          <>
            <span className="font-medium">{q.unprepared} {q.unprepared === 1 ? 'offerta aspetta' : 'offerte aspettano'} il pacchetto</span>
            <span className="text-muted-foreground"> · quelle nuove partono da sole quando le accetti.</span>
          </>
        )}
      </p>
      {q.unprepared > 0 && (
        <Button variant={waiting ? 'outline' : 'default'} className="w-full sm:w-auto" onClick={() => all.mutate()} disabled={all.isPending}>
          <Sparkles data-icon="inline-start" /> {waiting ? `Aggiungi le altre ${q.unprepared}` : `Prepara tutte (${q.unprepared})`}
        </Button>
      )}
    </Card>
  )
}

function ApplicationCard({ job }: { job: JobSummary }) {
  const move = useMove()
  const tailor = useTailor()
  const spot = useQueueSpot(job.id)
  const agent = useAgentName()
  const { data: tasks } = useTasks()
  const task = tasks?.find((t) => t.kind === 'tailor' && t.jobId === job.id && t.status === 'running')
  const last = tasks?.find((t) => t.kind === 'tailor' && t.jobId === job.id) // newest first

  let hint: React.ReactNode = null
  let actions: React.ReactNode = null
  const notSent = job.status === 'shortlisted' || job.status === 'prepared'
  if (!job.active && notSent) {
    // the company took the ad down before you applied: nothing left to send
    hint = 'Non si può più inviare: puoi scartarla'
    actions = (
      <>
        <Button variant="ghost" onClick={() => move(job, 'ignored')}>Scarta</Button>
        <Button asChild variant="outline"><Link to={`/offerte/${job.id}`}>Apri</Link></Button>
      </>
    )
  } else switch (job.status) {
    case 'shortlisted':
      if (WEB) {
        // no packages online yet: you apply with your own CV
        hint = 'Candidati sul sito dell’azienda, poi segnala come inviata'
        actions = <Button asChild variant="outline"><Link to={`/offerte/${job.id}`}>Apri</Link></Button>
      } else if (task || spot === 'running') {
        hint = (
          <span className="flex items-center gap-1.5 text-primary-strong">
            <Loader2 className="size-3.5 animate-spin" /> {agent} sta preparando il pacchetto…
          </span>
        )
      } else if (typeof spot === 'number') {
        hint = (
          <span className="flex items-center gap-1.5">
            <Clock className="size-3.5" /> In coda{spot === 1 ? ': è la prossima' : ` · ${spot}ª`}
          </span>
        )
      } else if (!job.hasDescription) {
        hint = (
          <span className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
            <AlertTriangle className="size-3.5" /> Manca il testo dell’annuncio: aprila e incollalo
          </span>
        )
        actions = <Button asChild variant="outline"><Link to={`/offerte/${job.id}`}>Apri</Link></Button>
      } else if (last?.status === 'failed') {
        hint = (
          <span className="flex items-center gap-1.5 text-destructive">
            <AlertTriangle className="size-3.5 shrink-0" /> {last.failure?.title ?? `${agent} non è riuscito a finire il pacchetto`}
          </span>
        )
        actions = (
          <Button variant="outline" onClick={() => tailor.mutate(job.id)} disabled={tailor.isPending}>
            <RotateCcw data-icon="inline-start" /> Riprova
          </Button>
        )
      } else if (job.hasPackage) {
        hint = 'Pacchetto già pronto: aprila per rileggerlo'
        actions = <Button asChild variant="outline"><Link to={`/offerte/${job.id}`}>Apri</Link></Button>
      } else {
        actions = (
          // white, not orange: the orange call to action on this page is "Prepara tutte"
          <Button variant="outline" onClick={() => tailor.mutate(job.id)} disabled={tailor.isPending}>
            <Sparkles data-icon="inline-start" className="text-primary-strong" /> Prepara con {agent}
          </Button>
        )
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
      <Card className="relative flex flex-row flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 transition-colors hover:bg-accent/40 sm:flex-nowrap sm:px-5">
        <CompanyMark name={job.company} />
        <div className="min-w-0 flex-1">
          <Link to={`/offerte/${job.id}`} className="line-clamp-2 font-medium after:absolute after:inset-0 sm:line-clamp-1">
            {job.title}
          </Link>
          <p className="mt-0.5 flex items-center gap-2 text-sm text-muted-foreground">
            <SectorTag sector={job.sector} />
            <span className="truncate">{job.company} · {place(job.location, job.countries)}</span>
            {!job.active && (
              <Badge variant="outline" className="h-5 shrink-0 rounded-[5px] px-1.5 text-[11px]">Non più online</Badge>
            )}
          </p>
          {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {actions && (
          // phone: the buttons get their own line under the title instead of squeezing it
          <div className="relative z-10 flex w-full shrink-0 items-center justify-end gap-2 sm:w-auto">{actions}</div>
        )}
      </Card>
    </li>
  )
}
