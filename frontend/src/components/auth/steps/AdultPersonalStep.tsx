import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/auth/FormField'
import { localName } from '@/lib/format'
import { NationalityField } from '@/components/auth/NationalityField'
import type { RegisterFormData, FormUpdater } from '@/types/register'
import type { RegistrationChoices } from '@/types/api'
import { useTranslation } from 'react-i18next'

type StepFields = Pick<
  RegisterFormData,
  'firstName' | 'lastName' | 'age' | 'gender' | 'nationalityId' | 'nationalityKind' | 'governorateId'
>

interface Props {
  form: StepFields
  upd: FormUpdater
  choices?: RegistrationChoices
}

export function AdultPersonalStep({ form, upd, choices }: Props) {
  const { t } = useTranslation()
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">{t('register.sections.personal')}</p>

      <div className="grid grid-cols-2 gap-3">
        <FormField label={t('register.fields.firstName')} name="firstName" required>
          <Input
            value={form.firstName}
            onChange={(e) => upd('firstName', e.target.value)}
            placeholder={t('register.fields.firstName')}
          />
        </FormField>
        <FormField label={t('register.fields.familyName')} name="lastName" required>
          <Input
            value={form.lastName}
            onChange={(e) => upd('lastName', e.target.value)}
            placeholder={t('register.fields.familyName')}
          />
        </FormField>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <FormField label={t('register.fields.age')} name="age" required>
          <Input
            type="number"
            min="18"
            max="80"
            value={form.age}
            onChange={(e) => upd('age', e.target.value)}
            placeholder={t('register.placeholders.age25')}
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

      <NationalityField form={form} upd={upd} choices={choices} />

      <div className="grid grid-cols-1 gap-3">
        <FormField label={t('register.fields.governorateId')} name="governorateId" required>
          <Select value={form.governorateId || undefined} onValueChange={(v) => upd('governorateId', v)}>
            <SelectTrigger><SelectValue placeholder={t('common.choose')} /></SelectTrigger>
            <SelectContent>
              {(choices?.governorates ?? []).map((g) => (
                <SelectItem key={g.id} value={g.id.toString()}>{localName(g)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      </div>
    </div>
  )
}
