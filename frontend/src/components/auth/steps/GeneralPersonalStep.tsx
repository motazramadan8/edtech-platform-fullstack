import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/auth/FormField'
import { NameFieldsGrid } from '@/components/auth/steps/NameFieldsGrid'
import type { RegisterFormData, FormUpdater } from '@/types/register'

type StepFields = Pick<
  RegisterFormData,
  'firstName' | 'secondName' | 'thirdName' | 'lastName' | 'age' | 'gender'
>

interface GeneralPersonalStepProps {
  form: StepFields
  upd: FormUpdater
}

export function GeneralPersonalStep({ form, upd }: GeneralPersonalStepProps) {
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">
        الاسم الرباعي
      </p>
      <NameFieldsGrid form={form} upd={upd} />
      <div className="grid grid-cols-2 gap-3">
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
        <FormField label="النوع" required>
          <Select value={form.gender || undefined} onValueChange={(v) => upd('gender', v)}>
            <SelectTrigger>
              <SelectValue placeholder="اختر..." />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ذكر">ذكر</SelectItem>
              <SelectItem value="أنثى">أنثى</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      </div>
    </div>
  )
}
