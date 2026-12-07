/** The redesigned 404 (ui_v2): same texts, and the same "home" link the current screen computes (passed in). */
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { SearchX } from 'lucide-react'
import { Card, IconBox, buttonClass } from '@/components/kit'
import { AuthFrameV2 } from '@/pages/auth/v2/AuthFrameV2'

export function PageNotFoundV2({ home }: { home: string }) {
  const { t } = useTranslation()
  return (
    <AuthFrameV2 screen="not-found-v2">
      <Card className="flex flex-col items-center gap-3 p-8 text-center shadow-[var(--ui-shadow)]">
        <IconBox tone="accent" size="lg"><SearchX className="h-8 w-8" /></IconBox>
        <p className="m-0 font-ui-display text-6xl font-bold tabular-nums text-ui-primary-ink" dir="ltr">{t('notFound.code')}</p>
        <h1 className="m-0 font-ui-display text-2xl font-bold text-ui-ink">{t('notFound.title')}</h1>
        <p className="m-0 text-[15px] text-ui-ink-soft">{t('notFound.body')}</p>
        <Link to={home} replace className={buttonClass('primary', 'mt-3')}>{t('common.backHome')}</Link>
      </Card>
    </AuthFrameV2>
  )
}
