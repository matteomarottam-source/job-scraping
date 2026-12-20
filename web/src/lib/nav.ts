import { BriefcaseBusiness, House, Inbox, Settings } from 'lucide-react'
import { useLocation } from 'react-router'
import { useOverview } from '@/lib/api'

/** The four sections, with their counts: shared by the sidebar (computer) and the bottom bar (phone). */
export function useNav() {
  const { data } = useOverview()
  const { pathname } = useLocation()
  const s = data?.byStatus
  const active = s ? s.shortlisted + s.prepared + s.applied + s.interview + s.offer : 0
  const items = [
    { to: '/oggi', label: 'Oggi', icon: House, count: undefined as number | undefined, current: pathname === '/oggi' },
    { to: '/offerte', label: 'Offerte', icon: Inbox, count: s?.new, current: pathname.startsWith('/offerte') },
    { to: '/candidature', label: 'Candidature', icon: BriefcaseBusiness, count: active, current: pathname.startsWith('/candidature') },
    { to: '/impostazioni', label: 'Impostazioni', icon: Settings, count: undefined, current: pathname.startsWith('/impostazioni') },
  ]
  return { data, items }
}
