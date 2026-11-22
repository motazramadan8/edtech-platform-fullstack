import { Input } from '@/components/ui/input'
import { FormField } from '@/components/auth/FormField'
import type { RegisterFormData, FormUpdater } from '@/types/register'

type NameFields = Pick<RegisterFormData, 'firstName' | 'secondName' | 'thirdName' | 'lastName'>

interface NameFieldsGridProps {
  form: NameFields
  upd: FormUpdater
}

const NAME_FIELDS: { field: keyof NameFields; label: string }[] = [
  { field: 'firstName', label: 'الاسم الأول' },
  { field: 'secondName', label: 'الاسم الثاني' },
  { field: 'thirdName', label: 'الاسم الثالث' },
  { field: 'lastName', label: 'الاسم الأخير' },
]

export function NameFieldsGrid({ form, upd }: NameFieldsGridProps) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {NAME_FIELDS.map(({ field, label }) => (
        <FormField key={field} label={label} name={field} required>
          <Input
            type="text"
            value={form[field]}
            onChange={(e) => upd(field, e.target.value)}
            placeholder={label}
          />
        </FormField>
      ))}
    </div>
  )
}
