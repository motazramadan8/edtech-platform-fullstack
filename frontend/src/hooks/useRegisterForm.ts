import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { type RegisterFormData, type FormUpdater, INITIAL_FORM } from '@/types/register'
import { useGetRegistrationChoicesQuery } from '@/services/settingsApi'
import {
  useRegisterSchoolStudentMutation,
  useRegisterIGStudentMutation,
  useRegisterAdultLearnerMutation,
} from '@/services/studentsApi'
import {
  type FieldErrors,
  type FormKey,
  deriveIsLocal,
  mapServerErrors,
  passwordError,
  requiredDocuments,
  summarizeErrors,
  validateStep,
} from '@/lib/registerValidation'

/** Kept for existing callers: mirrors the backend rules (min 8 chars, not purely numeric). */
export function isStrongPassword(pw: string): boolean {
  return !passwordError(pw, '')
}

const GENERAL_LABELS = ['النظام', 'الاسم', 'الدراسة', 'التواصل', 'الحساب']
const INTL_LABELS    = ['النظام', 'البيانات', 'الحساب']
const ADULT_LABELS   = ['النظام', 'الشخصية', 'التعلم', 'الحساب']

const ALL_DOCS = ['birthCertificate', 'nationalIdCard', 'passportCopy', 'residencePermit', 'originalNationalityDoc'] as const

// Fields whose validity depends on another field (re-checked when the other changes).
const DEPENDENT_FIELDS: Partial<Record<FormKey, FormKey[]>> = {
  personalPhone: ['fatherPhone', 'motherPhone', 'confirmPassword'],
  fatherPhone: ['motherPhone'],
  whatsapp: ['confirmPassword'],
}

export function useRegisterForm() {
  const navigate = useNavigate()
  const [step, setStep] = useState(1)
  const [form, setForm] = useState<RegisterFormData>(INITIAL_FORM)
  const [direction, setDirection] = useState(1)
  // Steps the user already tried to leave: their errors update live while typing.
  const [attempted, setAttempted] = useState<Set<number>>(() => new Set())
  const [serverErrors, setServerErrors] = useState<FieldErrors>({})
  const [serverMessage, setServerMessage] = useState('')

  // Fetch all registration choices once — drives all dynamic dropdowns
  const { data: choices, isLoading: choicesLoading } = useGetRegistrationChoicesQuery()

  const [registerSchool,  { isLoading: schoolLoading  }] = useRegisterSchoolStudentMutation()
  const [registerIG,      { isLoading: igLoading      }] = useRegisterIGStudentMutation()
  const [registerAdult,   { isLoading: adultLoading   }] = useRegisterAdultLearnerMutation()

  const isSubmitting = schoolLoading || igLoading || adultLoading

  const isGeneral = form.educationType === 'general'
  const isIntl    = form.educationType === 'international'
  const isAdult   = form.educationType === 'adult'
  const track = form.educationType || 'general'

  const totalSteps = isGeneral ? 5 : isIntl ? 3 : isAdult ? 4 : 1
  const isLastStep = step === totalSteps && step > 1

  // null until Egyptian / non-Egyptian is chosen
  const isLocal = deriveIsLocal(form, choices?.nationalities)
  const isNonEgyptian = isLocal === false
  const requiredDocs = requiredDocuments(track, isLocal)
  const docsNote =
    isGeneral && isLocal !== null
      ? isLocal
        ? 'المستندات المطلوبة للطلاب المصريين.'
        : 'المستندات المطلوبة للطلاب غير المصريين (بدلًا من بطاقة الرقم القومي).'
      : undefined

  const ctx = useMemo(() => ({ track, isLocal }), [track, isLocal])

  const clientErrors = useMemo(
    () => (attempted.has(step) && step > 1 ? validateStep(step, form, ctx) : {}),
    [attempted, step, form, ctx],
  )
  const fieldErrors: FieldErrors = { ...serverErrors, ...clientErrors }
  const error = serverMessage || summarizeErrors(clientErrors)

  const labels = isGeneral ? GENERAL_LABELS : isIntl ? INTL_LABELS : isAdult ? ADULT_LABELS : ['النظام']

  const cardTitle =
    step === 1
      ? 'إنشاء حساب جديد'
      : isGeneral
        ? 'التسجيل – الثانوية العامة'
        : isIntl
          ? 'التسجيل – كورسات إنترناشيونال'
          : 'التسجيل – متعلم بالغ'

  const cardSubtitle =
    step === 1 ? 'اختر نوع التسجيل المناسب لك' : `خطوة ${step} من ${totalSteps}`

  const upd: FormUpdater = (field, value) => {
    setForm((prev) => {
      const next = { ...prev, [field]: value }
      if ((field === 'nationalityId' || field === 'nationalityKind') && prev.educationType) {
        // Drop identity documents that the new nationality does not need (never upload them).
        const local = deriveIsLocal(next, choices?.nationalities)
        if (local !== null) {
          const keep = new Set(requiredDocuments(prev.educationType, local).map((d) => d.field))
          for (const doc of ALL_DOCS) if (!keep.has(doc)) next[doc] = null
        }
      }
      return next
    })
    setServerMessage('')
    setServerErrors((prev) => {
      const related = [field, ...(DEPENDENT_FIELDS[field] ?? [])]
      if (!related.some((k) => k in prev)) return prev
      const next = { ...prev }
      related.forEach((k) => delete next[k])
      return next
    })
  }

  /** Validates the current step; marks it attempted so errors show and update live. */
  function checkStep(): boolean {
    if (step === 1) return form.educationType !== ''
    setAttempted((prev) => new Set(prev).add(step))
    return Object.keys(validateStep(step, form, ctx)).length === 0
  }

  function goNext() {
    setServerMessage('')
    if (!checkStep()) return
    setDirection(1)
    setStep((s) => s + 1)
  }

  function goPrev() {
    setServerMessage('')
    setDirection(-1)
    setStep((s) => s - 1)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!isLastStep) {
      goNext() // Enter key on an intermediate step
      return
    }
    if (!checkStep()) return

    // Re-check every earlier step too (e.g. nationality changed after documents were picked).
    for (let s = 2; s < totalSteps; s++) {
      if (Object.keys(validateStep(s, form, ctx)).length) {
        setAttempted((prev) => new Set(prev).add(s))
        setDirection(-1)
        setStep(s)
        return
      }
    }

    try {
      if (isGeneral)  await registerSchool(form).unwrap()
      else if (isIntl) await registerIG(form).unwrap()
      else if (isAdult) await registerAdult(form).unwrap()

      localStorage.setItem('pendingApproval', 'true')
      navigate('/pending-approval')
    } catch (err: unknown) {
      const { status, data } = (err as { status?: number | string; data?: unknown }) ?? {}
      if (status === 429) {
        setServerMessage(
          (data as { detail?: string })?.detail ?? 'محاولات كثيرة، يرجى الانتظار قليلًا ثم المحاولة مرة أخرى',
        )
        return
      }
      if (!data || typeof status !== 'number') {
        setServerMessage('تعذّر الاتصال بالخادم، تحقق من اتصالك بالإنترنت وحاول مرة أخرى')
        return
      }
      if (status >= 500) {
        setServerMessage('حدث خطأ في الخادم، يرجى المحاولة مرة أخرى بعد قليل')
        return
      }
      const mapped = mapServerErrors(data, track)
      setServerErrors(mapped.fieldErrors)
      setServerMessage(mapped.summary)
      if (mapped.step && mapped.step !== step) {
        setDirection(-1)
        setStep(mapped.step)
      }
    }
  }

  function selectEducationType(type: 'general' | 'international' | 'adult') {
    upd('educationType', type)
    setAttempted(new Set())
    setServerErrors({})
    setDirection(1)
    setStep(2)
  }

  return {
    step,
    form,
    error,
    fieldErrors,
    direction,
    isGeneral,
    isIntl,
    isAdult,
    isLastStep,
    isNonEgyptian,
    isLocal,
    requiredDocs,
    docsNote,
    totalSteps,
    labels,
    cardTitle,
    cardSubtitle,
    choices,
    choicesLoading,
    isSubmitting,
    upd,
    goNext,
    goPrev,
    handleSubmit,
    selectEducationType,
  }
}
