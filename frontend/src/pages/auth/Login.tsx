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
import { useLoginForm } from '@/hooks/useLoginForm'

export default function LoginPage() {
  const {
    userType, setUserType,
    phone, setPhone,
    password, setPassword,
    isLoading, fieldError,
    handleSubmit,
  } = useLoginForm()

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

        <div className="glass-card p-8">
          <h2 className="text-xl font-bold text-center text-foreground mb-1">تسجيل الدخول</h2>
          <p className="text-maya/55 text-sm text-center mb-7">أهلاً بك! سجّل دخولك للمتابعة</p>

          <UserTypeTabs value={userType} onChange={setUserType} />

          {userType === 'parent' && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }}>
              <Alert variant="info" className="mb-5 text-center leading-relaxed">
                يُنشأ حساب ولي الأمر تلقائيًا عند تسجيل الطالب.
                <br />
                <span className="text-xs opacity-70">
                  استخدم رقم هاتفك الذي أدخله الطالب أثناء التسجيل.
                </span>
              </Alert>
            </motion.div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <FormField label="رقم الهاتف">
              <Input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="01XXXXXXXXX"
                required
                dir="ltr"
                className="text-right"
                disabled={isLoading}
              />
            </FormField>

            <PasswordField
              label="كلمة المرور"
              value={password}
              onChange={setPassword}
              disabled={isLoading}
            />

            {fieldError && (
              <Alert variant="destructive" className="text-center text-sm py-2">
                {fieldError}
              </Alert>
            )}

            <Button
              type="submit"
              className="w-full h-auto py-3 rounded-xl text-base mt-2"
              disabled={isLoading}
            >
              {isLoading ? (
                <span className="flex items-center justify-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  جارٍ تسجيل الدخول...
                </span>
              ) : (
                'تسجيل الدخول'
              )}
            </Button>
          </form>

          {userType === 'student' && (
            <p className="text-center text-sm text-maya/55 mt-6">
              ليس لديك حساب؟{' '}
              <Link to="/register" className="text-gold-light hover:text-gold font-bold transition-colors">
                سجّل الآن
              </Link>
            </p>
          )}
        </div>

        <p className="text-center text-xs text-maya/30 mt-6">
          <Link to="/" className="hover:text-maya/60 transition-colors">← العودة للصفحة الرئيسية</Link>
        </p>
      </motion.div>
    </div>
  )
}
