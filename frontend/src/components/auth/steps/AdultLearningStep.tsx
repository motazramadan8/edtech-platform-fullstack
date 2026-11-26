import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/auth/FormField'
import { localName } from '@/lib/format'
import type { RegisterFormData, FormUpdater } from '@/types/register'
import type { RegistrationChoices } from '@/types/api'
import { useTranslation } from 'react-i18next'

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
  const { t } = useTranslation()
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">{t('register.sections.contactLearning')}</p>

      <FormField label={t('auth.phone')} name="personalPhone" required>
        <Input
          type="tel"
          value={form.personalPhone}
          onChange={(e) => upd('personalPhone', e.target.value)}
          placeholder="01XXXXXXXXX"
          dir="ltr"
          className="text-page-start"
        />
      </FormField>

      <div className="grid grid-cols-2 gap-3">
        <FormField label={t('register.fields.whatsappOptional')} name="whatsapp">
          <Input
            type="tel"
            value={form.whatsapp}
            onChange={(e) => upd('whatsapp', e.target.value)}
            placeholder="01XXXXXXXXX"
            dir="ltr"
            className="text-page-start"
          />
        </FormField>
        <FormField label={t('register.fields.emailOptional')} name="email">
          <Input
            type="email"
            value={form.email}
            onChange={(e) => upd('email', e.target.value)}
            placeholder="example@email.com"
            dir="ltr"
            className="text-page-start"
          />
        </FormField>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <FormField label={t('register.fields.contactDay')} name="contactDay" required>
          <Select value={form.contactDay || undefined} onValueChange={(v) => upd('contactDay', v)}>
            <SelectTrigger><SelectValue placeholder={t('register.placeholders.day')} /></SelectTrigger>
            <SelectContent>
              {(choices?.weekdays ?? []).map((d) => (
                <SelectItem key={d.key} value={d.key}>{d.value}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>

        <FormField label={t('register.fields.contactTimeId')} name="contactTimeId" required>
          <Select value={form.contactTimeId || undefined} onValueChange={(v) => upd('contactTimeId', v)}>
            <SelectTrigger><SelectValue placeholder={t('register.placeholders.time')} /></SelectTrigger>
            <SelectContent>
              {(choices?.contact_time_slots ?? []).map((slot) => (
                <SelectItem key={slot.id} value={slot.id.toString()}>{localName(slot)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      </div>

      <FormField label={t('register.fields.currentLevel')} name="currentEnglishLevelId" required>
        <Select value={form.currentEnglishLevelId || undefined} onValueChange={(v) => upd('currentEnglishLevelId', v)}>
          <SelectTrigger><SelectValue placeholder={t('register.placeholders.level')} /></SelectTrigger>
          <SelectContent>
            {(choices?.english_levels ?? []).map((l) => (
              <SelectItem key={l.id} value={l.id.toString()}>{localName(l)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>

      <FormField label={t('register.fields.goal')} name="learningGoal" required>
        <textarea
          value={form.learningGoal}
          onChange={(e) => upd('learningGoal', e.target.value)}
          placeholder={t('register.placeholders.goal')}
          rows={3}
          className="w-full rounded-xl border border-input-border bg-input px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:ring-1 focus:ring-astral"
        />
      </FormField>

      <FormField label={t('register.fields.occupationOptional')} name="occupation">
        <Input
          value={form.occupation}
          onChange={(e) => upd('occupation', e.target.value)}
          placeholder={t('register.placeholders.occupation')}
        />
      </FormField>
    </div>
  )
}
