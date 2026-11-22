import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/auth/FormField'
import { NationalityField } from '@/components/auth/NationalityField'
import type { RegisterFormData, FormUpdater } from '@/types/register'
import type { RegistrationChoices } from '@/types/api'
import type { DocRequirement } from '@/lib/registerValidation'

type StepFields = Pick<
  RegisterFormData,
  'nationalityId' | 'nationalityKind' | 'governorateId' | 'academicGrade' | 'educationSystemId' | 'schoolName' | 'guardianOccupation'
>

const GRADE_OPTIONS = [
  { value: '1', label: 'الأول الثانوي' },
  { value: '2', label: 'الثاني الثانوي' },
  { value: '3', label: 'الثالث الثانوي' },
]

interface Props {
  form: StepFields
  upd: FormUpdater
  choices?: RegistrationChoices
  /** documents the selected nationality will need on the last step */
  docs?: DocRequirement[]
  isLocal?: boolean | null
}

export function GeneralAcademicStep({ form, upd, choices, docs = [], isLocal = null }: Props) {
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">البيانات الدراسية</p>

      <NationalityField form={form} upd={upd} choices={choices} />
      {isLocal !== null && docs.length > 0 && (
        <div className="rounded-xl border border-gold/25 bg-gold/5 px-4 py-3 text-xs leading-relaxed text-maya/75">
          <span className="font-bold text-gold-light">
            المستندات المطلوبة {isLocal ? 'للطلاب المصريين' : 'للطلاب غير المصريين'}:
          </span>{' '}
          {docs.map((d) => d.label).join('، ')}
          <span className="block text-maya/45 mt-1">ستقوم برفعها في الخطوة الأخيرة — جهّز صورة واضحة لكل مستند.</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3">
        <FormField label="المحافظة" name="governorateId" required>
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


      <div className="grid grid-cols-2 gap-3">
        <FormField label="الصف الدراسي" name="academicGrade" required>
          <Select value={form.academicGrade || undefined} onValueChange={(v) => upd('academicGrade', v)}>
            <SelectTrigger><SelectValue placeholder="اختر..." /></SelectTrigger>
            <SelectContent>
              {GRADE_OPTIONS.map(({ value, label }) => (
                <SelectItem key={value} value={value}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>

        <FormField label="نظام التدريس" name="educationSystemId" required>
          <Select value={form.educationSystemId || undefined} onValueChange={(v) => upd('educationSystemId', v)}>
            <SelectTrigger><SelectValue placeholder="اختر..." /></SelectTrigger>
            <SelectContent>
              {(choices?.education_systems ?? []).map((s) => (
                <SelectItem key={s.id} value={s.id.toString()}>{s.name_ar}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      </div>

      <FormField label="اسم المدرسة" name="schoolName" required>
        <Input
          value={form.schoolName}
          onChange={(e) => upd('schoolName', e.target.value)}
          placeholder="اسم المدرسة المسجل بها"
        />
      </FormField>

      <FormField label="مهنة ولي الأمر" name="guardianOccupation" required>
        <Input
          value={form.guardianOccupation}
          onChange={(e) => upd('guardianOccupation', e.target.value)}
          placeholder="مثال: مهندس، طبيب، مدرس..."
        />
      </FormField>
    </div>
  )
}
