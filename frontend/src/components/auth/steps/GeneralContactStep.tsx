import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/auth/FormField'
import { localName } from '@/lib/format'
import type { RegisterFormData, FormUpdater } from '@/types/register'
import type { RegistrationChoices } from '@/types/api'
import { useTranslation } from 'react-i18next'

type StepFields = Pick<
  RegisterFormData,
  'personalPhone' | 'fatherPhone' | 'motherPhone' | 'email' | 'contactDay' | 'contactTimeId'
>

interface Props {
  form: StepFields
  upd: FormUpdater
  choices?: RegistrationChoices
}

export function GeneralContactStep({ form, upd, choices }: Props) {
  const { t } = useTranslation()
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">{t('register.sections.contact')}</p>

      <FormField label={t('register.fields.personalPhone')} name="personalPhone" required hint={t('register.loginPhoneHint')}>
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
        <FormField label={t('register.fields.fatherPhone')} name="fatherPhone" required>
          <Input
            type="tel"
            value={form.fatherPhone}
            onChange={(e) => upd('fatherPhone', e.target.value)}
            placeholder="01XXXXXXXXX"
            dir="ltr"
            className="text-page-start"
          />
        </FormField>
        <FormField label={t('register.fields.motherPhone')} name="motherPhone" required>
          <Input
            type="tel"
            value={form.motherPhone}
            onChange={(e) => upd('motherPhone', e.target.value)}
            placeholder="01XXXXXXXXX"
            dir="ltr"
            className="text-page-start"
          />
        </FormField>
      </div>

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
    </div>
  )
}
