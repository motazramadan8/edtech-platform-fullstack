import { createContext, useContext, useEffect, useState } from 'react'
import { THEME_CHOSEN_KEY, THEME_KEY, UI_LAST_KEY, effectiveTheme, read, type Theme } from '@/lib/theme'

interface ThemeContextValue {
  theme: Theme
  toggleTheme: () => void
  /** Called by UiVersionProvider when the screen set is settled ('v2' = the redesign). */
  setRedesign: (on: boolean) => void
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  toggleTheme: () => {},
  setRedesign: () => {},
})

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [saved, setSaved] = useState<Theme | null>(() => {
    // 'lp-theme' = legacy key of the landing page's former separate theme state.
    const value = read(THEME_KEY) ?? read('lp-theme')
    return value === 'light' || value === 'dark' ? value : null
  })
  const [chosen, setChosen] = useState(() => read(THEME_CHOSEN_KEY) === '1')
  // until the screen set is settled: what this browser last settled on (the same guess index.html makes)
  const [redesign, setRedesign] = useState(() => read(UI_LAST_KEY) === 'v2')
  const theme = effectiveTheme(saved, chosen, redesign)

  useEffect(() => {
    const root = document.documentElement
    if (theme === 'dark') {
      root.classList.add('dark')
    } else {
      root.classList.remove('dark')
    }
    root.style.colorScheme = theme
  }, [theme])

  // The current screens' saved value is written as before (the default 'dark' included), never the redesign's
  // default: a browser that goes back to the current screens finds what it had.
  useEffect(() => {
    try {
      localStorage.setItem(THEME_KEY, saved ?? 'dark')
      localStorage.removeItem('lp-theme')
    } catch {
      /* storage unavailable (private mode) — theme still applies for this visit */
    }
  }, [saved])

  function toggleTheme() {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    setSaved(next)
    setChosen(true)
    try { localStorage.setItem(THEME_CHOSEN_KEY, '1') } catch { /* this visit only */ }
  }

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, setRedesign }}>
      {children}
    </ThemeContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export const useTheme = () => useContext(ThemeContext)
