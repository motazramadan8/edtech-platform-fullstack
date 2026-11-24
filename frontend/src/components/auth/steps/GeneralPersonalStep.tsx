import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/auth/FormField'
import { NameFieldsGrid } from '@/components/auth/steps/NameFieldsGrid'
import type { RegisterFormData, FormUpdater } from '@/types/register'
import type { RegistrationChoices } from '@/types/api'
import { useTranslation } from 'react-i18next'

type StepFields = Pick<RegisterFormData, 'firstName' | 'secondName' | 'thirdName' | 'lastName' | 'age' | 'gender'>

interface Props {
  form: StepFields
  upd: FormUpdater
  choices?: RegistrationChoices
}

export function GeneralPersonalStep({ form, upd }: Props) {
  const { t } = useTranslation()
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">{t('register.sections.fullName')}</p>
      <NameFieldsGrid form={form} upd={upd} />
      <div className="grid grid-cols-2 gap-3">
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
        <FormField label={t('register.fields.gender')} name="gender" required>
          <Select value={form.gender || undefined} onValueChange={(v) => upd('gender', v)}>
            <SelectTrigger><SelectValue placeholder={t('common.choose')} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="M">{t('register.gender.M')}</SelectItem>
              <SelectItem value="F">{t('register.gender.F')}</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      </div>
    </div>
  )
}
