/**
 * The redesigned pending-approval screen (ui_v2): the same two actions as the current screen through the shared
 * usePendingApproval hook (log out; check the status, always asking the server), the same texts.
 */
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Check, Clock, Loader2 } from 'lucide-react'
import { Button, Card, IconBox } from '@/components/kit'
import { usePendingApproval } from '@/hooks/usePendingApproval'
import { AuthFrameV2, AuthHeadingV2, NoticeV2 } from './AuthFrameV2'

export function PendingApprovalV2() {
  const { t } = useTranslation()
  const { checking, status, handleLogout, handleCheckStatus } = usePendingApproval()

  return (
    <AuthFrameV2
      screen="pending-v2"
      footer={<Link to="/" className="text-xs hover:text-ui-primary-ink">{t('auth.backToHome')}</Link>}
    >
      <Card className="p-6 shadow-[var(--ui-shadow)] sm:p-8">
        <div className="mb-5 flex justify-center">
          <IconBox tone="primary" size="lg"><Clock className="h-8 w-8" /></IconBox>
        </div>
        <AuthHeadingV2 title={t('pending.title')} subtitle={t('pending.body')} />

        <ul className="mb-6 flex flex-col gap-2.5 rounded-2xl bg-ui-sunken p-4">
          {(['tip1', 'tip2', 'tip3'] as const).map((k) => (
            <li key={k} className="flex items-start gap-2.5 text-sm text-ui-ink-soft">
              <span aria-hidden="true" className="mt-0.5 flex h-5 w-5 flex-none items-center justify-center rounded-full bg-ui-tint-accent text-ui-accent-ink">
                <Check className="h-3 w-3" />
              </span>
              <span>{t(`pending.${k}`)}</span>
            </li>
          ))}
        </ul>

        {status && <NoticeV2 tone="info" role="status" className="mb-4">{status}</NoticeV2>}

        <div className="flex gap-3">
          <Button variant="outline" className="flex-1" onClick={handleLogout}>{t('common.logout')}</Button>
          <Button className="flex-1" onClick={handleCheckStatus} disabled={checking}>
            {checking ? <><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />{t('pending.checking')}</> : t('pending.check')}
          </Button>
        </div>
      </Card>
    </AuthFrameV2>
  )
}
