import { Alert, AlertTitle } from '@/components/ui/alert'
import { PasswordField } from '@/components/auth/PasswordField'
import { FileField } from '@/components/auth/FileField'
import type { RegisterFormData, FormUpdater } from '@/types/register'

type StepFields = Pick<
  RegisterFormData,
  | 'confirmPassword'
  | 'birthCertificate'
  | 'nationalIdCard'
  | 'residencePermit'
  | 'originalNationalityDoc'
  | 'passportCopy'
>

interface Props {
  form: StepFields
  upd: FormUpdater
  isNonEgyptian?: boolean
  showDocs?: boolean   // false for adult learners
}

const EXTRA_DOC_FIELDS: {
  field: keyof Pick<RegisterFormData, 'residencePermit' | 'originalNationalityDoc' | 'passportCopy'>
  label: string
}[] = [
  { field: 'residencePermit',      label: 'صورة الإقامة' },
  { field: 'originalNationalityDoc', label: 'الجنسية الأصلية' },
  { field: 'passportCopy',         label: 'صورة جواز السفر' },
]

export function AccountStep({ form, upd, isNonEgyptian = false, showDocs = true }: Props) {
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">إعداد الحساب</p>

      <PasswordField
        label="كلمة المرور"
        value={form.confirmPassword}
        onChange={(v) => upd('confirmPassword', v)}
      />

      <Alert variant="default" className="rounded-2xl text-sm text-maya/70 py-3">
        اكتب كلمة المرور التي تريدها لتسجيل الدخول. إذا تركتها فارغة، سيكون رقم هاتفك هو كلمة المرور.
      </Alert>

      {showDocs && (
        <Alert variant="default" className="mt-2 rounded-2xl">
          <AlertTitle className="flex items-center gap-2 text-gold-light mb-3">
            <span>📎</span> المستندات المطلوبة
          </AlertTitle>
          <div className="space-y-3">
            <FileField
              label="شهادة الميلاد"
              file={form.birthCertificate}
              onFileChange={(f) => upd('birthCertificate', f)}
            />
            <FileField
              label="بطاقة الرقم القومي / وثيقة هوية"
              file={form.nationalIdCard}
              onFileChange={(f) => upd('nationalIdCard', f)}
            />

            {isNonEgyptian && (
              <>
                <p className="text-xs text-gold-light font-bold pt-1">مستندات إضافية (غير المصريين)</p>
                {EXTRA_DOC_FIELDS.map(({ field, label }) => (
                  <FileField
                    key={field}
                    label={label}
                    file={form[field] as File | null}
                    onFileChange={(f) => upd(field, f as RegisterFormData[typeof field])}
                  />
                ))}
              </>
            )}
          </div>
        </Alert>
      )}
    </div>
  )
}
