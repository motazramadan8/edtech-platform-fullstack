import { useState } from 'react'
import { type RegisterFormData, type FormUpdater, INITIAL_FORM } from '@/types/register'

const GENERAL_LABELS = ['النظام', 'الاسم', 'الدراسة', 'التواصل', 'الحساب']
const INTL_LABELS = ['النظام', 'البيانات', 'الحساب']

export function useRegisterForm() {
  const [step, setStep] = useState(1)
  const [form, setForm] = useState<RegisterFormData>(INITIAL_FORM)
  const [error, setError] = useState('')
  const [direction, setDirection] = useState(1)

  const isGeneral = form.educationType === 'general'
  const isIntl = form.educationType === 'international'
  const totalSteps = isGeneral ? 5 : isIntl ? 3 : 1
  const isLastStep = isGeneral ? step === 5 : isIntl ? step === 3 : false
  const isNonEgyptian =
    form.nationality.trim() !== '' &&
    form.nationality.trim() !== 'مصري' &&
    form.nationality.trim() !== 'مصرية'

  const labels = isGeneral ? GENERAL_LABELS : isIntl ? INTL_LABELS : ['النظام']

  const cardTitle =
    step === 1
      ? 'إنشاء حساب جديد'
      : isGeneral
        ? 'التسجيل – الثانوية العامة'
        : 'التسجيل – كورسات إنترناشيونال'

  const cardSubtitle =
    step === 1 ? 'اختر نوع التسجيل المناسب لك' : `خطوة ${step} من ${totalSteps}`

  const upd: FormUpdater = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }))
    setError('')
  }

  function validate(): boolean {
    if (step === 1) return form.educationType !== ''
    if (isGeneral) {
      if (step === 2)
        return !!(form.firstName && form.secondName && form.thirdName && form.lastName && form.age && form.gender)
      if (step === 3)
        return !!(form.nationality && form.governorate && form.grade && form.educationSystem && form.school && form.guardianOccupation)
      if (step === 4)
        return !!(form.personalPhone && form.fatherPhone && form.motherPhone && form.contactDay && form.contactTime)
      if (step === 5)
        return !!(form.password && form.confirmPassword && form.password === form.confirmPassword)
    }
    if (isIntl) {
      if (step === 2)
        return !!(form.firstName && form.secondName && form.thirdName && form.lastName && form.nationality && form.age && form.whatsapp)
      if (step === 3)
        return !!(form.password && form.confirmPassword && form.password === form.confirmPassword)
    }
    return true
  }

  function goNext() {
    if (!validate()) {
      setError('يرجى ملء جميع الحقول المطلوبة')
      return
    }
    setError('')
    setDirection(1)
    setStep((s) => s + 1)
  }

  function goPrev() {
    setError('')
    setDirection(-1)
    setStep((s) => s - 1)
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!validate()) {
      setError('يرجى ملء جميع الحقول المطلوبة')
      return
    }
    // TODO: connect to backend
    console.log('Register:', form)
  }

  function selectEducationType(type: 'general' | 'international') {
    upd('educationType', type)
    setDirection(1)
    setStep(2)
  }

  return {
    step,
    form,
    error,
    direction,
    isGeneral,
    isIntl,
    isLastStep,
    isNonEgyptian,
    totalSteps,
    labels,
    cardTitle,
    cardSubtitle,
    upd,
    goNext,
    goPrev,
    handleSubmit,
    selectEducationType,
  }
}
