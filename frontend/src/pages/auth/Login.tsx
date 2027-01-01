import { Link } from 'react-router-dom'
import { motion } from 'motion/react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Alert } from '@/components/ui/alert'
import { AuthLogo } from '@/components/auth/AuthLogo'
import { UserTypeTabs } from '@/components/auth/UserTypeTabs'
import { PasswordField } from '@/components/auth/PasswordField'
import { FormField } from '@/components/auth/FormField'
import { ThemeToggle } from '@/components/ThemeToggle'
import { LanguageToggle } from '@/components/LanguageToggle'
import { useLoginForm } from '@/hooks/useLoginForm'
import { useTranslation } from 'react-i18next'
import { formatCountdown } from '@/lib/loginLock'
import { useFlag } from '@/lib/flags'
import { usePublicUiV2 } from '@/lib/publicUiVersion'
import { LoginV2 } from './v2/LoginV2'

function LoginV1() {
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
    <div
      className="gold-adaptive min-h-screen bg-background grid-pattern flex flex-col items-center justify-center px-4 py-12 relative overflow-hidden"
    >
      <div className="absolute top-1/3 start-1/3 w-[500px] h-[500px] rounded-full bg-astral/5 blur-[140px] pointer-events-none" />
      <div className="absolute bottom-1/4 end-1/4 w-80 h-80 rounded-full bg-gold/5 blur-[100px] pointer-events-none" />

      <div className="absolute top-4 end-4 z-20 flex gap-2">
        <LanguageToggle />
        <ThemeToggle />
      </div>

      <motion.div
        className="w-full max-w-md relative z-10"
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: 'easeOut' }}
      >
        <AuthLogo />

        <div className="glass-card p-8">
          <h2 className="text-xl font-bold text-center text-foreground mb-1">{t('auth.login.title')}</h2>
          <p className="text-maya/55 text-sm text-center mb-7">{t('auth.login.subtitle')}</p>

          {parentPortal && <UserTypeTabs value={userType} onChange={setUserType} />}

          {parentPortal && userType === 'parent' && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }}>
              <Alert variant="info" className="mb-5 text-center leading-relaxed">
                {t('auth.login.parentNote')}
                <br />
                <span className="text-xs opacity-70">
                  {t('auth.login.parentHint')}
                </span>
              </Alert>
            </motion.div>
          )}

          {signedOut && (
            <Alert variant="warning" role="status" className="mb-5 text-center text-sm">{t(`auth.device.${signedOut}`)}</Alert>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <FormField label={t('auth.phone')}>
              <Input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="01XXXXXXXXX"
                required
                dir="ltr"
                className="text-page-start"
                disabled={isLoading}
              />
            </FormField>

            <PasswordField
              label={t('auth.password')}
              value={password}
              onChange={setPassword}
              disabled={isLoading}
            />

            {lockedFor > 0 ? (
              <Alert variant="warning" className="text-center text-sm py-3" role="timer" aria-live="polite">
                <div className="font-bold mb-1">{t('auth.login.lockedTitle')}</div>
                <div>
                  {t('auth.login.lockedTryAgainIn')}{' '}
                  <span className="font-bold tabular-nums text-base" dir="ltr">{formatCountdown(lockedFor)}</span>
                </div>
              </Alert>
            ) : fieldError && (
              <Alert variant="destructive" className="text-center text-sm py-2">
                {fieldError}
              </Alert>
            )}

            <Button
              type="submit"
              className="w-full h-auto py-3 rounded-xl text-base mt-2"
              disabled={isLoading || lockedFor > 0}
            >
              {isLoading ? (
                <span className="flex items-center justify-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {t('auth.login.submitting')}
                </span>
              ) : (
                t('auth.login.submit')
              )}
            </Button>
          </form>

          {userType === 'student' && (
            <p className="text-center text-sm text-maya/55 mt-6">
              {t('auth.login.noAccount')}{' '}
              <Link to="/register" className="text-gold-light hover:text-gold font-bold transition-colors">
                {t('auth.login.registerNow')}
              </Link>
            </p>
          )}
        </div>

        <p className="text-center text-xs text-maya/30 mt-6">
          <Link to="/" className="hover:text-maya/60 transition-colors">{t('auth.backToHome')}</Link>
        </p>
      </motion.div>
    </div>
  )
}

/** ui_v2 picks the redesigned screen (docs/design/redesign.md §6.2); otherwise the current one, unchanged. */
export default function LoginPage() {
  return usePublicUiV2() ? <LoginV2 /> : <LoginV1 />
}
