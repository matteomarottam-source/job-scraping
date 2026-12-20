import { NavLink } from 'react-router'
import { useNav } from '@/lib/nav'
import { cn } from '@/lib/utils'

/** Phone only (below md): the sections as a tab bar at the bottom, within thumb reach.
 *  Same items and counts as the sidebar, which on a computer takes its place. */
export function MobileNav() {
  const { items } = useNav()
  return (
    <nav
      aria-label="Sezioni"
      className="fixed inset-x-0 bottom-0 z-40 border-t-[1.5px] border-ink bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
    >
      <ul className="mx-auto grid h-16 max-w-md grid-cols-4">
        {items.map((item) => (
          <li key={item.to}>
            <NavLink
              to={item.to}
              className="flex h-full flex-col items-center justify-center gap-1 text-xs font-medium text-muted-foreground outline-none focus-visible:underline"
            >
              <span
                className={cn(
                  'relative flex h-8 w-12 items-center justify-center rounded-[8px] border-[1.5px] transition-[background-color,box-shadow] duration-150 [&_svg]:size-[18px]',
                  item.current ? 'border-ink bg-white text-ink shadow-[-2px_2px_0_0_var(--ink)]' : 'border-transparent',
                )}
              >
                <item.icon aria-hidden />
                {!!item.count && (
                  <span className="tabular absolute -top-2 -right-2.5 min-w-5 rounded-[5px] border border-ink bg-primary px-1 text-center text-[11px] leading-[18px] font-semibold text-ink">
                    {item.count > 99 ? '99+' : item.count}
                  </span>
                )}
              </span>
              <span className={cn(item.current && 'font-semibold text-ink')}>{item.label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}
