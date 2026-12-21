// Settings: the profile (CV upload and written interview), the agent CLI, and what to look for.
// Everything here ends up in HOME/settings.json; scores are recomputed when it is saved.

import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check, CheckCircle2, Download, FileUp, Globe, HardDrive, Heart, Loader2, LogOut, MessageCircleQuestion, RotateCcw, Save,
  Terminal, ThumbsUp, TriangleAlert, Upload, UserRound, X,
} from 'lucide-react'
import type { AgentInfo, Prefs, SettingsData, Track } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { Page, PageHeader } from '@/components/page'
import {
  logout, useAccount, useAgentName, useExportData, useImportData, useProfile, useResetProfile, useSaveSettings, useSendAnswers,
  useSettings, useStartOnboard, useTasks, useUploadCv,
} from '@/lib/api'
import { SECTORS, SECTOR_LABEL, countryName } from '@/lib/format'
import { WEB } from '@/lib/mode'
import { sectorStyle } from '@/lib/sector-style'
import { cn } from '@/lib/utils'

const EU = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT',
  'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE']
const EUROPE_PLUS = ['CH', 'NO', 'IS', 'LI', 'GB']
const WORLD = ['US', 'CA', 'AE', 'SG', 'AU', 'JP']
const COUNTRY_OPTIONS = [...EU, ...EUROPE_PLUS, ...WORLD]
const byName = (a: string, b: string) => countryName(a).localeCompare(countryName(b), 'it')

const languageNames = new Intl.DisplayNames(['it'], { type: 'language' })
const languageName = (code: string) => {
  try {
    const n = languageNames.of(code) ?? code
    return n.charAt(0).toUpperCase() + n.slice(1)
  } catch {
    return code
  }
}

export function SettingsPage() {
  const { data, isLoading, error } = useSettings()
  return (
    <Page>
      <PageHeader
        title="Impostazioni"
        description={WEB ? 'Cosa stai cercando e i tuoi dati.' : 'Il tuo profilo, l’agente AI che lavora per te e cosa stai cercando.'}
      />
      <div className="grid gap-6">
        {!WEB && <ProfileCard />}
        {isLoading && <Skeleton className="h-96" />}
        {error && <p className="text-destructive">Non riesco a leggere le impostazioni: {error.message}</p>}
        {data && <PrefsForm key={JSON.stringify(data.prefs)} data={data} />}
        {WEB && <DataCard />}
        {WEB && <AccountCard />}
      </div>
    </Page>
  )
}

// ------------------------------------------------------------------ profile: CV and interview
function ProfileCard() {
  const { data: p } = useProfile()
  const upload = useUploadCv()
  const start = useStartOnboard()
  const agent = useAgentName()
  const { data: tasks } = useTasks()
  const input = useRef<HTMLInputElement>(null)
  const [drag, setDrag] = useState(false)
  if (!p) return <Skeleton className="h-48" />

  const live = tasks?.find((t) => t.kind === 'onboard' && t.status === 'running')
  const pick = (f?: File | null) => f && upload.mutate(f)
  const uploader = (
    <>
      <input
        ref={input} type="file" accept=".pdf,.tex,.txt,.md" className="sr-only" aria-label="Scegli il file del CV"
        onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }}
      />
      <Button variant={p.hasMaster ? 'outline' : 'default'} size="xl" disabled={upload.isPending || p.running} onClick={() => input.current?.click()}>
        {upload.isPending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <FileUp data-icon="inline-start" />}
        {p.hasMaster ? 'Carica un CV aggiornato' : 'Carica il CV'}
      </Button>
    </>
  )

  return (
    <Card>
      <CardContent className="p-6">
        <SectionHead
          icon={p.hasMaster ? <CheckCircle2 /> : <FileUp />}
          tone={p.hasMaster ? 'bg-sky' : 'bg-peach'}
          title="Il tuo profilo"
          text={p.hasMaster
            ? 'Tutto ciò che finisce nei CV viene da qui: esperienze, risultati, competenze. Niente viene inventato.'
            : `Carica il tuo CV: ${agent} lo legge, costruisce il profilo e poi ti fa qualche domanda per completarlo.`}
        />

        {p.running ? (
          <div className="mt-5 flex items-start gap-3 rounded-xl bg-muted p-4">
            <Loader2 className="mt-0.5 size-5 shrink-0 animate-spin text-primary-strong" />
            <div className="min-w-0">
              <p className="font-medium">{agent} sta lavorando al tuo profilo</p>
              <p className="truncate text-sm text-muted-foreground">{live?.last || 'Avvio…'}</p>
              <p className="mt-1 text-xs text-muted-foreground">Di solito servono 2–5 minuti. Le domande compaiono qui quando ha finito.</p>
            </div>
          </div>
        ) : p.questions.length ? (
          <>
            <Interview questions={p.questions} />
            {p.hasMaster && (
              <div className="mt-6 flex flex-wrap items-center gap-3 border-t pt-5">
                <span className="flex-1 text-sm text-muted-foreground">Hai caricato un CV vecchio o quello sbagliato?</span>
                {uploader}
                <ResetProfile />
              </div>
            )}
          </>
        ) : !p.hasMaster ? (
          <div
            onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files?.[0]) }}
            className={cn(
              'mt-5 flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-ink/40 p-8 text-center transition-colors',
              drag && 'border-ink bg-sky/30',
            )}
          >
            <p className="text-sm text-muted-foreground">Trascina qui il PDF del CV, oppure</p>
            {uploader}
            <p className="text-xs text-muted-foreground">PDF con testo selezionabile (non una scansione). Resta sul tuo computer.</p>
          </div>
        ) : (
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-success">
              <Check className="size-4" /> Profilo pronto{p.answered ? ` · ${p.answered} risposte date` : ''}
            </span>
            <span className="flex-1" />
            {uploader}
            <Button variant="outline" size="xl" disabled={start.isPending} onClick={() => start.mutate()}>
              <MessageCircleQuestion data-icon="inline-start" /> Altre domande
            </Button>
            <div className="flex w-full flex-wrap items-center gap-3 border-t pt-4">
              <span className="flex-1 text-sm text-muted-foreground">Hai caricato il CV di un’altra persona?</span>
              <ResetProfile />
            </div>
          </div>
        )}

        {p.lastFailed && !p.running && (
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border-[1.5px] border-destructive/40 bg-[#ffe9e4] p-3 text-sm">
            <TriangleAlert className="size-4 text-destructive" />
            <span className="flex-1">L’ultimo giro non è finito bene. Controlla che {agent} sia installato e con l’accesso fatto, poi riprova.</span>
            <Button size="sm" variant="outline" onClick={() => start.mutate()}><RotateCcw data-icon="inline-start" /> Riprova</Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** For a CV that is not the user's: profile, CVs and interview go to the archive, then one starts again. */
function ResetProfile() {
  const reset = useResetProfile()
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="xl" className="text-[#8f1d14]">
          <RotateCcw data-icon="inline-start" /> Ricomincia da zero
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Ricominciare da zero?</DialogTitle>
          <DialogDescription>
            Serve se hai caricato il CV di un’altra persona. Profilo, CV caricati, risposte alle domande e CV base
            finiscono nella cartella archivio: non si perde niente, ma non verranno più usati. Poi carichi il tuo CV
            e il profilo si costruisce da capo.
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Hai solo una versione più recente del tuo CV? Allora usa <span className="font-medium text-foreground">Carica un CV aggiornato</span>:
          tiene le tue risposte e corregge il profilo con i dati nuovi.
        </p>
        <DialogFooter>
          <DialogClose asChild><Button variant="outline">Annulla</Button></DialogClose>
          <Button
            variant="destructive" disabled={reset.isPending}
            onClick={() => reset.mutate(undefined, { onSuccess: () => setOpen(false) })}
          >
            {reset.isPending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <RotateCcw data-icon="inline-start" />}
            Ricomincia da zero
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Interview({ questions }: { questions: { id: string; question: string; hint: string }[] }) {
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const send = useSendAnswers()
  const filled = Object.values(answers).filter((a) => a.trim()).length
  return (
    <form
      className="mt-5 grid gap-4"
      onSubmit={(e) => { e.preventDefault(); send.mutate(answers) }}
    >
      <p className="text-sm">
        Qualche domanda per rendere il profilo più forte. Rispondi a quelle che puoi: le altre restano per il prossimo giro.
      </p>
      {questions.map((q, i) => (
        <label key={q.id} className="grid gap-1.5">
          <span className="font-medium">{i + 1}. {q.question}</span>
          {q.hint && <span className="text-xs text-muted-foreground">{q.hint}</span>}
          <Textarea
            value={answers[q.id] ?? ''}
            onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
            className="min-h-20 bg-card"
          />
        </label>
      ))}
      <div className="flex items-center gap-3">
        <Button type="submit" size="xl" disabled={!filled || send.isPending}>
          {send.isPending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Check data-icon="inline-start" />}
          Invia {filled ? `${filled} ${filled === 1 ? 'risposta' : 'risposte'}` : 'le risposte'}
        </Button>
        <span className="text-xs text-muted-foreground">Le risposte restano sul tuo computer, in onboarding/answers.md.</span>
      </div>
    </form>
  )
}

// ------------------------------------------------------------------ preferences
function PrefsForm({ data }: { data: SettingsData }) {
  const [p, setP] = useState<Prefs>(data.prefs)
  const save = useSaveSettings()
  const dirty = useMemo(() => JSON.stringify(p) !== JSON.stringify(data.prefs), [p, data.prefs])
  const set = <K extends keyof Prefs>(key: K, value: Prefs[K]) => setP((old) => ({ ...old, [key]: value }))

  // leaving with unsaved changes: ask the browser to warn
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  return (
    <>
      {!WEB && <AgentCard agents={data.agents} value={p.agent} onChange={(v) => set('agent', v)} />}

      <Card>
        <CardContent className="grid gap-6 p-6">
          <SectionHead icon={<Heart />} tone="bg-peach" title="Cosa cerchi" text="Decide quali offerte vedi e con che punteggio. Il primo ruolo vale di più." />
          <Field label="Ruoli" hint="In ordine di priorità: clicca per aggiungere o togliere.">
            <RolePicker tracks={data.tracks} value={p.roles} onChange={(v) => set('roles', v)} />
          </Field>
          <Field label="Livello">
            <Chips
              options={[['internship', 'Tirocinio'], ['graduate', 'Graduate e junior']]}
              value={p.levels}
              onChange={(v) => set('levels', (v.length ? v : p.levels) as Prefs['levels'])}
            />
          </Field>
          <div className="grid gap-6 sm:grid-cols-3">
            <Field label="Anno di inizio">
              <Input type="number" min={2024} max={2035} value={p.start_year} className="h-10 bg-card"
                onChange={(e) => set('start_year', Number(e.target.value) || p.start_year)} />
            </Field>
            <Field label="Durata (mesi)">
              <Input type="number" min={1} max={24} value={p.duration_months} className="h-10 bg-card"
                onChange={(e) => set('duration_months', Number(e.target.value) || p.duration_months)} />
            </Field>
            <Field label="Durante il tirocinio sarai iscritto all’università?">
              <Chips single options={[['yes', 'Sì'], ['no', 'No, mi sarò laureato']]} value={[p.enrolled ? 'yes' : 'no']}
                onChange={(v) => set('enrolled', v[0] === 'yes')} />
            </Field>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-6 p-6">
          <SectionHead icon={<Globe />} tone="bg-sky" title="Dove e in che lingua" text="Paesi in cima alla lista, quelli che vanno bene con un visto e le lingue che parli." />
          <Field label="Paesi dove vuoi andare" hint="Valgono di più nel punteggio.">
            <CountryPicker value={p.countries.first} onChange={(first) => set('countries', { ...p.countries, first })} />
          </Field>
          <Field label="Vanno bene anche (serve un visto)">
            <CountryPicker compact value={p.countries.also} exclude={p.countries.first}
              onChange={(also) => set('countries', { ...p.countries, also })} />
          </Field>
          <Field label="Il tuo paese" hint="Se non è tra i preferiti, le offerte lì contano un po’ meno.">
            <select
              value={p.countries.home}
              onChange={(e) => set('countries', { ...p.countries, home: e.target.value })}
              className="h-10 w-full max-w-xs rounded-lg border-[1.5px] border-ink bg-card px-3 text-sm"
            >
              <option value="">Nessuno</option>
              {[...COUNTRY_OPTIONS].sort(byName).map((c) => <option key={c} value={c}>{countryName(c)}</option>)}
            </select>
          </Field>
          <Field label="Lingue che parli bene (almeno B2)" hint="Gli annunci che chiedono altre lingue perdono punti.">
            <Chips
              options={Object.keys(data.languages).map((c) => [c, languageName(c)] as [string, string])}
              value={p.languages}
              onChange={(v) => set('languages', v.length ? v : p.languages)}
            />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-6 p-6">
          <SectionHead icon={<Heart />} tone="bg-[#ffc2d1]" title="Settori e competenze" text="Salgono in classifica le offerte dei settori che preferisci e quelle che citano le tue competenze." />
          <SectorPicker love={p.sectors.love} like={p.sectors.like} onChange={(sectors) => set('sectors', sectors)} />
          <Field
            label="Competenze da cercare negli annunci"
            hint={WEB
              ? 'Parole come compaiono negli annunci: python, excel, cad, sql… Online contano solo quelle dell’elenco che jobhunt cerca ogni notte.'
              : 'Parole come compaiono negli annunci: python, excel, cad, sql…'}
          >
            <TagInput value={p.skills} onChange={(v) => set('skills', v.map((x) => x.toLowerCase()))} placeholder="Aggiungi e premi Invio" />
          </Field>
          {!WEB && (
            <>
              <Field label="Ricerche su LinkedIn e Indeed" hint="Brevi, in inglese. Se lasci vuoto uso le ricerche predefinite.">
                <TagInput value={p.search.terms} onChange={(terms) => set('search', { ...p.search, terms })} placeholder="es. strategy consulting intern" />
              </Field>
              <Field label="Paesi in cui cercare" hint="Se lasci vuoto uso quelli predefiniti.">
                <CountryPicker compact value={p.search.countries} onChange={(countries) => set('search', { ...p.search, countries })} />
              </Field>
            </>
          )}
        </CardContent>
      </Card>

      {/* phone: sits just above the tab bar; the message takes its own line, the buttons share the next */}
      <div
        className={cn(
          'sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-10 md:bottom-4',
          !dirty && data.savedByUser && 'max-md:hidden', // on a phone, only when there is something to save
        )}
      >
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-card p-3 brut sm:pl-5">
          <span className="basis-full text-sm sm:basis-auto sm:flex-1">
            {dirty ? 'Hai modifiche non salvate.' : data.savedByUser ? 'Tutto salvato.' : 'Valori iniziali: controllali e salva.'}
          </span>
          {dirty && (
            <Button variant="ghost" size="lg" onClick={() => setP(data.prefs)}>
              <X data-icon="inline-start" /> Annulla
            </Button>
          )}
          <Button size="xl" className="flex-1 sm:flex-none" disabled={(!dirty && data.savedByUser) || save.isPending} onClick={() => save.mutate(p)}>
            {save.isPending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Save data-icon="inline-start" />}
            Salva e ricalcola i punteggi
          </Button>
        </div>
      </div>
    </>
  )
}

function AgentCard({ agents, value, onChange }: { agents: AgentInfo[]; value: string; onChange: (v: Prefs['agent']) => void }) {
  return (
    <Card>
      <CardContent className="p-6">
        <SectionHead icon={<Terminal />} tone="bg-sun" title="Agente AI"
          text="Il programma che scrive profilo e candidature, con il tuo abbonamento. Deve essere installato e con l’accesso già fatto." />
        <div role="radiogroup" aria-label="Agente AI" className="mt-5 grid gap-3 sm:grid-cols-3">
          {agents.map((a) => {
            const on = a.id === value
            return (
              <button
                key={a.id} type="button" role="radio" aria-checked={on} onClick={() => onChange(a.id)}
                className={cn(
                  'flex flex-col items-start gap-1 rounded-xl border-[1.5px] border-ink p-4 text-left transition-[transform,box-shadow] duration-150',
                  on ? 'bg-sky shadow-[-3px_3px_0_0_var(--ink)]' : 'bg-card hover:-translate-y-px hover:shadow-[-2px_2px_0_0_var(--ink)]',
                )}
              >
                <span className="flex w-full items-center justify-between font-heading text-lg font-bold">
                  {a.label}
                  {on && <Check className="size-5" />}
                </span>
                {a.installed
                  ? <span className="text-xs font-semibold text-success">Installato</span>
                  : (
                    <span className="block text-xs text-muted-foreground">
                      Non trovato. Installa:
                      {/* one line that scrolls if it must, never broken in the middle of a name */}
                      <code className="mt-1 block overflow-x-auto whitespace-nowrap [scrollbar-width:thin]">{a.install}</code>
                    </span>
                  )}
                {a.id !== 'claude' && <span className="text-xs text-muted-foreground">Supporto sperimentale</span>}
              </button>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}

// ------------------------------------------------------------------ web version: your data in a file
function DataCard() {
  const exportData = useExportData()
  const importData = useImportData()
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  return (
    <Card>
      <CardContent className="grid gap-5 p-6">
        <SectionHead
          icon={<HardDrive />} tone="bg-sun" title="I tuoi dati"
          text="Preferenze, offerte scelte, candidature e note restano solo in questo browser. Scarica una copia ogni tanto: serve anche per passare a un altro dispositivo."
        />
        <div className="flex flex-wrap gap-3">
          <Button size="lg" onClick={() => exportData.mutate()} disabled={exportData.isPending}>
            {exportData.isPending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Download data-icon="inline-start" />}
            Scarica i tuoi dati
          </Button>
          <Button variant="outline" size="lg" onClick={() => input.current?.click()} disabled={importData.isPending}>
            {importData.isPending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Upload data-icon="inline-start" />}
            Carica un file salvato
          </Button>
          <input
            ref={input} type="file" accept=".json,application/json" className="hidden" aria-hidden tabIndex={-1}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null)
              e.target.value = '' // the same file can be chosen again
            }}
          />
        </div>
      </CardContent>
      <Dialog open={!!file} onOpenChange={(open) => !open && setFile(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Sostituire i dati di questo browser?</DialogTitle>
            <DialogDescription>
              Preferenze, stati e note di questo browser vengono sostituiti da quelli di {file?.name}. Se qui hai
              qualcosa che non c’è nel file, scaricalo prima.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild><Button variant="outline">Annulla</Button></DialogClose>
            <Button
              disabled={importData.isPending}
              onClick={() => file && importData.mutate(file, { onSuccess: () => setFile(null) })}
            >
              {importData.isPending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Upload data-icon="inline-start" />}
              Sostituisci
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

// ------------------------------------------------------------------ web version: who is logged in
function AccountCard() {
  const { data: account } = useAccount()
  const [leaving, setLeaving] = useState(false)
  if (!account) return null
  return (
    <Card>
      <CardContent className="grid gap-5 p-6">
        <SectionHead
          icon={<UserRound />} tone="bg-sky" title="Account"
          text={`Sei entrato con l’account Google ${account.email}. Se esci, i dati di questo browser restano qui.`}
        />
        <div>
          <Button variant="outline" size="lg" disabled={leaving} onClick={() => { setLeaving(true); void logout() }}>
            {leaving ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <LogOut data-icon="inline-start" />}
            Esci
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

// ------------------------------------------------------------------ small controls
function SectionHead({ icon, tone, title, text }: { icon: ReactNode; tone: string; title: string; text: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-xl text-ink brut-sm [&_svg]:size-5', tone)}>{icon}</span>
      <div>
        <h2 className="font-heading text-xl font-bold">{title}</h2>
        <p className="text-sm text-muted-foreground">{text}</p>
      </div>
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid content-start gap-2">
      <div>
        <p className="text-sm font-semibold">{label}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  )
}

function Chip({ on, children, onClick }: { on: boolean; children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button" aria-pressed={on} onClick={onClick}
      className={cn(
        'inline-flex min-h-9 items-center gap-1.5 rounded-[9px] border-[1.5px] border-ink px-3 py-1 text-left text-sm font-medium transition-[transform,box-shadow,background-color] duration-150',
        on ? 'bg-ink text-white shadow-[-2px_2px_0_0_var(--primary)]' : 'bg-card text-ink hover:-translate-y-px hover:shadow-[-2px_2px_0_0_var(--ink)]',
      )}
    >
      {children}
    </button>
  )
}

function Chips({ options, value, onChange, single }: {
  options: [string, string][]; value: string[]; onChange: (v: string[]) => void; single?: boolean
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map(([key, label]) => {
        const on = value.includes(key)
        return (
          <Chip key={key} on={on} onClick={() => onChange(single ? [key] : on ? value.filter((v) => v !== key) : [...value, key])}>
            {label}
          </Chip>
        )
      })}
    </div>
  )
}

function RolePicker({ tracks, value, onChange }: { tracks: Record<string, string>; value: Track[]; onChange: (v: Track[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {value.map((t, i) => (
        <Chip key={t} on onClick={() => value.length > 1 && onChange(value.filter((x) => x !== t))}>
          <span className="flex size-5 items-center justify-center rounded-[5px] bg-primary text-xs font-bold text-ink">{i + 1}</span>
          {tracks[t] ?? t}
          {value.length > 1 && <X className="size-3.5 opacity-70" />}
        </Chip>
      ))}
      {(Object.keys(tracks) as Track[]).filter((t) => !value.includes(t)).map((t) => (
        <Chip key={t} on={false} onClick={() => onChange([...value, t])}>{tracks[t]}</Chip>
      ))}
    </div>
  )
}

function CountryPicker({ value, onChange, exclude = [], compact }: {
  value: string[]; onChange: (v: string[]) => void; exclude?: string[]; compact?: boolean
}) {
  const [open, setOpen] = useState(!compact)
  const options = COUNTRY_OPTIONS.filter((c) => !exclude.includes(c)).sort(byName)
  const allEu = EU.every((c) => value.includes(c) || exclude.includes(c))
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {value.length === 0 && <span className="text-sm text-muted-foreground">Nessuno</span>}
        {value.length > 0 && <span className="text-sm">{value.length > 6 ? `${value.length} paesi` : [...value].sort(byName).map(countryName).join(', ')}</span>}
        <Button variant="ghost" size="sm" onClick={() => setOpen(!open)}>{open ? 'Chiudi' : 'Scegli'}</Button>
        {open && !exclude.length && (
          <Button variant="ghost" size="sm" onClick={() => onChange(allEu ? value.filter((c) => !EU.includes(c)) : [...new Set([...value, ...EU])])}>
            {allEu ? 'Togli l’UE' : 'Tutta l’UE'}
          </Button>
        )}
      </div>
      {open && (
        <div className="flex flex-wrap gap-1.5">
          {options.map((c) => {
            const on = value.includes(c)
            return (
              <button
                key={c} type="button" aria-pressed={on}
                onClick={() => onChange(on ? value.filter((v) => v !== c) : [...value, c])}
                className={cn('h-8 rounded-[8px] border-[1.5px] px-2.5 text-xs font-medium',
                  on ? 'border-ink bg-ink text-white' : 'border-ink/30 bg-card hover:border-ink')}
              >
                {countryName(c)}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

// The level as an icon, no points: a thumb for "mi piace", a heart for "lo amo". Same badge in the hint and on the chips.
function SectorLevel({ love }: { love: boolean }) {
  return (
    <span className={cn('inline-flex h-5 items-center rounded-[5px] px-1.5 text-ink', love ? 'bg-primary' : 'bg-sky')}>
      {love ? <Heart className="size-3.5 fill-current" /> : <ThumbsUp className="size-3.5" />}
    </span>
  )
}

/** One chip per sector, cycling: indifferent → ti piace (+5) → lo ami (+10). */
function SectorPicker({ love, like, onChange }: { love: string[]; like: string[]; onChange: (v: { love: string[]; like: string[] }) => void }) {
  const cycle = (s: string) => {
    if (love.includes(s)) onChange({ love: love.filter((x) => x !== s), like })
    else if (like.includes(s)) onChange({ love: [...love, s], like: like.filter((x) => x !== s) })
    else onChange({ love, like: [...like, s] })
  }
  return (
    <div className="grid gap-2">
      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
        Clicca un settore: una volta, mi piace <SectorLevel love={false} />
        · due volte, lo amo <SectorLevel love />
        · tre volte, torna com’era.
      </p>
      <div className="flex flex-wrap gap-2">
        {SECTORS.filter((s) => s !== 'other').map((s) => {
          const st = sectorStyle(s)
          const state = love.includes(s) ? 'love' : like.includes(s) ? 'like' : null
          return (
            <button
              key={s} type="button" onClick={() => cycle(s)}
              aria-label={`${SECTOR_LABEL[s]}: ${state === 'love' ? 'lo ami' : state === 'like' ? 'ti piace' : 'indifferente'}`}
              className={cn(
                'inline-flex h-9 items-center gap-2 rounded-[9px] border-[1.5px] border-ink pr-3 pl-1 text-sm font-medium transition-[transform,box-shadow] duration-150',
                state ? 'bg-card shadow-[-2px_2px_0_0_var(--ink)]' : 'border-ink/30 bg-card text-muted-foreground hover:border-ink',
              )}
            >
              <span style={{ backgroundColor: st.color }} className="flex size-6 items-center justify-center rounded-[6px] border border-ink text-ink">
                <st.icon className="size-3.5" />
              </span>
              {SECTOR_LABEL[s]}
              {state && <SectorLevel love={state === 'love'} />}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function TagInput({ value, onChange, placeholder }: { value: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [draft, setDraft] = useState('')
  const add = () => {
    const items = draft.split(',').map((x) => x.trim()).filter((x) => x && !value.includes(x))
    if (items.length) onChange([...value, ...items])
    setDraft('')
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border-[1.5px] border-ink bg-card p-2">
      {value.map((v) => (
        <span key={v} className="inline-flex h-7 items-center gap-1 rounded-[7px] bg-muted pr-1 pl-2.5 text-sm">
          {v}
          <button type="button" aria-label={`Togli ${v}`} onClick={() => onChange(value.filter((x) => x !== v))}
            className="flex size-5 items-center justify-center rounded-[5px] hover:bg-card">
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        value={draft} placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={add}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add() }
          if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1))
        }}
        className="h-7 min-w-40 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
      />
    </div>
  )
}
