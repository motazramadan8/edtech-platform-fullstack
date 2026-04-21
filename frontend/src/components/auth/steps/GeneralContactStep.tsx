import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/auth/FormField'
import { DAYS, TIME_SLOTS } from '@/constants/register'
import type { RegisterFormData, FormUpdater } from '@/types/register'

type StepFields = Pick<
  RegisterFormData,
  'personalPhone' | 'fatherPhone' | 'motherPhone' | 'email' | 'contactDay' | 'contactTime'
>

interface GeneralContactStepProps {
  form: StepFields
  upd: FormUpdater
}

export function GeneralContactStep({ form, upd }: GeneralContactStepProps) {
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">
        بيانات التواصل
      </p>
      <FormField label="رقم الهاتف الشخصي" required>
        <Input
          type="tel"
          value={form.personalPhone}
          onChange={(e) => upd('personalPhone', e.target.value)}
          placeholder="01XXXXXXXXX"
          dir="ltr"
          className="text-right"
        />
      </FormField>
      <div className="grid grid-cols-2 gap-3">
        <FormField label="رقم هاتف الأب" required>
          <Input
            type="tel"
            value={form.fatherPhone}
            onChange={(e) => upd('fatherPhone', e.target.value)}
            placeholder="01XXXXXXXXX"
            dir="ltr"
            className="text-right"
          />
        </FormField>
        <FormField label="رقم هاتف الأم" required>
          <Input
            type="tel"
            value={form.motherPhone}
            onChange={(e) => upd('motherPhone', e.target.value)}
            placeholder="01XXXXXXXXX"
            dir="ltr"
            className="text-right"
          />
        </FormField>
      </div>
      <FormField label="البريد الإلكتروني (اختياري)">
        <Input
          type="email"
          value={form.email}
          onChange={(e) => upd('email', e.target.value)}
          placeholder="example@email.com"
          dir="ltr"
          className="text-right"
        />
      </FormField>
      <div className="grid grid-cols-2 gap-3">
        <FormField label="يوم التواصل المفضل" required>
          <Select value={form.contactDay || undefined} onValueChange={(v) => upd('contactDay', v)}>
            <SelectTrigger><SelectValue placeholder="اختر يوم..." /></SelectTrigger>
            <SelectContent>
              {DAYS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="وقت التواصل المفضل" required>
          <Select value={form.contactTime || undefined} onValueChange={(v) => upd('contactTime', v)}>
            <SelectTrigger><SelectValue placeholder="اختر وقت..." /></SelectTrigger>
            <SelectContent>
              {TIME_SLOTS.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
      </div>
    </div>
  )
}
