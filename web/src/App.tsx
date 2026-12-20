import { QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Outlet, Route, Routes } from 'react-router'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AppSidebar } from '@/components/app-sidebar'
import { MobileNav } from '@/components/mobile-nav'
import { queryClient } from '@/lib/api'
import { ThemeProvider } from '@/lib/theme'
import { ApplicationsPage } from '@/pages/applications'
import { HomePage } from '@/pages/home'
import { JobPage } from '@/pages/job'
import { LandingPage } from '@/pages/landing'
import { OffersPage } from '@/pages/offers'
import { SettingsPage } from '@/pages/settings'

export default function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>
          <BrowserRouter>
            <Routes>
              {/* La landing sta su / e occupa tutta la pagina; l'app, con la sidebar, parte da /oggi */}
              <Route path="/" element={<LandingPage />} />
              <Route element={<AppShell />}>
                <Route path="/oggi" element={<HomePage />} />
                <Route path="/offerte" element={<OffersPage />} />
                <Route path="/offerte/:id" element={<JobPage />} />
                <Route path="/candidature" element={<ApplicationsPage />} />
                <Route path="/impostazioni" element={<SettingsPage />} />
                <Route path="*" element={<HomePage />} />
              </Route>
            </Routes>
          </BrowserRouter>
          <Toaster
            position="bottom-right"
            richColors={false}
            closeButton
            mobileOffset={{ bottom: 'calc(4.75rem + env(safe-area-inset-bottom))' }}
          />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  )
}

function AppShell() {
  return (
    <SidebarProvider>
      <AppSidebar />
      {/* min-w-0: a wide child (the stage row) scrolls inside itself instead of widening the page;
          on a phone the bottom padding keeps the last item clear of the tab bar */}
      <SidebarInset className="min-w-0 pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
        <Outlet />
      </SidebarInset>
      <MobileNav />
    </SidebarProvider>
  )
}
