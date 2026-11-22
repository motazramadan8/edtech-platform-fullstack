import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { motion } from 'motion/react'
import { Clock, CheckCircle2, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AuthLogo } from '@/components/auth/AuthLogo'
import { ThemeToggle } from '@/components/ThemeToggle'
import { useLazyMeQuery, useLogoutMutation } from '@/services/authApi'
import { Alert } from '@/components/ui/alert'
import { useAppDispatch } from '@/store/hooks'
import { clearCredentials, setUser } from '@/features/auth/authSlice'

export default function PendingApprovalPage() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const [logout] = useLogoutMutation()
  const [fetchMe, { isFetching: checking }] = useLazyMeQuery()
  const [status, setStatus] = useState<string | null>(null)

  async function handleLogout() {
    const refresh = localStorage.getItem('refreshToken') ?? ''
    try {
      await logout({ refresh }).unwrap()
    } finally {
      localStorage.removeItem('refreshToken')
      localStorage.removeItem('pendingApproval')
      dispatch(clearCredentials())
      navigate('/login', { replace: true })
    }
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
        setStatus('لم تتم الموافقة على حسابك بعد. سنقوم بإبلاغك فور تفعيله.')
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
      dir="rtl"
    >
      <div className="absolute top-1/3 right-1/3 w-[500px] h-[500px] rounded-full bg-astral/5 blur-[140px] pointer-events-none" />
      <div className="absolute bottom-1/4 left-1/4 w-80 h-80 rounded-full bg-gold/5 blur-[100px] pointer-events-none" />

      <div className="absolute top-4 left-4 z-20">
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
                className="absolute -top-1 -right-1 w-6 h-6 rounded-full bg-gold/20 flex items-center justify-center"
                animate={{ scale: [1, 1.2, 1] }}
                transition={{ repeat: Infinity, duration: 2 }}
              >
                <CheckCircle2 className="w-4 h-4 text-gold" />
              </motion.div>
            </div>
          </div>

          <h2 className="text-xl font-bold text-foreground mb-2">طلبك قيد المراجعة</h2>
          <p className="text-maya/60 text-sm leading-relaxed mb-6">
            تم استلام طلب التسجيل بنجاح. سيقوم فريقنا بمراجعته والتواصل معك في أقرب وقت ممكن.
          </p>

          <div className="bg-muted dark:bg-atlantic/30 rounded-xl p-4 mb-6 text-right space-y-2">
            <div className="flex items-start gap-2 text-sm text-maya/70">
              <span className="text-gold mt-0.5">•</span>
              <span>سيتم إرسال إشعار إليك عند تفعيل الحساب</span>
            </div>
            <div className="flex items-start gap-2 text-sm text-maya/70">
              <span className="text-gold mt-0.5">•</span>
              <span>يمكنك تسجيل الدخول مرة أخرى للتحقق من حالة طلبك</span>
            </div>
            <div className="flex items-start gap-2 text-sm text-maya/70">
              <span className="text-gold mt-0.5">•</span>
              <span>تأكد من صحة بياناتك ووثائقك المرفقة</span>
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
              تسجيل الخروج
            </Button>
            <Button
              className="flex-1 h-auto py-3 rounded-xl text-sm"
              onClick={handleCheckStatus}
              disabled={checking}
            >
              {checking ? <><Loader2 className="w-4 h-4 animate-spin" /> جارٍ التحقق...</> : 'التحقق من الموافقة'}
            </Button>
          </div>
        </div>

        <p className="text-center text-xs text-maya/30 mt-6">
          <Link to="/" className="hover:text-maya/60 transition-colors">← العودة للصفحة الرئيسية</Link>
        </p>
      </motion.div>
    </div>
  )
}
