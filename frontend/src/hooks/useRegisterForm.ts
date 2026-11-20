/** Mirrors the backend rules (Django validators: min 8 chars, not purely numeric, not the phone). */
export function isStrongPassword(pw: string): boolean {
  return pw.length >= 8 && !/^[0-9\u0660-\u0669]+$/.test(pw)
}

import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { type RegisterFormData, type FormUpdater, INITIAL_FORM } from '@/types/register'
import { useGetRegistrationChoicesQuery } from '@/services/settingsApi'
import {
  useRegisterSchoolStudentMutation,
  useRegisterIGStudentMutation,
  useRegisterAdultLearnerMutation,
} from '@/services/studentsApi'
import type { ApiValidationError } from '@/types/api'

const GENERAL_LABELS = ['النظام', 'الاسم', 'الدراسة', 'التواصل', 'الحساب']
const INTL_LABELS    = ['النظام', 'البيانات', 'الحساب']
const ADULT_LABELS   = ['النظام', 'الشخصية', 'التعلم', 'الحساب']

export function useRegisterForm() {
  const navigate = useNavigate()
  const [step, setStep] = useState(1)
  const [form, setForm] = useState<RegisterFormData>(INITIAL_FORM)
  const [error, setError] = useState('')
  const [direction, setDirection] = useState(1)

  // Fetch all registration choices once — drives all dynamic dropdowns
  const { data: choices, isLoading: choicesLoading } = useGetRegistrationChoicesQuery()

  const [registerSchool,  { isLoading: schoolLoading  }] = useRegisterSchoolStudentMutation()
  const [registerIG,      { isLoading: igLoading      }] = useRegisterIGStudentMutation()
  const [registerAdult,   { isLoading: adultLoading   }] = useRegisterAdultLearnerMutation()

  const isSubmitting = schoolLoading || igLoading || adultLoading

  const isGeneral = form.educationType === 'general'
  const isIntl    = form.educationType === 'international'
  const isAdult   = form.educationType === 'adult'

  const totalSteps = isGeneral ? 5 : isIntl ? 3 : isAdult ? 4 : 1
  const isLastStep = step === totalSteps && step > 1

  // Determine whether the selected nationality is non-Egyptian
  const selectedNationality = choices?.nationalities.find(
    (n) => n.id.toString() === form.nationalityId,
  )
  const isNonEgyptian = !!selectedNationality && selectedNationality.name_en !== 'Egyptian'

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
    setForm((prev) => ({ ...prev, [field]: value }))
    setError('')
  }

  function validate(): boolean {
    if (step === 1) return form.educationType !== ''

    if (isGeneral) {
      if (step === 2)
        return !!(form.firstName && form.secondName && form.thirdName && form.lastName && form.age && form.gender)
      if (step === 3)
        return !!(form.nationalityId && form.governorateId && form.academicGrade && form.educationSystemId && form.schoolName && form.guardianOccupation)
      if (step === 4)
        return !!(form.personalPhone && form.fatherPhone && form.motherPhone && form.contactDay && form.contactTimeId)
      if (step === 5) {
        if (!form.birthCertificate || !form.nationalIdCard) return false
        if (isNonEgyptian && (!form.residencePermit || !form.originalNationalityDoc || !form.passportCopy)) return false
        return isStrongPassword(form.confirmPassword)
      }
    }

    if (isIntl) {
      if (step === 2)
        return !!(form.firstName && form.secondName && form.thirdName && form.lastName && form.nationalityId && form.age && form.whatsapp)
      if (step === 3)
        return !!(form.birthCertificate && form.nationalIdCard && isStrongPassword(form.confirmPassword))
    }

    if (isAdult) {
      if (step === 2)
        return !!(form.firstName && form.lastName && form.age && form.gender && form.nationalityId && form.governorateId)
      if (step === 3)
        return !!(form.personalPhone && form.contactDay && form.contactTimeId && form.currentEnglishLevelId && form.learningGoal)
      if (step === 4)
        return isStrongPassword(form.confirmPassword)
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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!validate()) {
      setError('يرجى ملء جميع الحقول المطلوبة')
      return
    }

    try {
      if (isGeneral)  await registerSchool(form).unwrap()
      else if (isIntl) await registerIG(form).unwrap()
      else if (isAdult) await registerAdult(form).unwrap()

      localStorage.setItem('pendingApproval', 'true')
      navigate('/pending-approval')
    } catch (err: unknown) {
      const data = (err as { data?: ApiValidationError })?.data
      if (data) {
        const firstField = Object.values(data)[0]
        setError(Array.isArray(firstField) ? firstField[0] : 'حدث خطأ، يرجى المحاولة مرة أخرى')
      } else {
        setError('حدث خطأ في الاتصال، يرجى المحاولة مرة أخرى')
      }
    }
  }

  function selectEducationType(type: 'general' | 'international' | 'adult') {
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
    isAdult,
    isLastStep,
    isNonEgyptian,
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
