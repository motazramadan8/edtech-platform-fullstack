import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/auth/FormField'
import { localName } from '@/lib/format'
import { NationalityField } from '@/components/auth/NationalityField'
import type { RegisterFormData, FormUpdater } from '@/types/register'
import type { RegistrationChoices } from '@/types/api'
import type { DocRequirement } from '@/lib/registerValidation'
import { useTranslation } from 'react-i18next'

type StepFields = Pick<
  RegisterFormData,
  'nationalityId' | 'nationalityKind' | 'governorateId' | 'academicGrade' | 'educationSystemId' | 'schoolName' | 'guardianOccupation'
>

const GRADE_VALUES = ['1', '2', '3']

interface Props {
  form: StepFields
  upd: FormUpdater
  choices?: RegistrationChoices
  /** documents the selected nationality will need on the last step */
  docs?: DocRequirement[]
  isLocal?: boolean | null
}

export function GeneralAcademicStep({ form, upd, choices, docs = [], isLocal = null }: Props) {
  const { t } = useTranslation()
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">{t('register.sections.academic')}</p>

      <NationalityField form={form} upd={upd} choices={choices} />
      {isLocal !== null && docs.length > 0 && (
        <div className="rounded-xl border border-gold/25 bg-gold/5 px-4 py-3 text-xs leading-relaxed text-maya/75">
          <span className="font-bold text-gold-light">
            {isLocal ? t('register.docsFor.local') : t('register.docsFor.foreign')}
          </span>{' '}
          {docs.map((d) => d.label).join(t('common.listSeparator'))}
          <span className="block text-maya/45 mt-1">{t('register.docsLater')}</span>
        </div>
      )}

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


      <div className="grid grid-cols-2 gap-3">
        <FormField label={t('register.fields.academicGrade')} name="academicGrade" required>
          <Select value={form.academicGrade || undefined} onValueChange={(v) => upd('academicGrade', v)}>
            <SelectTrigger><SelectValue placeholder={t('common.choose')} /></SelectTrigger>
            <SelectContent>
              {GRADE_VALUES.map((value) => ({ value, label: t(`register.grades.${value}`) })).map(({ value, label }) => (
                <SelectItem key={value} value={value}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>

        <FormField label={t('register.fields.educationSystemId')} name="educationSystemId" required>
          <Select value={form.educationSystemId || undefined} onValueChange={(v) => upd('educationSystemId', v)}>
            <SelectTrigger><SelectValue placeholder={t('common.choose')} /></SelectTrigger>
            <SelectContent>
              {(choices?.education_systems ?? []).map((s) => (
                <SelectItem key={s.id} value={s.id.toString()}>{localName(s)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      </div>

      <FormField label={t('register.fields.schoolName')} name="schoolName" required>
        <Input
          value={form.schoolName}
          onChange={(e) => upd('schoolName', e.target.value)}
          placeholder={t('register.placeholders.school')}
        />
      </FormField>

      <FormField label={t('register.fields.guardianOccupation')} name="guardianOccupation" required>
        <Input
          value={form.guardianOccupation}
          onChange={(e) => upd('guardianOccupation', e.target.value)}
          placeholder={t('register.placeholders.guardianJob')}
        />
      </FormField>
    </div>
  )
}
