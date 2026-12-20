// Offers grouped by industry: filter chips for the Offerte page and the tiles of the home page.

import { ArrowRight, Heart } from 'lucide-react'
import { Link } from 'react-router'
import { sectorStyle } from '@/lib/sector-style'
import { usePassions, useSectors } from '@/lib/api'
import { SECTORS, SECTOR_LABEL, passionsTitle } from '@/lib/format'
import { cn } from '@/lib/utils'

function useCounts(status: string) {
  const { data } = useSectors(status)
  const loved = usePassions()
  const by = new Map((data ?? []).map((r) => [r.sector, r.count]))
  const total = [...by.values()].reduce((a, b) => a + b, 0)
  const passions = loved.reduce((n, s) => n + (by.get(s) ?? 0), 0)
  return { loaded: !!data, by, total, passions, loved }
}

/** One chip per industry with its count; the selected one is filled in ink. */
export function SectorChips({ status, value, onChange }: { status: string; value: string; onChange: (v: string) => void }) {
  const { loaded, by, total, passions, loved } = useCounts(status)
  if (!loaded) return <div className="h-9" />
  const chips = [
    { key: '', label: 'Tutti i settori', count: total },
    ...(passions || value === 'passioni' ? [{ key: 'passioni', label: passionsTitle(loved), count: passions }] : []),
    ...SECTORS.filter((s) => (by.get(s) ?? 0) > 0 || value === s).map((s) => ({ key: s, label: SECTOR_LABEL[s], count: by.get(s) ?? 0 })),
  ]
  return (
    <div
      role="group"
      aria-label="Settore"
      // phone: one row you swipe sideways, edge to edge; wider screens: wrapped lines
      className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:py-0"
    >
      {chips.map((c) => {
        const on = c.key === value
        const st = c.key && c.key !== 'passioni' ? sectorStyle(c.key) : null
        return (
          <button
            key={c.key || 'all'}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? '' : c.key)}
            className={cn(
              'inline-flex h-9 shrink-0 items-center gap-2 rounded-[9px] border-[1.5px] border-ink pr-3 text-sm font-medium transition-[transform,box-shadow,background-color] duration-150',
              c.key ? 'pl-1' : 'pl-3',
              on
                ? 'bg-ink text-white shadow-[-2px_2px_0_0_var(--primary)]'
                : 'bg-card text-ink hover:-translate-y-px hover:shadow-[-2px_2px_0_0_var(--ink)]',
            )}
          >
            {st && (
              <span
                aria-hidden
                style={{ backgroundColor: st.color }}
                className="flex size-6 items-center justify-center rounded-[6px] border border-ink text-ink"
              >
                <st.icon className="size-3.5" />
              </span>
            )}
            {c.key === 'passioni' && (
              <span aria-hidden className="flex size-6 items-center justify-center rounded-[6px] border border-ink bg-[#ffc2d1] text-ink">
                <Heart className="size-3.5" />
              </span>
            )}
            <span className="whitespace-nowrap">{c.label}</span>
            <span className={cn('tabular text-xs', on ? 'text-white/70' : 'text-muted-foreground')}>{c.count}</span>
          </button>
        )
      })}
    </div>
  )
}

/** Home: a tile per industry with offers to review, the user's passions first. */
export function SectorGrid() {
  const { loaded, by, loved } = useCounts('new')
  if (!loaded) return null
  const sectors = SECTORS.filter((s) => (by.get(s) ?? 0) > 0)
  if (!sectors.length) return null
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {sectors.map((s) => {
        const st = sectorStyle(s)
        const n = by.get(s) ?? 0
        const passion = loved.includes(s)
        return (
          <li key={s}>
            <Link
              to={`/offerte?settore=${s}`}
              className="group flex h-full items-center gap-3 rounded-2xl bg-card p-3 brut brut-press outline-none focus-visible:ring-3 focus-visible:ring-ink/40"
            >
              <span
                aria-hidden
                style={{ backgroundColor: st.color }}
                className="flex size-11 shrink-0 items-center justify-center rounded-xl text-ink brut-sm"
              >
                <st.icon className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-start gap-1 font-heading leading-tight font-semibold text-balance">
                  {SECTOR_LABEL[s]}
                  {passion && <Heart className="mt-0.5 size-3.5 shrink-0 fill-[#ff6b8b] text-[#ff6b8b]" aria-label="settore che ami" />}
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  <span className="tabular">{n}</span> da valutare
                </span>
              </span>
              <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
