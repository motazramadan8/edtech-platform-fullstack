import { Input } from '@/components/ui/input'
import { FormField } from '@/components/auth/FormField'
import { NameFieldsGrid } from '@/components/auth/steps/NameFieldsGrid'
import type { RegisterFormData, FormUpdater } from '@/types/register'

type StepFields = Pick<
  RegisterFormData,
  'firstName' | 'secondName' | 'thirdName' | 'lastName' | 'nationality' | 'age' | 'whatsapp'
>

interface IntlPersonalStepProps {
  form: StepFields
  upd: FormUpdater
}

export function IntlPersonalStep({ form, upd }: IntlPersonalStepProps) {
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">
        البيانات الشخصية
      </p>
      <NameFieldsGrid form={form} upd={upd} />
      <div className="grid grid-cols-2 gap-3">
        <FormField label="الجنسية" required>
          <Input
            type="text"
            value={form.nationality}
            onChange={(e) => upd('nationality', e.target.value)}
            placeholder="مصري / British..."
          />
        </FormField>
        <FormField label="السن" required>
          <Input
            type="number"
            min="10"
            max="30"
            value={form.age}
            onChange={(e) => upd('age', e.target.value)}
            placeholder="١٦"
          />
        </FormField>
      </div>
      <FormField label="رقم واتساب" required>
        <Input
          type="tel"
          value={form.whatsapp}
          onChange={(e) => upd('whatsapp', e.target.value)}
          placeholder="01XXXXXXXXX"
          dir="ltr"
          className="text-right"
        />
      </FormField>
    </div>
  )
}
