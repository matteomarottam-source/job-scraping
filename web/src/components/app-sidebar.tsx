import { BriefcaseBusiness, House, Inbox, Settings } from 'lucide-react'
import { NavLink, useLocation } from 'react-router'
import { Progress } from '@/components/ui/progress'
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarHeader,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarRail,
} from '@/components/ui/sidebar'
import { TasksIndicator } from '@/components/tasks-indicator'
import { useOverview } from '@/lib/api'
import { WEB } from '@/lib/mode'

export function AppSidebar() {
  const { data } = useOverview()
  const { pathname } = useLocation()
  const s = data?.byStatus
  const active = s ? s.shortlisted + s.prepared + s.applied + s.interview + s.offer : 0
  const nav = [
    { to: '/oggi', label: 'Oggi', icon: House, count: undefined, match: (p: string) => p === '/oggi' },
    { to: '/offerte', label: 'Offerte', icon: Inbox, count: s?.new, match: (p: string) => p.startsWith('/offerte') },
    {
      to: '/candidature', label: 'Candidature', icon: BriefcaseBusiness, count: active,
      match: (p: string) => p.startsWith('/candidature'),
    },
    {
      to: '/impostazioni', label: 'Impostazioni', icon: Settings, count: undefined,
      match: (p: string) => p.startsWith('/impostazioni'),
    },
  ]
  const target = data?.weeklyTarget[0] ?? 15
  const done = data?.appliedWeek ?? 0

  return (
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild className="hover:bg-transparent active:bg-transparent">
              <NavLink to="/oggi" aria-label="jobhunt, vai a Oggi">
                <span className="flex h-10 items-center gap-2 rounded-lg bg-ink px-3.5 font-heading text-lg font-extrabold tracking-tight text-background shadow-[-3px_3px_0_0_var(--primary)] group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
                  <span className="flex size-4 items-center justify-center rounded-[5px] bg-primary text-ink" aria-hidden>
                    <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                  </span>
                  <span className="group-data-[collapsible=icon]:hidden">jobhunt</span>
                </span>
              </NavLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu className="gap-1">
              {nav.map((item) => (
                <SidebarMenuItem key={item.to}>
                  <SidebarMenuButton
                    asChild
                    isActive={item.match(pathname)}
                    tooltip={item.label}
                    className="h-10 rounded-[10px] border-[1.5px] border-transparent px-3 font-medium hover:bg-white/60 data-active:border-ink data-active:bg-white data-active:font-semibold data-active:shadow-[-2px_2px_0_0_var(--ink)]"
                  >
                    <NavLink to={item.to}>
                      <item.icon />
                      <span>{item.label}</span>
                    </NavLink>
                  </SidebarMenuButton>
                  {!!item.count && <SidebarMenuBadge className="tabular">{item.count}</SidebarMenuBadge>}
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="gap-3">
        {!WEB && <TasksIndicator />}
        <div className="rounded-2xl bg-card p-3 brut group-data-[collapsible=icon]:hidden">
          <div className="flex items-baseline justify-between text-xs">
            <span className="text-muted-foreground">Inviate questa settimana</span>
            <span className="tabular font-semibold">
              {done}/{target}
            </span>
          </div>
          <Progress value={Math.min(100, (done / target) * 100)} className="mt-2 h-2.5" />
        </div>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
