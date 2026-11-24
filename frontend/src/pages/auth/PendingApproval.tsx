import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { motion } from 'motion/react'
import { Clock, CheckCircle2, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AuthLogo } from '@/components/auth/AuthLogo'
import { ThemeToggle } from '@/components/ThemeToggle'
import { LanguageToggle } from '@/components/LanguageToggle'
import { useLazyMeQuery } from '@/services/authApi'
import { Alert } from '@/components/ui/alert'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { clearCredentials, selectCurrentToken, setUser } from '@/features/auth/authSlice'
import { logout as endSession } from '@/lib/session'
import { useTranslation } from 'react-i18next'

export default function PendingApprovalPage() {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const token = useAppSelector(selectCurrentToken)
  const [fetchMe, { isFetching: checking }] = useLazyMeQuery()
  const [status, setStatus] = useState<string | null>(null)

  async function handleLogout() {
    dispatch(clearCredentials())
    await endSession(token) // revokes the token, clears the session and reloads into /login
  }

  async function handleCheckStatus() {
    setStatus(null)
    // Not logged in (e.g. right after registering): log in to check.
    if (!localStorage.getItem('refreshToken')) {
      localStorage.removeItem('pendingApproval')
      navigate('/login')
      return
    }
    try {
      // Always ask the server — never trust a cached answer for this.
      const user = await fetchMe(undefined, false).unwrap()
      dispatch(setUser(user))
      if (user.user_type !== 'STUDENT' || user.is_approved === true) {
        localStorage.removeItem('pendingApproval')
        navigate(user.user_type === 'PARENT' ? '/parent-dashboard' : '/dashboard', { replace: true })
      } else {
        setStatus(t('pending.notYet'))
      }
    } catch {
      // Session expired / account deactivated → log in again to see the real status.
      localStorage.removeItem('refreshToken')
      localStorage.removeItem('pendingApproval')
      dispatch(clearCredentials())
      navigate('/login')
    }
  }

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

        <div className="glass-card p-8 text-center">
          <div className="flex justify-center mb-5">
            <div className="relative">
              <div className="w-20 h-20 rounded-full bg-astral/10 flex items-center justify-center">
                <Clock className="w-10 h-10 text-astral" />
              </div>
              <motion.div
                className="absolute -top-1 -start-1 w-6 h-6 rounded-full bg-gold/20 flex items-center justify-center"
                animate={{ scale: [1, 1.2, 1] }}
                transition={{ repeat: Infinity, duration: 2 }}
              >
                <CheckCircle2 className="w-4 h-4 text-gold" />
              </motion.div>
            </div>
          </div>

          <h2 className="text-xl font-bold text-foreground mb-2">{t('pending.title')}</h2>
          <p className="text-maya/60 text-sm leading-relaxed mb-6">
            {t('pending.body')}
          </p>

          <div className="bg-muted dark:bg-atlantic/30 rounded-xl p-4 mb-6 text-start space-y-2">
            <div className="flex items-start gap-2 text-sm text-maya/70">
              <span className="text-gold mt-0.5">•</span>
              <span>{t('pending.tip1')}</span>
            </div>
            <div className="flex items-start gap-2 text-sm text-maya/70">
              <span className="text-gold mt-0.5">•</span>
              <span>{t('pending.tip2')}</span>
            </div>
            <div className="flex items-start gap-2 text-sm text-maya/70">
              <span className="text-gold mt-0.5">•</span>
              <span>{t('pending.tip3')}</span>
            </div>
          </div>

          {status && (
            <Alert variant="default" role="status" className="mb-4 text-sm text-center rounded-xl">
              {status}
            </Alert>
          )}

          <div className="flex gap-3">
            <Button
              variant="outline"
              className="flex-1 h-auto py-3 rounded-xl text-sm"
              onClick={handleLogout}
            >
              {t('common.logout')}
            </Button>
            <Button
              className="flex-1 h-auto py-3 rounded-xl text-sm"
              onClick={handleCheckStatus}
              disabled={checking}
            >
              {checking ? <><Loader2 className="w-4 h-4 animate-spin" /> {t('pending.checking')}</> : t('pending.check')}
            </Button>
          </div>
        </div>

        <p className="text-center text-xs text-maya/30 mt-6">
          <Link to="/" className="hover:text-maya/60 transition-colors">{t('auth.backToHome')}</Link>
        </p>
      </motion.div>
    </div>
  )
}
