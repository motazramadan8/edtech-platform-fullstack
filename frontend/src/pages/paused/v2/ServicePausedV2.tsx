/** The paused page in the redesign (ui_v2): the same texts and action as the current look, in the public frame. */
import { Loader2, PauseCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Card, IconBox, buttonClass } from '@/components/kit'
import { AuthFrameV2 } from '@/pages/auth/v2/AuthFrameV2'
import { usePausedPage } from '../usePausedPage'

export function ServicePausedV2() {
  const { t } = useTranslation()
  const { brand, signedIn, signingOut, signOut } = usePausedPage()
  return (
    <AuthFrameV2 screen="paused-v2">
      <Card className="flex flex-col items-center gap-3 p-8 text-center shadow-[var(--ui-shadow)]">
        <IconBox tone="primary" size="lg"><PauseCircle className="h-8 w-8" /></IconBox>
        <h1 className="m-0 font-ui-display text-2xl font-bold text-ui-ink">{t('paused.title')}</h1>
        <p className="m-0 text-[15px] leading-relaxed text-ui-ink-soft">{t('paused.body', { brand })}</p>
        {signedIn && (
          <button type="button" onClick={signOut} disabled={signingOut} className={buttonClass('outline', 'mt-3 w-full')}>
            {signingOut && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
            {signingOut ? t('paused.signingOut') : t('common.logout')}
          </button>
        )}
      </Card>
    </AuthFrameV2>
  )
}
