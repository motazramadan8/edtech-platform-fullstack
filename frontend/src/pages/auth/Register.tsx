import { Link } from 'react-router-dom'
import { motion, AnimatePresence } from 'motion/react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Alert } from '@/components/ui/alert'
import { AuthLogo } from '@/components/auth/AuthLogo'
import { StepIndicator } from '@/components/auth/StepIndicator'
import { EducationTypeStep } from '@/components/auth/steps/EducationTypeStep'
import { GeneralPersonalStep } from '@/components/auth/steps/GeneralPersonalStep'
import { GeneralAcademicStep } from '@/components/auth/steps/GeneralAcademicStep'
import { GeneralContactStep } from '@/components/auth/steps/GeneralContactStep'
import { AccountStep } from '@/components/auth/steps/AccountStep'
import { IntlPersonalStep } from '@/components/auth/steps/IntlPersonalStep'
import { AdultPersonalStep } from '@/components/auth/steps/AdultPersonalStep'
import { AdultLearningStep } from '@/components/auth/steps/AdultLearningStep'
import { ThemeToggle } from '@/components/ThemeToggle'
import { useRegisterForm } from '@/hooks/useRegisterForm'
import { RegisterErrorsContext } from '@/lib/registerErrorsContext'

export default function SignUpPage() {
  const {
    step,
    form,
    error,
    fieldErrors,
    direction,
    isGeneral,
    isIntl,
    isAdult,
    isLastStep,
    isLocal,
    requiredDocs,
    docsNote,
    totalSteps,
    labels,
    cardTitle,
    cardSubtitle,
    choices,
    choicesLoading,
    isSubmitting,
    upd,
    goNext,
    goPrev,
    handleSubmit,
    selectEducationType,
  } = useRegisterForm()

  function renderStep() {
    if (step === 1)
      return <EducationTypeStep value={form.educationType} onSelect={selectEducationType} />

    if (choicesLoading && step > 1)
      return (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-astral" />
        </div>
      )

    if (isGeneral) {
      if (step === 2) return <GeneralPersonalStep form={form} upd={upd} choices={choices} />
      if (step === 3)
        return <GeneralAcademicStep form={form} upd={upd} choices={choices} docs={requiredDocs} isLocal={isLocal} />
      if (step === 4) return <GeneralContactStep form={form} upd={upd} choices={choices} />
      if (step === 5) return <AccountStep form={form} upd={upd} docs={requiredDocs} docsNote={docsNote} />
    }

    if (isIntl) {
      if (step === 2) return <IntlPersonalStep form={form} upd={upd} choices={choices} />
      if (step === 3) return <AccountStep form={form} upd={upd} docs={requiredDocs} />
    }

    if (isAdult) {
      if (step === 2) return <AdultPersonalStep form={form} upd={upd} choices={choices} />
      if (step === 3) return <AdultLearningStep form={form} upd={upd} choices={choices} />
      if (step === 4) return <AccountStep form={form} upd={upd} docs={[]} />
    }

    return null
  }

  return (
    <div
      className="gold-adaptive min-h-screen bg-background grid-pattern flex flex-col items-center justify-center px-4 py-12 relative overflow-hidden"
      dir="rtl"
    >
      <div className="absolute top-1/3 right-1/4 w-[500px] h-[500px] rounded-full bg-astral/5 blur-[140px] pointer-events-none" />
      <div className="absolute bottom-1/4 left-1/3 w-80 h-80 rounded-full bg-gold/5 blur-[100px] pointer-events-none" />

      <div className="absolute top-4 left-4 z-20">
        <ThemeToggle />
      </div>

      <div className="w-full max-w-lg relative z-10">
        <AuthLogo size="sm" />

        {step > 1 && (
          <StepIndicator currentStep={step} totalSteps={totalSteps} labels={labels} />
        )}

        <div className="glass-card p-6 sm:p-8">
          <h2 className="text-xl font-bold text-center text-foreground mb-1">{cardTitle}</h2>
          <p className="text-maya/55 text-sm text-center mb-6">{cardSubtitle}</p>

          <form onSubmit={handleSubmit} noValidate>
            <RegisterErrorsContext.Provider value={fieldErrors}>
            <AnimatePresence mode="wait" custom={direction}>
              <motion.div
                key={step}
                custom={direction}
                initial={{ opacity: 0, x: direction * 30 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: direction * -30 }}
                transition={{ duration: 0.22, ease: 'easeOut' }}
              >
                {renderStep()}
              </motion.div>
            </AnimatePresence>
            </RegisterErrorsContext.Provider>

            {error && (
              <Alert variant="destructive" className="mt-4 text-center" role="alert">
                {error}
              </Alert>
            )}

            {step > 1 && (
              <div className="flex gap-3 mt-6">
                <Button
                  type="button"
                  variant="outline"
                  onClick={goPrev}
                  disabled={isSubmitting}
                  className="flex-1 h-auto py-3 rounded-xl text-sm"
                >
                  → السابق
                </Button>
                {isLastStep ? (
                  <Button
                    type="submit"
                    disabled={isSubmitting}
                    className="flex-1 h-auto py-3 rounded-xl text-sm"
                  >
                    {isSubmitting ? (
                      <span className="flex items-center justify-center gap-2">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        جارٍ إنشاء الحساب...
                      </span>
                    ) : (
                      'إنشاء الحساب ✓'
                    )}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    onClick={goNext}
                    disabled={choicesLoading}
                    className="flex-1 h-auto py-3 rounded-xl text-sm"
                  >
                    التالي ←
                  </Button>
                )}
              </div>
            )}
          </form>
        </div>

        <p className="text-center text-sm text-maya/55 mt-6">
          لديك حساب بالفعل؟{' '}
          <Link to="/login" className="text-gold-light hover:text-gold font-bold transition-colors">
            تسجيل الدخول
          </Link>
        </p>
        <p className="text-center text-xs text-maya/30 mt-3">
          <Link to="/" className="hover:text-maya/60 transition-colors">
            ← العودة للصفحة الرئيسية
          </Link>
        </p>
      </div>
    </div>
  )
}
