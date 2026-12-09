import { Link } from 'react-router-dom'
import { Trans, useTranslation } from 'react-i18next'
import { FieldErrorText } from '@/components/auth/RegisterErrors'
import { useFieldError } from '@/lib/registerErrorsContext'
import { cn } from '@/lib/utils'

const linkCls = 'font-semibold text-gold-light underline underline-offset-4 hover:text-gold'

/**
 * "I agree to the Terms and the Privacy policy": a required checkbox on the last step of every registration track
 * (both the current and the redesigned screen draw AccountStep). The links open in a new tab so the form keeps its
 * state. The backend refuses a registration without it (accept_terms) and records when it was given.
 */
export function TermsConsent({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  const { t } = useTranslation()
  const error = useFieldError('acceptTerms')
  return (
    <div data-consent data-invalid={error ? 'true' : undefined}>
      <label htmlFor="acceptTerms" className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-foreground">
        <input
          id="acceptTerms"
          name="acceptTerms"
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          required
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'acceptTerms-error' : undefined}
          className={cn('mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-gold', error && 'outline-2 outline-destructive')}
        />
        <span>
          <Trans
            i18nKey="register.consent.text"
            components={{
              terms: <Link to="/terms" target="_blank" rel="noopener noreferrer" className={linkCls} />,
              privacy: <Link to="/privacy" target="_blank" rel="noopener noreferrer" className={linkCls} />,
            }}
          />{' '}
          <span className="sr-only">{t('register.consent.newTab')}</span>
          <span aria-hidden="true" className="text-gold-light">*</span>
        </span>
      </label>
      <FieldErrorText id="acceptTerms-error" message={error} />
    </div>
  )
}
