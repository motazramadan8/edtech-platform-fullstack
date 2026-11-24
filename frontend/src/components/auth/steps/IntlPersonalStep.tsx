import { Input } from '@/components/ui/input'
import { FormField } from '@/components/auth/FormField'
import { NationalityField } from '@/components/auth/NationalityField'
import { NameFieldsGrid } from '@/components/auth/steps/NameFieldsGrid'
import type { RegisterFormData, FormUpdater } from '@/types/register'
import type { RegistrationChoices } from '@/types/api'
import { useTranslation } from 'react-i18next'

type StepFields = Pick<
  RegisterFormData,
  'firstName' | 'secondName' | 'thirdName' | 'lastName' | 'nationalityId' | 'nationalityKind' | 'age' | 'whatsapp'
>

interface Props {
  form: StepFields
  upd: FormUpdater
  choices?: RegistrationChoices
}

export function IntlPersonalStep({ form, upd, choices }: Props) {
  const { t } = useTranslation()
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">{t('register.sections.personal')}</p>
      <NameFieldsGrid form={form} upd={upd} />

      <NationalityField form={form} upd={upd} choices={choices} />

      <div className="grid grid-cols-1 gap-3">
        <FormField label={t('register.fields.age')} name="age" required>
          <Input
            type="number"
            min="10"
            max="30"
            value={form.age}
            onChange={(e) => upd('age', e.target.value)}
            placeholder={t('register.placeholders.age16')}
          />
        </FormField>
      </div>

      <FormField label={t('register.fields.whatsapp')} name="whatsapp" required>
        <Input
          type="tel"
          value={form.whatsapp}
          onChange={(e) => upd('whatsapp', e.target.value)}
          placeholder="01XXXXXXXXX"
          dir="ltr"
          className="text-page-start"
        />
      </FormField>
    </div>
  )
}
