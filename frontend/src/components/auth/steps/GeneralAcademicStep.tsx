import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/auth/FormField'
import { GOVERNORATES, GRADES, EDUCATION_SYSTEMS } from '@/constants/register'
import type { RegisterFormData, FormUpdater } from '@/types/register'

type StepFields = Pick<
  RegisterFormData,
  'nationality' | 'governorate' | 'grade' | 'educationSystem' | 'school' | 'guardianOccupation'
>

interface GeneralAcademicStepProps {
  form: StepFields
  upd: FormUpdater
}

export function GeneralAcademicStep({ form, upd }: GeneralAcademicStepProps) {
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold text-gold-light uppercase tracking-widest mb-1">
        البيانات الدراسية
      </p>
      <div className="grid grid-cols-2 gap-3">
        <FormField label="الجنسية" required>
          <Input
            type="text"
            value={form.nationality}
            onChange={(e) => upd('nationality', e.target.value)}
            placeholder="مصري / British..."
          />
        </FormField>
        <FormField label="المحافظة" required>
          <Select value={form.governorate || undefined} onValueChange={(v) => upd('governorate', v)}>
            <SelectTrigger><SelectValue placeholder="اختر..." /></SelectTrigger>
            <SelectContent>
              {GOVERNORATES.map((g) => <SelectItem key={g} value={g}>{g}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <FormField label="الصف الدراسي" required>
          <Select value={form.grade || undefined} onValueChange={(v) => upd('grade', v)}>
            <SelectTrigger><SelectValue placeholder="اختر..." /></SelectTrigger>
            <SelectContent>
              {GRADES.map((g) => <SelectItem key={g} value={g}>{g}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="نظام التدريس" required>
          <Select value={form.educationSystem || undefined} onValueChange={(v) => upd('educationSystem', v)}>
            <SelectTrigger><SelectValue placeholder="اختر..." /></SelectTrigger>
            <SelectContent>
              {EDUCATION_SYSTEMS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
      </div>
      <FormField label="اسم المدرسة" required>
        <Input
          type="text"
          value={form.school}
          onChange={(e) => upd('school', e.target.value)}
          placeholder="اسم المدرسة المسجل بها"
        />
      </FormField>
      <FormField label="مهنة ولي الأمر" required>
        <Input
          type="text"
          value={form.guardianOccupation}
          onChange={(e) => upd('guardianOccupation', e.target.value)}
          placeholder="مثال: مهندس، طبيب، مدرس..."
        />
      </FormField>
    </div>
  )
}
