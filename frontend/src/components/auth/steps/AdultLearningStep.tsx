import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/auth/FormField'
import type { RegisterFormData, FormUpdater } from '@/types/register'
import type { RegistrationChoices } from '@/types/api'

type StepFields = Pick<
  RegisterFormData,
  | 'personalPhone'
  | 'whatsapp'
  | 'email'
  | 'contactDay'
  | 'contactTimeId'
  | 'currentEnglishLevelId'
  | 'learningGoal'
  | 'occupation'
>

interface Props {
  form: StepFields
  upd: FormUpdater
  choices?: RegistrationChoices
}

export function AdultLearningStep({ form, upd, choices }: Props) {
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">بيانات التواصل والتعلم</p>

      <FormField label="رقم الهاتف" name="personalPhone" required>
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
        <FormField label="واتساب (اختياري)" name="whatsapp">
          <Input
            type="tel"
            value={form.whatsapp}
            onChange={(e) => upd('whatsapp', e.target.value)}
            placeholder="01XXXXXXXXX"
            dir="ltr"
            className="text-right"
          />
        </FormField>
        <FormField label="البريد الإلكتروني (اختياري)" name="email">
          <Input
            type="email"
            value={form.email}
            onChange={(e) => upd('email', e.target.value)}
            placeholder="example@email.com"
            dir="ltr"
            className="text-right"
          />
        </FormField>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <FormField label="يوم التواصل المفضل" name="contactDay" required>
          <Select value={form.contactDay || undefined} onValueChange={(v) => upd('contactDay', v)}>
            <SelectTrigger><SelectValue placeholder="اختر يوم..." /></SelectTrigger>
            <SelectContent>
              {(choices?.weekdays ?? []).map((d) => (
                <SelectItem key={d.key} value={d.key}>{d.value}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>

        <FormField label="وقت التواصل المفضل" name="contactTimeId" required>
          <Select value={form.contactTimeId || undefined} onValueChange={(v) => upd('contactTimeId', v)}>
            <SelectTrigger><SelectValue placeholder="اختر وقت..." /></SelectTrigger>
            <SelectContent>
              {(choices?.contact_time_slots ?? []).map((t) => (
                <SelectItem key={t.id} value={t.id.toString()}>{t.label_ar}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      </div>

      <FormField label="مستوى اللغة الإنجليزية الحالي" name="currentEnglishLevelId" required>
        <Select value={form.currentEnglishLevelId || undefined} onValueChange={(v) => upd('currentEnglishLevelId', v)}>
          <SelectTrigger><SelectValue placeholder="اختر مستواك..." /></SelectTrigger>
          <SelectContent>
            {(choices?.english_levels ?? []).map((l) => (
              <SelectItem key={l.id} value={l.id.toString()}>{l.name_ar}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>

      <FormField label="هدفك من تعلم الإنجليزية" name="learningGoal" required>
        <textarea
          value={form.learningGoal}
          onChange={(e) => upd('learningGoal', e.target.value)}
          placeholder="مثال: أريد تحسين مستواي للحصول على وظيفة في شركة دولية..."
          rows={3}
          className="w-full rounded-xl border border-atlantic/60 bg-input px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:ring-1 focus:ring-astral"
        />
      </FormField>

      <FormField label="المهنة (اختياري)" name="occupation">
        <Input
          value={form.occupation}
          onChange={(e) => upd('occupation', e.target.value)}
          placeholder="مثال: مهندس، طبيب، طالب جامعي..."
        />
      </FormField>
    </div>
  )
}
