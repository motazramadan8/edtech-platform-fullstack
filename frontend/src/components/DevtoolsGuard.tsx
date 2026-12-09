import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { ShieldAlert } from 'lucide-react'
import { useFlag } from '@/lib/flags'
import { installDevtoolsGuard } from '@/lib/devtoolsGuard'
import { useTranslation } from 'react-i18next'
import { hasSession as signedIn } from '@/lib/authSession'

/** Active for logged-in platform users in production builds (see lib/devtoolsGuard.ts for limits). */
export function DevtoolsGuard() {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const blockDevtools = useFlag('block_devtools')
  let hasSession = false
  try {
    hasSession = signedIn()
  } catch {
    /* storage blocked */
  }
  const enabled = import.meta.env.PROD && blockDevtools && hasSession

  useEffect(() => {
    if (!enabled) return
    const uninstall = installDevtoolsGuard(setOpen)
    return () => {
      uninstall()
      setOpen(false)
    }
    // re-evaluated on navigation (login / logout change `enabled`)
  }, [enabled, pathname])

  if (!enabled || !open) return null
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="devtools-guard-title"
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-background/95 backdrop-blur-xl px-6 text-center"
    >
      <div className="max-w-sm">
        <ShieldAlert className="w-12 h-12 text-gold mx-auto mb-4" />
        <h2 id="devtools-guard-title" className="text-lg font-bold text-foreground mb-2">
          {t('devtools.title')}
        </h2>
        <p className="text-sm text-muted-foreground leading-relaxed">
          {t('devtools.body')}
        </p>
      </div>
    </div>
  )
}
