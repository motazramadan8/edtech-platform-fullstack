import { Label } from '@/components/ui/label'

interface FormFieldProps {
  label: string
  required?: boolean
  children: React.ReactNode
}

export function FormField({ label, required = false, children }: FormFieldProps) {
  return (
    <div>
      <Label>
        {label} {required && <span className="text-gold-light">*</span>}
      </Label>
      {children}
    </div>
  )
}
