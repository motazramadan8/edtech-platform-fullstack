import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/auth/FormField'
import { NameFieldsGrid } from '@/components/auth/steps/NameFieldsGrid'
import type { RegisterFormData, FormUpdater } from '@/types/register'
import type { RegistrationChoices } from '@/types/api'

type StepFields = Pick<
  RegisterFormData,
  'firstName' | 'secondName' | 'thirdName' | 'lastName' | 'nationalityId' | 'age' | 'whatsapp'
>

interface Props {
  form: StepFields
  upd: FormUpdater
  choices?: RegistrationChoices
}

export function IntlPersonalStep({ form, upd, choices }: Props) {
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">البيانات الشخصية</p>
      <NameFieldsGrid form={form} upd={upd} />

      <div className="grid grid-cols-2 gap-3">
        <FormField label="الجنسية" required>
          <Select value={form.nationalityId || undefined} onValueChange={(v) => upd('nationalityId', v)}>
            <SelectTrigger><SelectValue placeholder="اختر..." /></SelectTrigger>
            <SelectContent>
              {(choices?.nationalities ?? []).map((n) => (
                <SelectItem key={n.id} value={n.id.toString()}>{n.name_ar}</SelectItem>
              ))}
            </SelectContent>
          </Select>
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
