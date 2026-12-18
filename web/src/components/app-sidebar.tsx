import { BriefcaseBusiness, House, Inbox, Moon, Sun } from 'lucide-react'
import { NavLink, useLocation } from 'react-router'
import { Progress } from '@/components/ui/progress'
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarHeader,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarRail,
} from '@/components/ui/sidebar'
import { TasksIndicator } from '@/components/tasks-indicator'
import { useOverview } from '@/lib/api'
import { useTheme } from '@/lib/theme'

export function AppSidebar() {
  const { data } = useOverview()
  const { pathname } = useLocation()
  const { theme, toggle } = useTheme()
  const s = data?.byStatus
  const active = s ? s.shortlisted + s.prepared + s.applied + s.interview + s.offer : 0
  const nav = [
    { to: '/', label: 'Oggi', icon: House, count: undefined, match: (p: string) => p === '/' },
    { to: '/offerte', label: 'Offerte', icon: Inbox, count: s?.new, match: (p: string) => p.startsWith('/offerte') },
    {
      to: '/candidature', label: 'Candidature', icon: BriefcaseBusiness, count: active,
      match: (p: string) => p.startsWith('/candidature'),
    },
  ]
  const target = data?.weeklyTarget[0] ?? 15
  const done = data?.appliedWeek ?? 0

  return (
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <NavLink to="/">
                <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M5 12.5 10 17.5 19 7" />
                  </svg>
                </span>
                <span className="grid leading-tight">
                  <span className="font-semibold">jobhunt</span>
                  <span className="text-xs text-muted-foreground">Tirocini all’estero</span>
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
                  <SidebarMenuButton asChild isActive={item.match(pathname)} tooltip={item.label} className="h-9">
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
        <TasksIndicator />
        <div className="rounded-lg border bg-card p-3 group-data-[collapsible=icon]:hidden">
          <div className="flex items-baseline justify-between text-xs">
            <span className="text-muted-foreground">Inviate questa settimana</span>
            <span className="tabular font-semibold">
              {done}/{target}
            </span>
          </div>
          <Progress value={Math.min(100, (done / target) * 100)} className="mt-2 h-1.5" />
        </div>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton onClick={toggle} tooltip={theme === 'dark' ? 'Tema chiaro' : 'Tema scuro'}>
              {theme === 'dark' ? <Sun /> : <Moon />}
              <span>{theme === 'dark' ? 'Tema chiaro' : 'Tema scuro'}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
