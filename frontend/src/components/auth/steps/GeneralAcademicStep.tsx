import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/auth/FormField'
import type { RegisterFormData, FormUpdater } from '@/types/register'
import type { RegistrationChoices } from '@/types/api'

type StepFields = Pick<
  RegisterFormData,
  'nationalityId' | 'governorateId' | 'academicGrade' | 'educationSystemId' | 'schoolName' | 'guardianOccupation'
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
}

export function GeneralAcademicStep({ form, upd, choices }: Props) {
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">البيانات الدراسية</p>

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

      <div className="grid grid-cols-2 gap-3">
        <FormField label="الصف الدراسي" required>
          <Select value={form.academicGrade || undefined} onValueChange={(v) => upd('academicGrade', v)}>
            <SelectTrigger><SelectValue placeholder="اختر..." /></SelectTrigger>
            <SelectContent>
              {GRADE_OPTIONS.map(({ value, label }) => (
                <SelectItem key={value} value={value}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>

        <FormField label="نظام التدريس" required>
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

      <FormField label="اسم المدرسة" required>
        <Input
          value={form.schoolName}
          onChange={(e) => upd('schoolName', e.target.value)}
          placeholder="اسم المدرسة المسجل بها"
        />
      </FormField>

      <FormField label="مهنة ولي الأمر" required>
        <Input
          value={form.guardianOccupation}
          onChange={(e) => upd('guardianOccupation', e.target.value)}
          placeholder="مثال: مهندس، طبيب، مدرس..."
        />
      </FormField>
    </div>
  )
}
