import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import type { FormKey } from '@/lib/registerValidation'
import { FieldErrorText } from '@/components/auth/RegisterErrors'
import { useFieldError } from '@/lib/registerErrorsContext'

interface FormFieldProps {
  label: string
  required?: boolean
  /** form field this wraps — its validation error (if any) is shown below */
  name?: FormKey
  hint?: string
  children: React.ReactNode
}

export function FormField({ label, required = false, name, hint, children }: FormFieldProps) {
  const error = useFieldError(name)
  return (
    <div
      data-invalid={error ? 'true' : undefined}
      className={cn(
        error &&
          '[&_input]:!border-destructive [&_textarea]:!border-destructive [&_[role=combobox]]:!border-destructive',
      )}
    >
      <Label>
        {label} {required && <span className="text-gold-light">*</span>}
      </Label>
      {children}
      {hint && !error && <p className="mt-1.5 text-xs text-maya/45">{hint}</p>}
      <FieldErrorText message={error} />
    </div>
  )
}
