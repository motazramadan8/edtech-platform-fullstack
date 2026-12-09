import { Alert, AlertTitle } from '@/components/ui/alert'
import { PasswordField } from '@/components/auth/PasswordField'
import { FileField } from '@/components/auth/FileField'
import { TermsConsent } from '@/components/auth/TermsConsent'
import type { DocRequirement } from '@/lib/registerValidation'
import type { RegisterFormData, FormUpdater } from '@/types/register'
import { useTranslation } from 'react-i18next'

type StepFields = Pick<
  RegisterFormData,
  | 'confirmPassword'
  | 'birthCertificate'
  | 'nationalIdCard'
  | 'residencePermit'
  | 'originalNationalityDoc'
  | 'passportCopy'
  | 'acceptTerms'
>

interface Props {
  form: StepFields
  upd: FormUpdater
  /** documents required for this track / nationality (empty for adult learners) */
  docs: DocRequirement[]
  /** e.g. "للطلاب المصريين" — explains why these documents are requested */
  docsNote?: string
}

export function AccountStep({ form, upd, docs, docsNote }: Props) {
  const { t } = useTranslation()
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">{t('register.sections.account')}</p>

      <PasswordField
        label={t('auth.password')}
        name="confirmPassword"
        value={form.confirmPassword}
        onChange={(v) => upd('confirmPassword', v)}
      />

      <Alert variant="default" className="rounded-2xl text-sm text-maya/70 py-3">
        {t('register.passwordRules')}
      </Alert>

      {docs.length > 0 && (
        <Alert variant="default" className="mt-2 rounded-2xl">
          <AlertTitle className="flex items-center gap-2 text-gold-light mb-1">
            <span>📎</span> {t('register.requiredDocs')}
          </AlertTitle>
          {docsNote && <p className="text-xs text-maya/55 mb-3">{docsNote}</p>}
          <div className="space-y-3">
            {docs.map(({ field, label }) => (
              <FileField
                key={field}
                name={field}
                label={label}
                file={form[field]}
                onFileChange={(f) => upd(field, f)}
              />
            ))}
          </div>
        </Alert>
      )}

      <TermsConsent checked={form.acceptTerms} onChange={(v) => upd('acceptTerms', v)} />
    </div>
  )
}
