import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Download, EyeOff, Loader2, ShieldAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useFlag } from '@/lib/flags'
import { Button } from '@/components/ui/button'
import { useMeQuery } from '@/services/authApi'
import { useGetProtectionStatusQuery } from '@/services/protectionApi'
import { detectAdBlock, installBlurShield, type BlurShield, type ShieldReason } from '@/lib/contentProtection'
import { getTracker } from '@/lib/tracker'
import { hasSession as signedIn } from '@/lib/authSession'

/** Routes outside the signed-in student area: never guarded. */
const PUBLIC = new Set(['/', '/login', '/register', '/pending-approval', '/terms', '/return-policy', '/privacy'])
/** Course content (lectures, documents, exams): also blurred when the window loses focus. */
const isContentRoute = (path: string) => path.startsWith('/courses/')

/**
 * Stops the platform for a signed-in STUDENT while something breaks the content rules:
 *  - an ad / content blocker is active            → blocking overlay until it is disabled
 *  - a download manager (IDM…) grabbed a video    → blocking overlay (server-side detection)
 * and blurs course content while the window is hidden / unfocused or a screenshot key is pressed.
 * Off when the server's content_protection flag is off (backend/core/flags.py).
 */
export function ContentProtectionGuard() {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  let hasSession = false
  try {
    hasSession = signedIn()
  } catch {
    /* storage blocked */
  }
  const { data: me } = useMeQuery(undefined, { skip: !hasSession })
  const contentProtection = useFlag('content_protection')
  const enabled = contentProtection && hasSession
    && me?.user_type === 'STUDENT' && !PUBLIC.has(pathname)
  const onContent = enabled && isContentRoute(pathname)

  /* ── Ad blocker ─────────────────────────────────────────────── */
  const [adBlock, setAdBlock] = useState(false)
  const [checking, setChecking] = useState(false)
  const reported = useRef(false)
  const checkAdBlock = useCallback(async (manual = false) => {
    if (manual === true) setChecking(true) // spinner only for the "Check again" button
    const blocked = await detectAdBlock()
    setAdBlock(blocked)
    setChecking(false)
    if (blocked && !reported.current) getTracker()?.push('adblock_detected', {})
    reported.current = blocked
  }, [])

  useEffect(() => {
    if (!enabled) return
    const check = () => { void checkAdBlock() }
    const first = window.setTimeout(check, 0)
    const id = window.setInterval(check, 60_000)
    window.addEventListener('focus', check)
    return () => { window.clearTimeout(first); window.clearInterval(id); window.removeEventListener('focus', check) }
  }, [enabled, checkAdBlock])

  /* ── Download managers (server-side detection) ─────────────── */
  const { data: status, refetch, isFetching } = useGetProtectionStatusQuery(undefined, {
    skip: !enabled,
    pollingInterval: onContent ? 15_000 : 60_000,
    refetchOnFocus: true,
  })
  useEffect(() => { if (enabled) void refetch() }, [pathname, enabled, refetch])
  const downloadTool = !!status?.enabled && status.download_tool

  /* ── Blur shield ───────────────────────────────────────────── */
  const [shield, setShield] = useState<ShieldReason | null>(null)
  const shieldRef = useRef<BlurShield | null>(null)
  useEffect(() => {
    if (!onContent) return
    const sh = installBlurShield(setShield, () => getTracker()?.push('screenshot_attempt', {}))
    shieldRef.current = sh
    return () => { sh.uninstall(); shieldRef.current = null; setShield(null) }
  }, [onContent])

  if (!enabled) return null

  if (downloadTool || adBlock) {
    const isDl = downloadTool
    return (
      <div role="alertdialog" aria-modal="true" aria-labelledby="protection-title" aria-describedby="protection-body"
        className="fixed inset-0 z-[9999] flex items-center justify-center bg-background/95 backdrop-blur-xl px-6">
        <div className="max-w-md w-full rounded-2xl border border-border bg-card p-7 text-center shadow-2xl">
          {isDl ? <Download className="w-12 h-12 text-destructive mx-auto mb-4" /> : <ShieldAlert className="w-12 h-12 text-gold mx-auto mb-4" />}
          <h2 id="protection-title" className="text-lg font-bold text-foreground mb-2">
            {t(isDl ? 'protection.downloadTitle' : 'protection.adblockTitle')}
          </h2>
          <p id="protection-body" className="text-sm text-muted-foreground leading-relaxed mb-4">
            {t(isDl ? 'protection.downloadBody' : 'protection.adblockBody')}
          </p>
          <ol className="text-start text-sm text-foreground/90 space-y-1.5 mb-5 list-decimal ps-5">
            {(isDl
              ? ['protection.downloadStep1', 'protection.downloadStep2', 'protection.downloadStep3']
              : ['protection.adblockStep1', 'protection.adblockStep2', 'protection.adblockStep3']
            ).map((k) => <li key={k}>{t(k)}</li>)}
          </ol>
          {isDl && (
            <p className="text-xs text-muted-foreground mb-4">
              {t('protection.downloadWait', { minutes: Math.ceil((status?.retry_after ?? 180) / 60) })}
            </p>
          )}
          <Button className="w-full" disabled={checking || isFetching}
            onClick={() => { if (isDl) void refetch(); else void checkAdBlock(true) }}>
            {checking || isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : t('protection.checkAgain')}
          </Button>
          <p className="text-[11px] text-muted-foreground/70 mt-4">{t('protection.policy')}</p>
        </div>
      </div>
    )
  }

  if (shield) {
    return (
      <div role={shield === 'screenshot' ? 'alertdialog' : 'status'} aria-live="polite"
        className={`fixed inset-0 z-[9998] flex items-center justify-center px-6 text-center select-none ${
          shield === 'screenshot' ? 'bg-black backdrop-blur-3xl' : 'bg-background/70 backdrop-blur-2xl'}`}
        onClick={() => { if (shield !== 'screenshot') window.focus() }}>
        {/* the screenshot cover is black in both themes; the other one takes the theme's own card, so its text can be read in light mode */}
        <div className={shield === 'screenshot' ? 'max-w-sm' : 'max-w-sm rounded-2xl border border-border bg-card p-7 shadow-2xl'}>
          <EyeOff className="w-10 h-10 text-gold mx-auto mb-3" />
          <h2 className={`text-base font-bold mb-1 ${shield === 'screenshot' ? 'text-white' : 'text-foreground'}`}>
            {t(shield === 'screenshot' ? 'protection.screenshotTitle' : 'protection.blurTitle')}
          </h2>
          <p className={`text-sm ${shield === 'screenshot' ? 'text-white/70' : 'text-muted-foreground'}`}>
            {t(shield === 'screenshot' ? 'protection.screenshotBody' : 'protection.blurBody')}
          </p>
          {shield === 'screenshot' && (
            <Button className="mt-5" onClick={() => shieldRef.current?.acknowledge()}>
              {t('protection.continue')}
            </Button>
          )}
        </div>
      </div>
    )
  }
  return null
}
