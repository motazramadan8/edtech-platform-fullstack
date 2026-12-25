/** Provides useUiVersion() (lib/uiVersion.ts) to the whole app, and loads the platform fonts when on. */
import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useClientConfigQuery } from '@/services/configApi'
import { ExamRunningContext, UiVersionContext, liveVersion, nextHeld, type UiVersion } from '@/lib/uiVersion'
import { useTheme } from '@/context/ThemeContext'
import { UI_LAST_KEY } from '@/lib/theme'

// Alexandria (headings) + IBM Plex Sans Arabic (text): the platform fonts of the redesign (§1.1).
const FONTS_HREF =
  'https://fonts.googleapis.com/css2?family=Alexandria:wght@500;600;700&family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap'

function usePlatformFonts(on: boolean) {
  useEffect(() => {
    if (!on || document.getElementById('ui-v2-fonts')) return
    const link = document.createElement('link')
    link.id = 'ui-v2-fonts'
    link.rel = 'stylesheet'
    link.href = FONTS_HREF
    document.head.appendChild(link)
  }, [on])
}

/** The redesign's light default (ThemeContext): told once the version settles, and remembered for index.html. */
function useRedesignTheme(version: UiVersion) {
  const { setRedesign } = useTheme()
  useEffect(() => {
    if (version === 'loading') return
    setRedesign(version === 'v2')
    try { localStorage.setItem(UI_LAST_KEY, version) } catch { /* this visit only */ }
  }, [version, setRedesign])
}

export function UiVersionProvider({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation()
  const { data, isError, isSuccess } = useClientConfigQuery()
  const live = liveVersion({ isError, isSuccess, flags: data?.flags })
  const [held, setHeld] = useState<UiVersion>(live)
  const [standIn, setStandIn] = useState(isError) // the held v1 is there only because the config failed
  const [examRunning, setExamRunning] = useState(false)
  const next = nextHeld(held, live, pathname, standIn && !examRunning)
  if (next !== held) { setHeld(next); setStandIn(isError) } // adjust during render: no frame shows the stale value
  usePlatformFonts(next === 'v2')
  useRedesignTheme(next)
  return (
    <ExamRunningContext.Provider value={setExamRunning}>
      <UiVersionContext.Provider value={next}>{children}</UiVersionContext.Provider>
    </ExamRunningContext.Provider>
  )
}
