import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AlertTriangle, ArrowLeft, Check, ClipboardCopy, Clock, ExternalLink, FolderOpen, Loader2, MoreHorizontal, PartyPopper,
  Send, Sparkles, X,
} from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { STATUSES, type JobDetail, type Status } from '@shared/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { CompanyMark, ScoreBadge, SectorTag, StatusBadge } from '@/components/job-bits'
import { Page } from '@/components/page'
import { TaskDialog } from '@/components/tasks-indicator'
import { useMove } from '@/lib/actions'
import {
  useAgentName, useJob, useOpenFolder, usePackageText, useQueueSpot, useSaveDescription, useSaveNotes, useTailor, useTasks,
  useRoleLabels,
} from '@/lib/api'
import { toBlocks, splitLinks } from '@/lib/description'
import { LEVEL_LABEL, STATUS_LABEL, ago, place, reasonLabel } from '@/lib/format'
import { WEB } from '@/lib/mode'
import { cn } from '@/lib/utils'

export function JobPage() {
  const roles = useRoleLabels()
  const id = Number(useParams().id)
  const { data: job, isLoading, error } = useJob(id)
  const navigate = useNavigate()
  const [tab, setTab] = useState<string | null>(null)

  if (isLoading) {
    return (
      <Page>
        <Skeleton className="h-5 w-24" />
        <Skeleton className="mt-6 h-28 w-full" />
        <Skeleton className="mt-6 h-24 w-full" />
        <Skeleton className="mt-6 h-96 w-full" />
      </Page>
    )
  }
  if (error || !job) {
    return (
      <Page>
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>Offerta non trovata</AlertTitle>
          <AlertDescription>{error?.message}</AlertDescription>
        </Alert>
      </Page>
    )
  }

  const pkg = job.package.files
  return (
    <Page>
      <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/offerte'))}>
        <ArrowLeft data-icon="inline-start" /> Indietro
      </Button>

      {/* phone: logo and score share the first line, the title gets the full width below;
          wider screens: logo, title, score side by side */}
      <header className="mt-4 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-5 gap-y-4 sm:items-start">
        <div className="col-start-1 row-start-1">
          <CompanyMark name={job.company} size="lg" />
        </div>
        <div className="col-span-3 row-start-2 min-w-0 sm:col-span-1 sm:col-start-2 sm:row-start-1">
          <h1 className="text-2xl font-semibold text-balance sm:text-3xl">{job.title}</h1>
          <p className="mt-1.5 text-muted-foreground">
            <span className="font-medium text-foreground">{job.company}</span> · {place(job.location, job.countries)}
            {job.postedAt && <> · pubblicata {ago(job.postedAt)}</>}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <StatusBadge status={job.status} />
            <Badge variant="outline" className="h-6 rounded-[6px] px-2.5 font-normal">{LEVEL_LABEL[job.level]}</Badge>
            <Badge variant="outline" className="h-6 rounded-[6px] px-2.5 font-normal">{roles[job.track] ?? job.track}</Badge>
            <SectorTag sector={job.sector} withLabel className="px-1" />
            {!job.active && <Badge variant="destructive" className="h-6 rounded-[6px] px-2.5">Non più online</Badge>}
          </div>
        </div>
        <div className="col-start-3 row-start-1 flex items-center gap-3 sm:flex-col sm:items-end">
          <div className="text-right">
            <ScoreBadge score={job.score} className="h-10 min-w-14 text-lg" />
            <p className="mt-1 text-xs text-muted-foreground">compatibilità</p>
          </div>
        </div>
      </header>

      <Journey status={job.status} />
      <NextStep job={job} showReport={() => setTab('report')} />

      <Tabs value={tab ?? (pkg.cv ? 'cv' : 'annuncio')} onValueChange={setTab} className="mt-8">
        <TabsList className="w-full justify-start overflow-x-auto border-b [&>button]:flex-none [&>button]:px-4" variant="line">
          <TabsTrigger value="annuncio">Annuncio</TabsTrigger>
          {pkg.cv && <TabsTrigger value="cv">CV</TabsTrigger>}
          {pkg.letter && <TabsTrigger value="letter">Lettera</TabsTrigger>}
          {pkg.answers && <TabsTrigger value="answers">Risposte</TabsTrigger>}
          {pkg.outreach && <TabsTrigger value="outreach">Messaggi</TabsTrigger>}
          {pkg.report && <TabsTrigger value="report">Analisi</TabsTrigger>}
          <TabsTrigger value="notes">Note</TabsTrigger>
        </TabsList>
        <TabsContent value="annuncio" className="mt-6"><Posting job={job} /></TabsContent>
        {pkg.cv && <TabsContent value="cv" className="mt-6"><Pdf job={job} kind="cv" /></TabsContent>}
        {pkg.letter && <TabsContent value="letter" className="mt-6"><Pdf job={job} kind="letter" /></TabsContent>}
        {pkg.answers && (
          <TabsContent value="answers" className="mt-6">
            <Copyable job={job} name="answers" intro="Le risposte ai campi del modulo di candidatura. Copiale una per una." />
          </TabsContent>
        )}
        {pkg.outreach && (
          <TabsContent value="outreach" className="mt-6">
            <Copyable job={job} name="outreach" intro="Messaggi per contattare il recruiter o il team su LinkedIn o per email." />
          </TabsContent>
        )}
        {pkg.report && <TabsContent value="report" className="mt-6"><Report job={job} /></TabsContent>}
        <TabsContent value="notes" className="mt-6"><Notes job={job} /></TabsContent>
      </Tabs>
    </Page>
  )
}

// ---------------------------------------------------------------- progress
const JOURNEY: { label: string; statuses: Status[] }[] = WEB
  ? [ // web version: no package to prepare, you apply straight away
      { label: 'Valuta', statuses: ['new'] },
      { label: 'Invia', statuses: ['shortlisted', 'prepared'] },
      { label: 'In attesa', statuses: ['applied'] },
      { label: 'Colloquio', statuses: ['interview', 'offer'] },
    ]
  : [
      { label: 'Valuta', statuses: ['new'] },
      { label: 'Prepara', statuses: ['shortlisted'] },
      { label: 'Invia', statuses: ['prepared'] },
      { label: 'In attesa', statuses: ['applied'] },
      { label: 'Colloquio', statuses: ['interview', 'offer'] },
    ]

function Journey({ status }: { status: Status }) {
  if (status === 'ignored' || status === 'rejected') return null
  const current = JOURNEY.findIndex((s) => s.statuses.includes(status))
  return (
    <ol className={cn('mt-8 grid gap-2', JOURNEY.length === 5 ? 'grid-cols-5' : 'grid-cols-4')} aria-label="Avanzamento">
      {JOURNEY.map((s, i) => (
        <li key={s.label} aria-current={i === current ? 'step' : undefined}>
          <div className={cn('h-1.5 rounded-full', i <= current ? 'bg-primary' : 'bg-muted')} />
          <p className={cn('mt-2 text-xs', i === current ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
            {s.label}
          </p>
        </li>
      ))}
    </ol>
  )
}

// ---------------------------------------------------------------- next step
function NextStep({ job, showReport }: { job: JobDetail; showReport: () => void }) {
  const move = useMove()
  const tailor = useTailor()
  const openFolder = useOpenFolder()
  const agent = useAgentName()
  const { data: tasks } = useTasks()
  const [log, setLog] = useState<string | null>(null)
  const task = tasks?.find((t) => t.kind === 'tailor' && t.jobId === job.id && t.status === 'running')
  const spot = useQueueSpot(job.id)
  const applyUrl = job.applyUrl || job.url
  const report = usePackageText(job.id, 'report', !!job.package.files.report && ['shortlisted', 'prepared'].includes(job.status))
  const blocker = report.data?.markdown
    .split('\n')
    .find((l) => /^#{2,3}\s/.test(l) && /⛔|bloccant/i.test(l))
    ?.replace(/^#+\s*(⛔\s*)?/, '')
    .replace(/^segnale bloccante:\s*/i, '')

  let icon: ReactNode = <Sparkles />
  let title = ''
  let text: ReactNode = ''
  let buttons: ReactNode = null

  if (job.tailoring || task || spot === 'running') {
    icon = <Loader2 className="animate-spin" />
    title = `${agent} sta preparando il pacchetto`
    text = <span className="line-clamp-1">{task?.last || 'Avvio…'}</span>
    buttons = task && <Button variant="outline" size="xl" onClick={() => setLog(task.id)}>Vedi i passaggi</Button>
  } else {
    switch (job.status) {
      case 'new':
        title = 'Ti interessa questa offerta?'
        text = WEB
          ? 'Se sì, la sposti in Candidature e ti candidi. Se no, scartala: puoi sempre recuperarla.'
          : 'Se sì, la sposti in Candidature e prepari il pacchetto. Se no, scartala: puoi sempre recuperarla.'
        buttons = (
          <>
            <Button variant="outline" size="xl" onClick={() => move(job, 'ignored')}><X data-icon="inline-start" /> Scarta</Button>
            <Button size="xl" onClick={() => move(job, 'shortlisted')}><Check data-icon="inline-start" /> Mi interessa</Button>
          </>
        )
        break
      case 'shortlisted':
        if (WEB) {
          // no packages online yet: you apply with your own CV
          icon = <Send />
          title = 'Candidati sul sito'
          text = 'Il pacchetto su misura (CV, lettera, risposte) arriva più avanti nella versione web. Per ora candidati con il tuo CV, poi segnala come inviata.'
          buttons = (
            <>
              <Button asChild variant="outline" size="xl"><a href={applyUrl} target="_blank" rel="noreferrer">Vai alla candidatura <ExternalLink data-icon="inline-end" /></a></Button>
              <Button size="xl" onClick={() => move(job, 'applied')}><Check data-icon="inline-start" /> Ho inviato</Button>
            </>
          )
        } else if (!job.description) {
          icon = <AlertTriangle />
          title = 'Manca il testo dell’annuncio'
          text = 'Aprilo sul sito, copia tutta la descrizione e incollala qui sotto nella scheda Annuncio. Poi potrai preparare il pacchetto.'
          buttons = <Button asChild variant="outline" size="xl"><a href={job.url} target="_blank" rel="noreferrer">Apri annuncio <ExternalLink data-icon="inline-end" /></a></Button>
        } else if (typeof spot === 'number') {
          icon = <Clock />
          title = spot === 1 ? 'In coda: è la prossima' : `In coda: ${spot}ª`
          text = `${agent} prepara un pacchetto alla volta e parte da solo con questa appena finisce le altre. Non devi fare niente.`
        } else {
          title = 'Prepara il pacchetto su misura'
          text = `${agent} scrive CV, lettera, risposte ai moduli e messaggi per i recruiter, usando solo esperienze vere del tuo profilo. Servono 3–5 minuti.`
          buttons = (
            <Button size="xl" onClick={() => tailor.mutate(job.id)} disabled={tailor.isPending}>
              <Sparkles data-icon="inline-start" /> Prepara con {agent}
            </Button>
          )
        }
        break
      case 'prepared':
        icon = <Send />
        title = 'Rileggi e candidati'
        text = 'Controlla CV e lettera qui sotto, poi candidati sul sito dell’azienda usando le risposte già pronte. Alla fine segnala come inviata.'
        buttons = (
          <>
            <Button asChild variant="outline" size="xl"><a href={applyUrl} target="_blank" rel="noreferrer">Vai alla candidatura <ExternalLink data-icon="inline-end" /></a></Button>
            <Button size="xl" onClick={() => move(job, 'applied')}><Check data-icon="inline-start" /> Ho inviato</Button>
          </>
        )
        break
      case 'applied':
        icon = <Send />
        title = 'In attesa di risposta'
        text = 'Quando l’azienda ti risponde, aggiorna qui. Se dopo 10 giorni tace, usa un messaggio di follow-up dalla scheda Messaggi.'
        buttons = (
          <>
            <Button variant="outline" size="xl" onClick={() => move(job, 'rejected')}>Rifiutata</Button>
            <Button size="xl" onClick={() => move(job, 'interview')}>Ho un colloquio</Button>
          </>
        )
        break
      case 'interview':
        icon = <PartyPopper />
        title = 'Hai un colloquio'
        text = 'Rileggi l’analisi: trovi punti forti, lacune e le domande probabili. Aggiorna quando arriva l’esito.'
        buttons = (
          <>
            <Button variant="outline" size="xl" onClick={() => move(job, 'rejected')}>Rifiutata</Button>
            <Button size="xl" onClick={() => move(job, 'offer')}>Offerta ricevuta</Button>
          </>
        )
        break
      case 'offer':
        icon = <PartyPopper />
        title = 'Offerta ricevuta. Complimenti!'
        text = 'Confrontala con le altre prima di accettare: stipendio, durata, sede e cosa impareresti.'
        break
      default:
        icon = <X />
        title = job.status === 'ignored' ? 'Hai scartato questa offerta' : 'Candidatura chiusa'
        text = job.status === 'ignored' ? 'Se hai cambiato idea, riportala tra quelle da valutare.' : 'Succede a tutti: ogni candidatura ti allena per la prossima.'
        buttons = job.status === 'ignored' && (
          <Button variant="outline" size="xl" onClick={() => move(job, 'new')}>Riporta tra le offerte</Button>
        )
    }
  }

  return (
    <Card className="mt-6 bg-peach">
      <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:p-6">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-ink brut-sm [&_svg]:size-5">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{title}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{text}</p>
          {blocker && (
            <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-amber-500/12 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
              <AlertTriangle className="size-4 shrink-0" />
              <span>
                <span className="font-semibold">Prima di inviare:</span> {blocker}
              </span>
              <button onClick={showReport} className="font-semibold underline underline-offset-2">Leggi l’analisi</button>
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {buttons}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-lg" aria-label="Altre azioni"><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuItem asChild>
                <a href={job.url} target="_blank" rel="noreferrer"><ExternalLink /> Apri l’annuncio originale</a>
              </DropdownMenuItem>
              {job.package.dir && (
                <DropdownMenuItem onClick={() => openFolder.mutate(job.id)}><FolderOpen /> Apri la cartella dei file</DropdownMenuItem>
              )}
              {job.package.dir && job.status !== 'new' && (
                <DropdownMenuItem disabled={!!task || spot !== null || !job.description} onClick={() => tailor.mutate(job.id)}>
                  <Sparkles /> Rifai il pacchetto con {agent}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Cambia stato</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={job.status} onValueChange={(v) => move(job, v as Status)}>
                {STATUSES.map((s) => (
                  <DropdownMenuRadioItem key={s} value={s}>{STATUS_LABEL[s]}</DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </CardContent>
      <TaskDialog id={log} onClose={() => setLog(null)} />
    </Card>
  )
}

// ---------------------------------------------------------------- tabs
/** The posting's text with its headings, paragraphs, lists and links, at a comfortable line length. */
function Description({ text }: { text: string }) {
  const linked = (t: string) =>
    splitLinks(t).map((part, i) =>
      part.href ? (
        <a key={i} href={part.href} target="_blank" rel="noreferrer" className="text-primary-strong underline underline-offset-2 [overflow-wrap:anywhere]">
          {part.text}
        </a>
      ) : (
        part.text
      ),
    )
  return (
    <div className="rounded-xl border bg-card p-4 text-[15px] leading-7 sm:p-6">
      <div className="max-w-[70ch] space-y-3">
        {toBlocks(text).map((b, i) =>
          b.kind === 'heading' ? (
            <h3 key={i} className="pt-3 font-heading text-base font-semibold first:pt-0">{b.text}</h3>
          ) : b.kind === 'list' ? (
            <ul key={i} className="list-disc space-y-1.5 pl-5 marker:text-primary-strong">
              {b.items.map((it, j) => <li key={j}>{linked(it)}</li>)}
            </ul>
          ) : (
            <p key={i}>{linked(b.text)}</p>
          ),
        )}
      </div>
    </div>
  )
}

function Posting({ job }: { job: JobDetail }) {
  // "+30 tirocinio", and the ceiling line "max 40: serve il visto (US)", shown as "≤40"
  const points = (r: string) => /^([+-]\d+)\s+(.*)$/.exec(r) ?? /^max (\d+): (.*)$/.exec(r)?.map((x, i) => (i === 1 ? `≤${x}` : x))
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0">
        {job.description ? (
          <Description text={job.description} />
        ) : WEB ? (
          <Card>
            <CardHeader>
              <CardTitle>Testo dell’annuncio non disponibile</CardTitle>
              <p className="text-sm text-muted-foreground">
                Questa offerta è arrivata senza descrizione (succede con LinkedIn e Indeed): il punteggio viene solo dal titolo.{' '}
                <a href={job.url} target="_blank" rel="noreferrer" className="font-medium text-primary-strong hover:underline">Apri l’annuncio</a>{' '}
                per leggerlo.
              </p>
            </CardHeader>
          </Card>
        ) : (
          <PasteDescription job={job} />
        )}
      </div>
      <aside className="space-y-4">
        <Card>
          <CardHeader className="pb-0">
            <CardTitle className="text-sm">Perché questo punteggio</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {job.reasons.map((r) => {
                const m = points(r)
                const neg = m?.[1].startsWith('-') || m?.[1].startsWith('≤')
                return (
                  <li key={r} className="flex gap-3">
                    <span className={cn('tabular w-9 shrink-0 text-right font-semibold', neg ? 'text-destructive' : 'text-primary-strong')}>
                      {m ? m[1] : ''}
                    </span>
                    <span className="text-muted-foreground">{reasonLabel(m ? m[2] : r)}</span>
                  </li>
                )
              })}
            </ul>
          </CardContent>
        </Card>
        {job.flags.length > 0 && (
          <Card>
            <CardHeader className="pb-0">
              <CardTitle className="flex items-center gap-2 text-sm">
                <AlertTriangle className="size-4 text-amber-600" /> Da controllare
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="list-disc space-y-1 pl-4 text-sm text-muted-foreground">
                {job.flags.map((f) => <li key={f}>{f}</li>)}
              </ul>
            </CardContent>
          </Card>
        )}
        <Card>
          <CardContent className="space-y-2 text-sm">
            <Detail label="Sedi">{job.locations.join(' · ') || '—'}</Detail>
            {job.department && <Detail label="Team">{job.department}</Detail>}
            <Detail label="Fonte">{job.source.replace('jobspy:', '')}</Detail>
            <Detail label="Trovata">{ago(job.firstSeen)}</Detail>
            <a href={job.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 pt-1 font-medium text-primary-strong hover:underline">
              Apri l’annuncio originale <ExternalLink className="size-3.5" />
            </a>
          </CardContent>
        </Card>
      </aside>
    </div>
  )
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="w-16 shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words">{children}</span>
    </div>
  )
}

function PasteDescription({ job }: { job: JobDetail }) {
  const [text, setText] = useState('')
  const save = useSaveDescription(job.id)
  const agent = useAgentName()
  return (
    <Card>
      <CardHeader>
        <CardTitle>Incolla il testo dell’annuncio</CardTitle>
        <p className="text-sm text-muted-foreground">
          Questa offerta è arrivata senza descrizione (succede con LinkedIn e Indeed).{' '}
          <a href={job.url} target="_blank" rel="noreferrer" className="font-medium text-primary-strong hover:underline">Apri l’annuncio</a>,
          copia tutto il testo e incollalo qui: ricalcolo il punteggio e {agent} potrà usarlo.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Incolla qui la descrizione completa…"
          className="min-h-56"
          aria-label="Testo dell'annuncio"
        />
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            {text.trim().length < 80 ? 'Servono almeno 80 caratteri' : `${text.trim().length} caratteri`}
          </span>
          <Button size="lg" disabled={text.trim().length < 80 || save.isPending} onClick={() => save.mutate(text)}>
            {save.isPending && <Loader2 className="animate-spin" data-icon="inline-start" />} Salva annuncio
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

function Pdf({ job, kind }: { job: JobDetail; kind: 'cv' | 'letter' }) {
  const openFolder = useOpenFolder()
  const src = `/api/jobs/${job.id}/pdf/${kind}`
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {kind === 'cv' ? 'Il CV adattato a questa offerta, una pagina.' : 'La lettera di presentazione per questa offerta.'} Il file è pronto da allegare.
        </p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => openFolder.mutate(job.id)}><FolderOpen data-icon="inline-start" /> Apri cartella</Button>
          <Button asChild variant="outline"><a href={src} target="_blank" rel="noreferrer">Apri a schermo intero <ExternalLink data-icon="inline-end" /></a></Button>
        </div>
      </div>
      <iframe
        title={kind === 'cv' ? 'CV' : 'Lettera'}
        src={`${src}#view=FitH&navpanes=0`}
        className="h-[78vh] w-full rounded-xl border bg-muted"
      />
    </div>
  )
}

function Copyable({ job, name, intro }: { job: JobDetail; name: 'answers' | 'outreach'; intro: string }) {
  const { data, isLoading } = usePackageText(job.id, name, true)
  if (isLoading) return <Skeleton className="h-64 w-full" />
  if (!data?.sections.length) return <Markdown text={data?.markdown ?? ''} />
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{intro}</p>
      {data.sections.map((s) => (
        <Card key={s.title}>
          <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
            <CardTitle className="text-base leading-snug">{s.title}</CardTitle>
            {s.text && <CopyButton text={s.text} />}
          </CardHeader>
          <CardContent className="space-y-3">
            {s.text && <p className="text-[15px] leading-7 whitespace-pre-line">{s.text}</p>}
            {s.note && (
              <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">{s.note}</p>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <Button
      variant="outline"
      size="sm"
      className="shrink-0"
      onClick={async () => {
        await navigator.clipboard.writeText(text)
        setDone(true)
        toast.success('Copiato')
        setTimeout(() => setDone(false), 1500)
      }}
    >
      {done ? <Check data-icon="inline-start" /> : <ClipboardCopy data-icon="inline-start" />}
      {done ? 'Copiato' : 'Copia'}
    </Button>
  )
}

function Report({ job }: { job: JobDetail }) {
  const { data, isLoading } = usePackageText(job.id, 'report', true)
  if (isLoading) return <Skeleton className="h-96 w-full" />
  return <Markdown text={data?.markdown ?? ''} />
}

function Markdown({ text }: { text: string }) {
  return (
    <div className="prose prose-neutral max-w-none rounded-xl border bg-card p-6 dark:prose-invert prose-headings:tracking-tight prose-h1:text-2xl prose-h2:text-xl prose-h2:mt-8 prose-a:text-primary-strong prose-table:text-sm">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  )
}

function Notes({ job }: { job: JobDetail }) {
  const [text, setText] = useState(job.notes)
  const save = useSaveNotes(job.id)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const t = setTimeout(() => save.mutate(text), 700)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])
  return (
    <div className="space-y-2">
      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Contatti, date dei colloqui, cosa ti hanno chiesto…"
        className="min-h-64 text-[15px]"
        aria-label="Note"
      />
      <p className="text-xs text-muted-foreground">{save.isPending ? 'Salvo…' : save.isSuccess ? 'Salvato' : 'Le note si salvano da sole.'}</p>
    </div>
  )
}
