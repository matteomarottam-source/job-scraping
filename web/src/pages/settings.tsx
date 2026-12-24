// Settings: the profile (CV upload and written interview), the agent CLI, and what to look for.
// Everything here ends up in HOME/settings.json; scores are recomputed when it is saved.

import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown, ArrowUp, Briefcase, Check, CheckCircle2, Download, FileSignature, FileUp, HardDrive, Heart, Loader2, LogOut,
  MapPin, MessageCircleQuestion, Pencil, Plus, RotateCcw, Save, Terminal, ThumbsUp, Upload, UserRound, X,
} from 'lucide-react'
import { visaFree } from '@shared/score'
import { TRACK_GROUPS, type AgentInfo, type CustomRole, type LevelPref, type Place, type Prefs, type SettingsData } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { FailureNote } from '@/components/failure-note'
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

        {p.failure && !p.running && (
          <FailureNote
            failure={p.failure}
            action={<Button size="sm" variant="outline" onClick={() => start.mutate()}><RotateCcw data-icon="inline-start" /> Riprova</Button>}
          />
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
const LEVELS: [LevelPref, string][] = [
  ['internship', 'Tirocinio'], ['graduate', 'Primo lavoro o neolaureato'], ['experienced', 'Con esperienza'],
]
const CONTRACTS: [string, string][] = [
  ['permanent', 'Tempo indeterminato'], ['fixed_term', 'Tempo determinato'], ['freelance', 'Libera professione'],
  ['apprenticeship', 'Apprendistato'],
]
const HOURS: [string, string][] = [['full_time', 'Tempo pieno'], ['part_time', 'Part-time']]

function PrefsForm({ data }: { data: SettingsData }) {
  const [p, setP] = useState<Prefs>(data.prefs)
  const [where, setWhere] = useState<'places' | 'countries'>(data.prefs.places.length ? 'places' : 'countries')
  const save = useSaveSettings()
  // what is saved: in "paesi interi" mode the places are dropped
  const out = useMemo<Prefs>(() => (where === 'countries' ? { ...p, places: [] } : p), [p, where])
  const dirty = useMemo(() => JSON.stringify(out) !== JSON.stringify(data.prefs), [out, data.prefs])
  const set = <K extends keyof Prefs>(key: K, value: Prefs[K]) => setP((old) => ({ ...old, [key]: value }))
  const noPlace = where === 'places' && !p.places.length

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
          <SectionHead icon={<Briefcase />} tone="bg-peach" title="Che lavoro cerchi"
            text="Le offerte che non corrispondono a nessuno di questi ruoli non compaiono. Il primo ruolo vale di più." />
          <RoleList
            tracks={data.tracks} roles={p.roles} custom={p.custom_roles}
            onChange={(roles, custom_roles) => setP((old) => ({ ...old, roles, custom_roles }))}
          />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-6 p-6">
          <SectionHead icon={<FileSignature />} tone="bg-sun" title="Esperienza e contratto"
            text="Che livello di esperienza hai e che tipo di lavoro ti va bene." />
          <Field label="Livello" hint="Puoi sceglierne più di uno.">
            <Chips options={LEVELS} value={p.levels}
              onChange={(v) => set('levels', (v.length ? v : p.levels) as Prefs['levels'])} />
          </Field>
          {p.levels.includes('experienced') && (
            <Field label="Anni di esperienza nel tuo campo" hint="Le offerte che chiedono molti anni in più perdono punti.">
              <Input type="number" min={0} max={60} value={p.experience_years} className="h-10 w-28 bg-card"
                onChange={(e) => set('experience_years', Math.max(0, Number(e.target.value) || 0))} />
            </Field>
          )}
          <Field label="Contratto" hint="Se non scegli niente va bene qualsiasi contratto.">
            <Chips options={CONTRACTS} value={p.contracts} onChange={(v) => set('contracts', v)} />
          </Field>
          <div className="grid gap-6 sm:grid-cols-2">
            <Field label="Orario" hint="Se non scegli niente va bene qualsiasi orario.">
              <Chips options={HOURS} value={p.hours} onChange={(v) => set('hours', v)} />
            </Field>
            <Field label="Turni di notte">
              <Chips single options={[['yes', 'Vanno bene'], ['no', 'Preferisco di no']]} value={[p.nights_ok ? 'yes' : 'no']}
                onChange={(v) => set('nights_ok', v[0] === 'yes')} />
            </Field>
          </div>
          {p.levels.includes('internship') && (
            <div className="grid gap-6 rounded-xl bg-muted/60 p-4 sm:grid-cols-3">
              <Field label="Tirocinio: anno di inizio">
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
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-6 p-6">
          <SectionHead icon={<MapPin />} tone="bg-sky" title="Dove e in che lingua"
            text="Le offerte fuori dalle zone scelte, o in una lingua che non parli, non compaiono." />
          <Field label="Dove vuoi lavorare?">
            <Chips single options={[['places', 'In città o zone precise'], ['countries', 'In uno o più paesi interi']]}
              value={[where]} onChange={(v) => setWhere(v[0] as typeof where)} />
          </Field>
          {where === 'places' ? (
            <>
              <PlaceList places={p.places} onChange={(places) => set('places', places)} />
              <Field label="Lavoro da remoto">
                <Chips single options={[['yes', 'Va bene anche da remoto'], ['no', 'Solo in presenza']]}
                  value={[p.remote_ok ? 'yes' : 'no']} onChange={(v) => set('remote_ok', v[0] === 'yes')} />
              </Field>
            </>
          ) : (
            <>
              <Field label="Paesi in cui cercare"
                hint="Dove ti serve un visto l’offerta resta sotto quelle senza visto, a meno che l’azienda non dica di offrirlo.">
                <CountryPicker value={p.countries.first} onChange={(first) => set('countries', {
                  ...p.countries, first, favorites: p.countries.favorites.filter((c) => first.includes(c)),
                })} />
                <VisaNote countries={p.countries.first} home={p.countries.home} />
              </Field>
              <Field label="I tuoi preferiti (facoltativo)"
                hint={`Fino a ${MAX_FAVORITES} tra quelli scelti: qualche punto in più, e li cerco per primi.`}>
                <CountryPicker compact value={p.countries.favorites} only={p.countries.first}
                  onChange={(favorites) => favorites.length <= MAX_FAVORITES && set('countries', { ...p.countries, favorites })} />
              </Field>
            </>
          )}
          <Field label="Il tuo paese" hint="Le offerte qui valgono sempre. Dice anche dove ti serve un visto per lavorare.">
            <select
              value={p.countries.home}
              onChange={(e) => set('countries', { ...p.countries, home: e.target.value })}
              className="h-10 w-full max-w-xs rounded-lg border-[1.5px] border-ink bg-card px-3 text-sm"
            >
              <option value="">Nessuno</option>
              {[...COUNTRY_OPTIONS].sort(byName).map((c) => <option key={c} value={c}>{countryName(c)}</option>)}
            </select>
          </Field>
          <Field label="Lingue in cui sai lavorare"
            hint="Non compaiono gli annunci scritti in un’altra lingua, inglese compreso, né quelli che ne chiedono una che non parli (“fluent Japanese and English”).">
            <Chips
              options={Object.keys(data.languages).map((c) => [c, languageName(c)] as [string, string])}
              value={p.languages}
              onChange={(v) => set('languages', v.length ? v : p.languages)}
            />
          </Field>
          <Field label="In che lingua scrivere CV e lettera"
            hint="«Come l’annuncio»: in italiano se l’annuncio è in italiano, altrimenti in inglese. Il profilo resta uno: l’assistente traduce senza aggiungere niente.">
            <Chips single
              options={[['auto', 'Come l’annuncio'], ['it', 'Sempre in italiano'], ['en', 'Sempre in inglese']]}
              value={[p.cv_language]} onChange={(v) => set('cv_language', v[0] as Prefs['cv_language'])} />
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
              : 'Parole come compaiono negli annunci: excel, triage, autocad, sql…'}
          >
            <TagInput value={p.skills} onChange={(v) => set('skills', v.map((x) => x.toLowerCase()))} placeholder="Aggiungi e premi Invio" />
          </Field>
          {!WEB && (
            <Field label="Ricerche su LinkedIn e Indeed"
              hint="Come le scriveresti tu sul sito, nella lingua del posto. Se lasci vuoto cerco i nomi dei tuoi ruoli. Cerco nelle tue città o in tutti i paesi che hai scelto, a turno.">
              <TagInput value={p.search.terms} onChange={(terms) => set('search', { ...p.search, terms })} placeholder="es. infermiere" />
            </Field>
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
            {noPlace ? 'Aggiungi almeno una zona, o scegli “paesi interi”.'
              : dirty ? 'Hai modifiche non salvate.'
                : data.savedByUser ? 'Tutto salvato.' : 'Prima di cercare offerte controlla queste scelte e salva.'}
          </span>
          {dirty && (
            <Button variant="ghost" size="lg" onClick={() => { setP(data.prefs); setWhere(data.prefs.places.length ? 'places' : 'countries') }}>
              <X data-icon="inline-start" /> Annulla
            </Button>
          )}
          <Button size="xl" className="flex-1 sm:flex-none" disabled={noPlace || (!dirty && data.savedByUser) || save.isPending} onClick={() => save.mutate(out)}>
            {save.isPending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Save data-icon="inline-start" />}
            Salva e ricalcola i punteggi
          </Button>
        </div>
      </div>
    </>
  )
}

/** The roles in order of priority: the user's own (any job) and the ready-made ones, by group. */
function RoleList({ tracks, roles, custom, onChange }: {
  tracks: Record<string, string>; roles: string[]; custom: CustomRole[]
  onChange: (roles: string[], custom: CustomRole[]) => void
}) {
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [presets, setPresets] = useState(!roles.length)
  const byId = new Map(custom.map((r) => [r.id, r]))
  const move = (i: number, d: number) => {
    const next = [...roles]
    ;[next[i], next[i + d]] = [next[i + d], next[i]]
    onChange(next, custom)
  }
  const remove = (key: string) => onChange(roles.filter((r) => r !== key), custom.filter((r) => r.id !== key))
  const update = (role: CustomRole) => onChange(roles, custom.map((r) => (r.id === role.id ? role : r)))
  const add = () => {
    const label = draft.trim()
    if (!label) return
    let n = custom.length + 1
    while (byId.has(`r${n}`)) n += 1
    const role: CustomRole = { id: `r${n}`, label, words: [label.toLowerCase()], exclude: [] }
    onChange([...roles, role.id], [...custom, role])
    setDraft('')
    setEditing(role.id)
  }
  return (
    <div className="grid gap-3">
      <ol className="grid gap-2">
        {roles.map((key, i) => {
          const own = byId.get(key)
          return (
            <li key={key} className="rounded-xl border-[1.5px] border-ink bg-card p-3">
              <div className="flex items-center gap-2">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-[6px] bg-primary text-xs font-bold text-ink">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{own?.label ?? tracks[key] ?? key}</p>
                  {own ? (
                    <p className="truncate text-xs text-muted-foreground">Nei titoli: {own.words.join(', ')}</p>
                  ) : (
                    <p className="text-xs text-muted-foreground">Ruolo già pronto (tech e business)</p>
                  )}
                </div>
                {own && (
                  <Button variant="ghost" size="icon-sm" aria-label={`Modifica ${own.label}`} onClick={() => setEditing(editing === key ? null : key)}>
                    <Pencil />
                  </Button>
                )}
                <Button variant="ghost" size="icon-sm" aria-label="Sposta su" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                <Button variant="ghost" size="icon-sm" aria-label="Sposta giù" disabled={i === roles.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                <Button variant="ghost" size="icon-sm" aria-label="Togli" disabled={roles.length === 1} onClick={() => remove(key)}><X /></Button>
              </div>
              {own && editing === key && (
                <div className="mt-3 grid gap-4 border-t pt-3">
                  <Field label="Nome">
                    <Input value={own.label} className="h-10 bg-card" onChange={(e) => update({ ...own, label: e.target.value })} />
                  </Field>
                  <Field label="Parole che compaiono nei titoli degli annunci"
                    hint="Basta una per far comparire l’offerta. Scrivi le varianti: maschile e femminile, singolare e plurale, altre lingue.">
                    <TagInput value={own.words} placeholder="es. infermiere"
                      onChange={(words) => words.length && update({ ...own, words: words.map((w) => w.toLowerCase()) })} />
                  </Field>
                  <Field label="Parole da escludere" hint="Se il titolo ne contiene una, l’offerta è di un altro lavoro.">
                    <TagInput value={own.exclude} placeholder="es. coordinatore"
                      onChange={(exclude) => update({ ...own, exclude: exclude.map((w) => w.toLowerCase()) })} />
                  </Field>
                </div>
              )}
            </li>
          )
        })}
      </ol>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); add() }}>
        <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Aggiungi un altro ruolo, es. Infermiera di reparto"
          className="h-10 min-w-56 flex-1 bg-card" />
        <Button type="submit" variant="outline" size="lg" disabled={!draft.trim()}><Plus data-icon="inline-start" /> Aggiungi</Button>
      </form>
      <div>
        <Button variant="ghost" size="sm" onClick={() => setPresets(!presets)}>
          {presets ? 'Nascondi i ruoli già pronti' : 'Ruoli già pronti: ingegneria, informatica, business'}
        </Button>
        {presets && (
          <div className="mt-2 grid gap-4">
            {TRACK_GROUPS.map((g) => ({ label: g.label, left: g.tracks.filter((t) => t in tracks && !roles.includes(t)) }))
              .filter((g) => g.left.length > 0).map((g) => (
                <div key={g.label} role="group" aria-label={g.label}>
                  <p className="mb-2 text-sm font-bold">{g.label}</p>
                  <div className="flex flex-wrap gap-2">
                    {g.left.map((t) => (
                      <Chip key={t} on={false} onClick={() => onChange([...roles, t], custom)}><Plus className="size-3.5" /> {tracks[t]}</Chip>
                    ))}
                  </div>
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** Towns or areas, each with the nearby towns that count as the same place and a radius for the searches. */
function PlaceList({ places, onChange }: { places: Place[]; onChange: (v: Place[]) => void }) {
  const [draft, setDraft] = useState('')
  const update = (i: number, pl: Place) => onChange(places.map((x, j) => (j === i ? pl : x)))
  const add = () => {
    const name = draft.trim()
    if (!name || places.some((x) => x.name.toLowerCase() === name.toLowerCase())) return
    onChange([...places, { name, words: [], radius_km: 25, country: 'IT' }])
    setDraft('')
  }
  return (
    <div className="grid gap-3">
      {places.map((pl, i) => (
        <div key={pl.name} className="grid gap-3 rounded-xl border-[1.5px] border-ink bg-card p-3">
          <div className="flex flex-wrap items-center gap-2">
            <MapPin className="size-4 shrink-0" />
            <p className="flex-1 font-semibold">{pl.name}</p>
            <label className="flex items-center gap-2 text-sm">
              entro
              <Input type="number" min={1} max={300} value={pl.radius_km} className="h-9 w-20 bg-card"
                onChange={(e) => update(i, { ...pl, radius_km: Math.max(1, Number(e.target.value) || 1) })} />
              km
            </label>
            <select value={pl.country} aria-label="Paese"
              onChange={(e) => update(i, { ...pl, country: e.target.value })}
              className="h-9 rounded-lg border-[1.5px] border-ink bg-card px-2 text-sm">
              {[...COUNTRY_OPTIONS].sort(byName).map((c) => <option key={c} value={c}>{countryName(c)}</option>)}
            </select>
            <Button variant="ghost" size="icon-sm" aria-label={`Togli ${pl.name}`} onClick={() => onChange(places.filter((_, j) => j !== i))}><X /></Button>
          </div>
          <Field label="Comuni che contano come questa zona"
            hint="Un’offerta che nomina uno di questi posti è nella zona. Le ricerche su Indeed e LinkedIn usano anche il raggio.">
            <TagInput value={pl.words} placeholder="es. Modica, Vittoria"
              onChange={(words) => update(i, { ...pl, words: words.map((w) => w.toLowerCase()) })} />
          </Field>
        </div>
      ))}
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); add() }}>
        <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Aggiungi una città o una zona, es. Ragusa"
          className="h-10 min-w-56 flex-1 bg-card" />
        <Button type="submit" variant="outline" size="lg" disabled={!draft.trim()}><Plus data-icon="inline-start" /> Aggiungi</Button>
      </form>
    </div>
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

const MAX_FAVORITES = 5

/** Which of the chosen countries need a visa, worked out from the user's own country. */
function VisaNote({ countries, home }: { countries: string[]; home: string }) {
  if (!countries.length) return null
  const need = countries.filter((c) => !visaFree(c, home)).sort(byName)
  return (
    <p className="text-xs text-muted-foreground">
      {need.length
        ? `Ti serve un visto per: ${need.map(countryName).join(', ')}.`
        : 'In tutti questi paesi puoi lavorare senza visto.'}
    </p>
  )
}

function CountryPicker({ value, onChange, exclude = [], only, compact }: {
  value: string[]; onChange: (v: string[]) => void; exclude?: string[]; only?: string[]; compact?: boolean
}) {
  const [open, setOpen] = useState(!compact)
  const options = (only ?? COUNTRY_OPTIONS).filter((c) => !exclude.includes(c)).sort(byName)
  const allEu = EU.every((c) => value.includes(c) || exclude.includes(c))
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {value.length === 0 && <span className="text-sm text-muted-foreground">Nessuno</span>}
        {value.length > 0 && <span className="text-sm">{value.length > 6 ? `${value.length} paesi` : [...value].sort(byName).map(countryName).join(', ')}</span>}
        <Button variant="ghost" size="sm" onClick={() => setOpen(!open)}>{open ? 'Chiudi' : 'Scegli'}</Button>
        {open && !exclude.length && !only && (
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
