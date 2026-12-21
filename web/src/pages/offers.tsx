import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, Inbox, Search, SlidersHorizontal, X } from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { CollectButton, DataUpdated } from '@/components/collect-button'
import { JobRow } from '@/components/job-row'
import { Page, PageHeader } from '@/components/page'
import { SectorChips } from '@/components/sectors'
import { useMove } from '@/lib/actions'
import { useJobs, useRoleLabels, type JobFilters } from '@/lib/api'
import { LEVEL_LABEL, TIER_LABEL } from '@/lib/format'
import { WEB } from '@/lib/mode'
import { cn } from '@/lib/utils'

const PAGE = 50
const ANY = 'any'

export function OffersPage() {
  const roles = useRoleLabels()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const move = useMove()
  const [limit, setLimit] = useState(PAGE)
  const [search, setSearch] = useState(params.get('q') ?? '')
  const [sel, setSel] = useState(0)
  const [moreFilters, setMoreFilters] = useState(false) // phone only: area, level, zone and sort sit behind a button

  const view = params.get('vista') ?? 'new'
  const filters: JobFilters = {
    status: view,
    q: params.get('q') ?? '',
    track: params.get('area') ?? '',
    level: params.get('livello') ?? '',
    tier: params.get('zona') ?? '',
    sector: params.get('settore') ?? '',
    sort: params.get('ordina') ?? 'score',
    limit,
  }
  const { data, isLoading, isFetching } = useJobs(filters)
  const items = useMemo(() => data?.items ?? [], [data])
  const active = ['settore', 'area', 'livello', 'zona', 'q'].filter((k) => params.get(k)).length
  const hidden = ['area', 'livello', 'zona'].filter((k) => params.get(k)).length + (params.get('ordina') ? 1 : 0)

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value && value !== ANY) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
    setLimit(PAGE)
    setSel(0)
  }

  // search as you type, without a request per keystroke
  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get('q') ?? '') !== search.trim()) setParam('q', search.trim())
    }, 250)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search])

  // keyboard: ↑/↓ or j/k to move, Enter to open, S interested, X discard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.closest('input, textarea, [role="combobox"], [role="listbox"], [role="dialog"]') || e.metaKey || e.ctrlKey) return
      const job = items[sel]
      const k = e.key.toLowerCase()
      if (k === 'arrowdown' || k === 'j') setSel((i) => Math.min(i + 1, items.length - 1))
      else if (k === 'arrowup' || k === 'k') setSel((i) => Math.max(i - 1, 0))
      else if (k === 'enter' && job) navigate(`/offerte/${job.id}`)
      else if (k === 's' && job && view === 'new') move(job, 'shortlisted')
      else if (k === 'x' && job && view === 'new') move(job, 'ignored')
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [items, sel, view, navigate, move])

  useEffect(() => {
    document.querySelector('li[data-selected]')?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  return (
    <Page>
      <PageHeader
        title="Offerte"
        description={
          view === 'new'
            ? 'Decidi quali ti interessano. Quelle scelte passano in Candidature.'
            : view === 'ignored' ? 'Le offerte che hai scartato. Puoi sempre recuperarle.' : 'Tutte le offerte raccolte.'
        }
        actions={WEB ? <DataUpdated /> : <CollectButton />}
      />

      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <ToggleGroup
            type="single"
            variant="outline"
            value={view}
            onValueChange={(v) => v && setParam('vista', v === 'new' ? '' : v)}
            className="shrink-0"
          >
            <ToggleGroupItem value="new" className="px-3">Da valutare</ToggleGroupItem>
            <ToggleGroupItem value="ignored" className="px-3">Scartate</ToggleGroupItem>
            <ToggleGroupItem value="all" className="px-3">Tutte</ToggleGroupItem>
          </ToggleGroup>
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cerca ruolo, azienda o città"
              aria-label="Cerca"
              className="h-9 pl-9"
            />
          </div>
        </div>

        <SectorChips status={view} value={params.get('settore') ?? ''} onChange={(v) => setParam('settore', v)} />

        <Button
          variant="outline"
          size="xl"
          className="self-start sm:hidden"
          aria-expanded={moreFilters}
          aria-controls="altri-filtri"
          onClick={() => setMoreFilters((o) => !o)}
        >
          <SlidersHorizontal data-icon="inline-start" />
          Filtri e ordine{hidden ? ` (${hidden})` : ''}
          <ChevronDown data-icon="inline-end" className={moreFilters ? 'rotate-180' : undefined} />
        </Button>

        <div id="altri-filtri" className={cn('flex-wrap items-center gap-2 sm:flex', moreFilters ? 'flex' : 'hidden')}>
          <SlidersHorizontal className="hidden size-4 text-muted-foreground sm:block" aria-hidden />
          <Filter label="Area" value={params.get('area')} onChange={(v) => setParam('area', v)} options={roles} />
          <Filter label="Livello" value={params.get('livello')} onChange={(v) => setParam('livello', v)} options={LEVEL_LABEL} />
          <Filter label="Zona" value={params.get('zona')} onChange={(v) => setParam('zona', v)} options={TIER_LABEL} />
          {active > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearch('')
                setParams(view === 'new' ? {} : { vista: view }, { replace: true })
              }}
            >
              <X data-icon="inline-start" /> Azzera filtri
            </Button>
          )}
          <div className="ml-auto">
            <Select value={filters.sort} onValueChange={(v) => setParam('ordina', v === 'score' ? '' : v)}>
              <SelectTrigger size="sm" className="w-48" aria-label="Ordina">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="score">Più compatibili</SelectItem>
                <SelectItem value="posted">Pubblicate di recente</SelectItem>
                <SelectItem value="recent">Trovate di recente</SelectItem>
                <SelectItem value="company">Azienda (A–Z)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      <div className="mt-5 flex items-center justify-between text-sm text-muted-foreground">
        <span className="tabular">
          {data ? `${data.total} ${data.total === 1 ? 'offerta' : 'offerte'}` : ' '}
          {isFetching && !isLoading ? ' · aggiorno…' : ''}
        </span>
        {view === 'new' && items.length > 0 && (
          <span className="hidden items-center gap-1.5 text-xs lg:flex">
            <Kbd>↑</Kbd><Kbd>↓</Kbd> scorri · <Kbd>↵</Kbd> apri · <Kbd>S</Kbd> mi interessa · <Kbd>X</Kbd> scarta
          </span>
        )}
      </div>

      <Card className="mt-2 overflow-hidden py-0">
        {isLoading ? (
          <div className="divide-y">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="flex items-center gap-4 px-5 py-4">
                <Skeleton className="h-7 w-10 rounded-[7px]" />
                <Skeleton className="size-10 rounded-lg" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              </div>
            ))}
          </div>
        ) : items.length ? (
          <ul className="divide-y">
            {items.map((job, i) => (
              <JobRow
                key={job.id}
                job={job}
                selected={i === sel}
                onFocus={() => setSel(i)}
                onInterested={job.status === 'new' ? () => move(job, 'shortlisted') : undefined}
                onDiscard={job.status === 'new' ? () => move(job, 'ignored') : undefined}
              />
            ))}
          </ul>
        ) : (
          <Empty className="py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Inbox />
              </EmptyMedia>
              <EmptyTitle>{active ? 'Nessuna offerta con questi filtri' : 'Niente da valutare'}</EmptyTitle>
              <EmptyDescription>
                {active ? 'Prova ad allargare la ricerca.' : WEB ? 'Hai visto tutto. Ne arrivano di nuove ogni notte.' : 'Hai visto tutto. Cerca nuove offerte per riempire la lista.'}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>{!active && !WEB && <CollectButton variant="default" />}</EmptyContent>
          </Empty>
        )}
      </Card>

      {data && items.length < data.total && (
        <div className="mt-4 flex justify-center">
          <Button variant="outline" size="lg" onClick={() => setLimit((l) => l + PAGE)} disabled={isFetching}>
            Mostra altre {Math.min(PAGE, data.total - items.length)}
          </Button>
        </div>
      )}
    </Page>
  )
}

function Filter({ label, value, onChange, options, all = 'Tutte' }: {
  label: string
  all?: string
  value: string | null
  onChange: (v: string) => void
  options: Record<string, string>
}) {
  return (
    <Select value={value ?? ANY} onValueChange={onChange}>
      <SelectTrigger size="sm" aria-label={label} data-active={!!value || undefined} className="data-[active]:bg-sky">
        <span className="text-muted-foreground">{label}:</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>{all}</SelectItem>
        {Object.entries(options).map(([k, v]) => (
          <SelectItem key={k} value={k}>{v}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
