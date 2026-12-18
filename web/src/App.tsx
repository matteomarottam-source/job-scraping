import { QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Route, Routes } from 'react-router'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AppSidebar } from '@/components/app-sidebar'
import { queryClient } from '@/lib/api'
import { ThemeProvider } from '@/lib/theme'
import { ApplicationsPage } from '@/pages/applications'
import { HomePage } from '@/pages/home'
import { JobPage } from '@/pages/job'
import { OffersPage } from '@/pages/offers'
import { SettingsPage } from '@/pages/settings'

export default function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>
          <BrowserRouter>
            <SidebarProvider>
              <AppSidebar />
              <SidebarInset>
                <Routes>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/offerte" element={<OffersPage />} />
                  <Route path="/offerte/:id" element={<JobPage />} />
                  <Route path="/candidature" element={<ApplicationsPage />} />
                  <Route path="/impostazioni" element={<SettingsPage />} />
                  <Route path="*" element={<HomePage />} />
                </Routes>
              </SidebarInset>
            </SidebarProvider>
          </BrowserRouter>
          <Toaster position="bottom-right" richColors={false} closeButton />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  )
}
