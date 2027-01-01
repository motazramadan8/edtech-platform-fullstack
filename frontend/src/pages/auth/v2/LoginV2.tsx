/**
 * The redesigned sign-in (ui_v2). Behaviour is the current screen's, by construction: the same useLoginForm hook
 * (same request, phone normalising, lock countdown, error text, token handling and redirects), and the same
 * `parent_dashboard` flag deciding whether the student / parent tabs exist at all.
 */
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { GraduationCap, Loader2, Users } from 'lucide-react'
import { Button, Card } from '@/components/kit'
import { useLoginForm } from '@/hooks/useLoginForm'
import { formatCountdown } from '@/lib/loginLock'
import { useFlag } from '@/lib/flags'
import { cn } from '@/lib/utils'
import type { UserRole } from '@/types/index'
import { AuthFrameV2, AuthHeadingV2, FieldV2, NoticeV2, PasswordInputV2 } from './AuthFrameV2'
import { inputClassV2 } from './styles'

function UserTypeTabsV2({ value, onChange }: { value: UserRole; onChange: (type: UserRole) => void }) {
  const { t } = useTranslation()
  return (
    <div className="mb-6 grid grid-cols-2 gap-1 rounded-2xl bg-ui-sunken p-1">
      {(['student', 'parent'] as const).map((type) => {
        const Icon = type === 'student' ? GraduationCap : Users
        const active = value === type
        return (
          <button key={type} type="button" onClick={() => onChange(type)} aria-pressed={active}
            className={cn(
              'flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold transition-colors cursor-pointer',
              active ? 'bg-ui-card text-ui-primary-ink shadow-[var(--ui-shadow)]' : 'text-ui-ink-soft hover:text-ui-ink',
            )}>
            <Icon aria-hidden="true" className="h-4 w-4" />
            {type === 'student' ? t('auth.student') : t('auth.parent')}
          </button>
        )
      })}
    </div>
  )
}

export function LoginV2() {
  const {
    userType, setUserType,
    phone, setPhone,
    password, setPassword,
    isLoading, fieldError, lockedFor, signedOut,
    handleSubmit,
  } = useLoginForm()
  const parentPortal = useFlag('parent_dashboard')
  const { t } = useTranslation()

  return (
    <AuthFrameV2
      screen="login-v2"
      footer={<Link to="/" className="hover:text-ui-primary-ink">{t('auth.backToHome')}</Link>}
    >
      <Card className="p-6 shadow-[var(--ui-shadow)] sm:p-8">
        <AuthHeadingV2 title={t('auth.login.title')} subtitle={t('auth.login.subtitle')} />

        {parentPortal && <UserTypeTabsV2 value={userType} onChange={setUserType} />}

        {parentPortal && userType === 'parent' && (
          <NoticeV2 tone="info" className="mb-5">
            {t('auth.login.parentNote')}
            <br />
            <span className="text-xs opacity-80">{t('auth.login.parentHint')}</span>
          </NoticeV2>
        )}

        {signedOut && <NoticeV2 tone="warn" role="status" className="mb-5">{t(`auth.device.${signedOut}`)}</NoticeV2>}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <FieldV2 label={t('auth.phone')} htmlFor="login-phone">
            <input id="login-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)}
              placeholder="01XXXXXXXXX" required dir="ltr" className={cn(inputClassV2, 'text-page-start')}
              disabled={isLoading} autoComplete="username" />
          </FieldV2>

          <FieldV2 label={t('auth.password')} htmlFor="login-password" required>
            <PasswordInputV2 id="login-password" value={password} onChange={setPassword} disabled={isLoading} />
          </FieldV2>

          {lockedFor > 0 ? (
            <NoticeV2 tone="warn" role="timer">
              <div className="mb-1 font-bold">{t('auth.login.lockedTitle')}</div>
              <div>
                {t('auth.login.lockedTryAgainIn')}{' '}
                <span className="text-base font-bold tabular-nums" dir="ltr">{formatCountdown(lockedFor)}</span>
              </div>
            </NoticeV2>
          ) : fieldError && (
            <NoticeV2 tone="bad" role="alert">{fieldError}</NoticeV2>
          )}

          <Button type="submit" className="mt-2 w-full" disabled={isLoading || lockedFor > 0}>
            {isLoading ? (
              <><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />{t('auth.login.submitting')}</>
            ) : t('auth.login.submit')}
          </Button>
        </form>

        {userType === 'student' && (
          <p className="mt-6 text-center text-sm text-ui-ink-soft">
            {t('auth.login.noAccount')}{' '}
            <Link to="/register" className="font-bold text-ui-primary-ink hover:underline">{t('auth.login.registerNow')}</Link>
          </p>
        )}
      </Card>
    </AuthFrameV2>
  )
}
