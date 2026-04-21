import { Alert, AlertTitle } from '@/components/ui/alert'
import { PasswordField } from '@/components/auth/PasswordField'
import { FileField } from '@/components/auth/FileField'
import type { RegisterFormData, FormUpdater } from '@/types/register'

type StepFields = Pick<
  RegisterFormData,
  'password' | 'confirmPassword' | 'residencePermit' | 'nationalityCert' | 'passportCopy'
>

interface AccountStepProps {
  form: StepFields
  upd: FormUpdater
  isNonEgyptian?: boolean
}

const DOCUMENT_FIELDS: { field: keyof Pick<RegisterFormData, 'residencePermit' | 'nationalityCert' | 'passportCopy'>; label: string }[] = [
  { field: 'residencePermit', label: 'صورة الإقامة' },
  { field: 'nationalityCert', label: 'الجنسية الأصلية' },
  { field: 'passportCopy', label: 'صورة جواز السفر' },
]

export function AccountStep({ form, upd, isNonEgyptian = false }: AccountStepProps) {
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">
        إعداد الحساب
      </p>

      <PasswordField
        label="كلمة المرور"
        value={form.password}
        onChange={(v) => upd('password', v)}
      />
      <PasswordField
        label="تأكيد كلمة المرور"
        value={form.confirmPassword}
        onChange={(v) => upd('confirmPassword', v)}
      />

      {form.password && form.confirmPassword && form.password !== form.confirmPassword && (
        <Alert variant="destructive" className="text-center text-xs py-2">
          كلمتا المرور غير متطابقتان
        </Alert>
      )}

      {isNonEgyptian && (
        <Alert variant="default" className="mt-2 rounded-2xl">
          <AlertTitle className="flex items-center gap-2 text-gold-light">
            <span>📎</span> مستندات مطلوبة للطلاب غير المصريين
          </AlertTitle>
          <div className="space-y-3 mt-3">
            {DOCUMENT_FIELDS.map(({ field, label }) => (
              <FileField
                key={field}
                label={label}
                file={form[field] as File | null}
                onFileChange={(f) => upd(field, f as RegisterFormData[typeof field])}
              />
            ))}
          </div>
        </Alert>
      )}
    </div>
  )
}
