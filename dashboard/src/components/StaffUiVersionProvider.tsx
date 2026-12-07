/** Provides useStaffUiVersion() and useStaffTheme() (lib/uiVersion.ts); loads the platform fonts when on. */
import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useClientConfigQuery } from '@/services/configApi'
import { StaffUiContext, THEME_KEY, liveVersion, nextHeld, rememberVersion, savedTheme, type StaffTheme, type UiVersion } from '@/lib/uiVersion'

const FONTS_HREF =
  'https://fonts.googleapis.com/css2?family=Alexandria:wght@500;600;700&family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap'

export function StaffUiVersionProvider({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation()
  const { data, isError, isSuccess } = useClientConfigQuery()
  const live = liveVersion({ isError, isSuccess, flags: data?.flags })
  const [held, setHeld] = useState<UiVersion>(live)
  const version = nextHeld(held, live, pathname)
  if (version !== held) setHeld(version)

  const [theme, setTheme] = useState<StaffTheme>(savedTheme)
  const toggleTheme = () => setTheme((t) => {
    const next = t === 'dark' ? 'light' : 'dark'
    try { localStorage.setItem(THEME_KEY, next) } catch { /* storage unavailable: applies for this visit */ }
    return next
  })

  useEffect(() => { rememberVersion(version) }, [version])

  useEffect(() => {
    if (version !== 'v2' || document.getElementById('ui-v2-fonts')) return
    const link = document.createElement('link')
    link.id = 'ui-v2-fonts'
    link.rel = 'stylesheet'
    link.href = FONTS_HREF
    document.head.appendChild(link)
  }, [version])

  return <StaffUiContext.Provider value={{ version, theme, toggleTheme }}>{children}</StaffUiContext.Provider>
}
