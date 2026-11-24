import { Input } from '@/components/ui/input'
import { FormField } from '@/components/auth/FormField'
import type { RegisterFormData, FormUpdater } from '@/types/register'
import { useTranslation } from 'react-i18next'

type NameFields = Pick<RegisterFormData, 'firstName' | 'secondName' | 'thirdName' | 'lastName'>

interface NameFieldsGridProps {
  form: NameFields
  upd: FormUpdater
}

const NAME_FIELDS: (keyof NameFields)[] = ['firstName', 'secondName', 'thirdName', 'lastName']

export function NameFieldsGrid({ form, upd }: NameFieldsGridProps) {
  const { t } = useTranslation()
  return (
    <div className="grid grid-cols-2 gap-3">
      {NAME_FIELDS.map((field) => ({ field, label: t(`register.fields.${field}`) })).map(({ field, label }) => (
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
