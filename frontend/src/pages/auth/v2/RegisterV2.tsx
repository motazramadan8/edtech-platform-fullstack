/**
 * The redesigned register screen (ui_v2). Behaviour is the current screen's, by construction: the same
 * useRegisterForm hook (steps, validation, field errors, request, redirect to /pending-approval) and the same step
 * components for every form step. Only the frame, the step bar, the first step (the track choice, with the same
 * `registration_track_*` flags) and the buttons are redrawn.
 */
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Check, Loader2 } from 'lucide-react'
import { Button, Card } from '@/components/kit'
import { GeneralPersonalStep } from '@/components/auth/steps/GeneralPersonalStep'
import { GeneralAcademicStep } from '@/components/auth/steps/GeneralAcademicStep'
import { GeneralContactStep } from '@/components/auth/steps/GeneralContactStep'
import { AccountStep } from '@/components/auth/steps/AccountStep'
import { IntlPersonalStep } from '@/components/auth/steps/IntlPersonalStep'
import { AdultPersonalStep } from '@/components/auth/steps/AdultPersonalStep'
import { AdultLearningStep } from '@/components/auth/steps/AdultLearningStep'
import { useRegisterForm } from '@/hooks/useRegisterForm'
import { RegisterErrorsContext } from '@/lib/registerErrorsContext'
import { cn } from '@/lib/utils'
import { AuthFrameV2, AuthHeadingV2, NoticeV2 } from './AuthFrameV2'
import { EducationTypeStepV2 } from './EducationTypeStepV2'

/** Numbered steps with their labels; the current one is marked for assistive tech. */
function StepBarV2({ current, total, labels }: { current: number; total: number; labels: string[] }) {
  return (
    <ol className="mb-6 flex items-start gap-1 overflow-x-auto pb-1" data-steps>
      {Array.from({ length: total }, (_, i) => {
        const step = i + 1
        const done = step < current
        const active = step === current
        return (
          <li key={step} aria-current={active ? 'step' : undefined} className="flex min-w-14 flex-1 flex-col items-center gap-1.5">
            <span className="flex w-full items-center">
              <span className={cn('h-0.5 flex-1', i === 0 ? 'invisible' : step <= current ? 'bg-ui-primary' : 'bg-ui-line-strong')} />
              <span className={cn(
                'flex h-8 w-8 flex-none items-center justify-center rounded-full text-xs font-bold',
                done ? 'bg-ui-primary text-ui-on-primary' : active ? 'bg-ui-tint-primary text-ui-primary-ink outline-2 outline-ui-primary' : 'bg-ui-sunken text-ui-ink-muted',
              )}>
                {done ? <Check aria-hidden="true" className="h-4 w-4" /> : step}
              </span>
              <span className={cn('h-0.5 flex-1', step === total ? 'invisible' : step < current ? 'bg-ui-primary' : 'bg-ui-line-strong')} />
            </span>
            <span className={cn('px-0.5 text-center text-[11px] leading-tight', active ? 'font-semibold text-ui-ink' : 'text-ui-ink-muted')}>
              {labels[i]}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

export function RegisterV2() {
  const { t } = useTranslation()
  const {
    step, form, error, fieldErrors, isGeneral, isIntl, isAdult, isLastStep, isLocal, requiredDocs, docsNote,
    totalSteps, labels, cardTitle, cardSubtitle, choices, choicesLoading, isSubmitting,
    upd, goNext, goPrev, handleSubmit, selectEducationType,
  } = useRegisterForm()

  // The same step order and props as the current screen (pages/auth/Register.tsx).
  function renderStep() {
    if (step === 1) return <EducationTypeStepV2 value={form.educationType} onSelect={selectEducationType} />

    if (choicesLoading && step > 1)
      return (
        <div className="flex items-center justify-center py-12" aria-busy="true">
          <Loader2 aria-hidden="true" className="h-6 w-6 animate-spin text-ui-primary-ink" />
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
    <AuthFrameV2
      screen="register-v2"
      width="lg"
      footer={<>
        <p>
          {t('register.haveAccount')}{' '}
          <Link to="/login" className="font-bold text-ui-primary-ink hover:underline">{t('auth.login.submit')}</Link>
        </p>
        <Link to="/" className="text-xs hover:text-ui-primary-ink">{t('auth.backToHome')}</Link>
      </>}
    >
      <Card className="p-5 shadow-[var(--ui-shadow)] sm:p-8">
        {step > 1 && <StepBarV2 current={step} total={totalSteps} labels={labels} />}
        <AuthHeadingV2 title={cardTitle} subtitle={cardSubtitle} />

        <form onSubmit={handleSubmit} noValidate>
          <RegisterErrorsContext.Provider value={fieldErrors}>
            <div key={step}>{renderStep()}</div>
          </RegisterErrorsContext.Provider>

          {error && <NoticeV2 tone="bad" role="alert" className="mt-4">{error}</NoticeV2>}

          {step > 1 && (
            <div className="mt-6 flex gap-3">
              <Button variant="outline" onClick={goPrev} disabled={isSubmitting} className="flex-1">
                {t('register.prev')}
              </Button>
              {isLastStep ? (
                <Button type="submit" disabled={isSubmitting} className="flex-1">
                  {isSubmitting ? (
                    <><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />{t('register.submitting')}</>
                  ) : t('register.submit')}
                </Button>
              ) : (
                <Button onClick={goNext} disabled={choicesLoading} className="flex-1">{t('register.next')}</Button>
              )}
            </div>
          )}
        </form>
      </Card>
    </AuthFrameV2>
  )
}
