import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/auth/FormField'
import type { RegisterFormData, FormUpdater } from '@/types/register'
import type { RegistrationChoices } from '@/types/api'

type StepFields = Pick<
  RegisterFormData,
  'firstName' | 'lastName' | 'age' | 'gender' | 'nationalityId' | 'governorateId'
>

interface Props {
  form: StepFields
  upd: FormUpdater
  choices?: RegistrationChoices
}

export function AdultPersonalStep({ form, upd, choices }: Props) {
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">البيانات الشخصية</p>

      <div className="grid grid-cols-2 gap-3">
        <FormField label="الاسم الأول" required>
          <Input
            value={form.firstName}
            onChange={(e) => upd('firstName', e.target.value)}
            placeholder="الاسم الأول"
          />
        </FormField>
        <FormField label="اسم العائلة" required>
          <Input
            value={form.lastName}
            onChange={(e) => upd('lastName', e.target.value)}
            placeholder="اسم العائلة"
          />
        </FormField>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <FormField label="السن" required>
          <Input
            type="number"
            min="18"
            max="80"
            value={form.age}
            onChange={(e) => upd('age', e.target.value)}
            placeholder="٢٥"
          />
        </FormField>
        <FormField label="النوع" required>
          <Select value={form.gender || undefined} onValueChange={(v) => upd('gender', v)}>
            <SelectTrigger><SelectValue placeholder="اختر..." /></SelectTrigger>
            <SelectContent>
              <SelectItem value="M">ذكر</SelectItem>
              <SelectItem value="F">أنثى</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      </div>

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

        <FormField label="المحافظة" required>
          <Select value={form.governorateId || undefined} onValueChange={(v) => upd('governorateId', v)}>
            <SelectTrigger><SelectValue placeholder="اختر..." /></SelectTrigger>
            <SelectContent>
              {(choices?.governorates ?? []).map((g) => (
                <SelectItem key={g.id} value={g.id.toString()}>{g.name_ar}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      </div>
    </div>
  )
}
