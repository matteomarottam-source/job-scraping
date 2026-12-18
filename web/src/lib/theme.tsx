// The app is light only (the dark theme was dropped with the computis.it restyle).
import type { ReactNode } from 'react'

export function ThemeProvider({ children }: { children: ReactNode }) {
  document.documentElement.classList.remove('dark')
  localStorage.removeItem('jh-theme')
  return children
}
