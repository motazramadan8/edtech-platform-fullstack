/**
 * The student app while the service is paused (backend core.suspension; components/SuspensionGate.tsx shows it on
 * every route but the legal pages). Calm and plain: the client's mark and name, one sentence, and "Sign out" when
 * a session is held. No data, no navigation, no account menu, no contact, never a vendor name. No WebGL or canvas
 * effect (CLAUDE.md): nothing of the landing page is mounted.
 */
import { PauseCircle, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { BRAND } from '@client/brand'
import { Button } from '@/components/ui/button'
import { ThemeToggle } from '@/components/ThemeToggle'
import { LanguageToggle } from '@/components/LanguageToggle'
import { usePublicUiV2 } from '@/lib/publicUiVersion'
import { usePausedPage } from './usePausedPage'
import { ServicePausedV2 } from './v2/ServicePausedV2'

function ServicePausedV1() {
  const { t } = useTranslation()
  const { brand, signedIn, signingOut, signOut } = usePausedPage()
  return (
    <div className="gold-adaptive min-h-screen bg-background grid-pattern flex flex-col items-center justify-center px-4 py-12 relative">
      <div className="absolute top-4 end-4 z-20 flex gap-2">
        <LanguageToggle />
        <ThemeToggle />
      </div>
      <main className="w-full max-w-md relative z-10 text-center" data-paused>
        <div className="flex flex-col items-center mb-8">
          <img src={BRAND.assets.iconmark} alt="" className="h-14 w-14 object-contain mb-3" />
          <p className="font-display font-bold text-2xl text-foreground">{brand}</p>
        </div>
        <div className="glass-card p-8">
          <div className="flex justify-center mb-5">
            <div className="w-20 h-20 rounded-full bg-astral/10 flex items-center justify-center">
              <PauseCircle aria-hidden="true" className="w-10 h-10 text-astral" />
            </div>
          </div>
          <h1 className="text-xl font-bold text-foreground mb-3">{t('paused.title')}</h1>
          <p className="text-muted-foreground text-sm leading-relaxed">{t('paused.body', { brand })}</p>
          {signedIn && (
            <Button variant="outline" className="mt-6 w-full h-auto py-3 rounded-xl text-sm" onClick={signOut} disabled={signingOut}>
              {signingOut ? <><Loader2 aria-hidden="true" className="w-4 h-4 animate-spin" /> {t('paused.signingOut')}</> : t('common.logout')}
            </Button>
          )}
        </div>
      </main>
    </div>
  )
}

/** ui_v2 picks the redesigned look (docs/design/redesign.md §6.2); otherwise the current screens' look. */
export default function ServicePausedPage() {
  return usePublicUiV2() ? <ServicePausedV2 /> : <ServicePausedV1 />
}
