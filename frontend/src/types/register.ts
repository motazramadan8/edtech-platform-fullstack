export type EducationType = 'general' | 'international' | ''

export interface RegisterFormData {
  educationType: EducationType
  firstName: string
  secondName: string
  thirdName: string
  lastName: string
  age: string
  gender: string
  nationality: string
  governorate: string
  grade: string
  educationSystem: string
  school: string
  guardianOccupation: string
  personalPhone: string
  fatherPhone: string
  motherPhone: string
  email: string
  contactDay: string
  contactTime: string
  whatsapp: string
  residencePermit: File | null
  nationalityCert: File | null
  passportCopy: File | null
  password: string
  confirmPassword: string
}

export type FormUpdater = <K extends keyof RegisterFormData>(
  field: K,
  value: RegisterFormData[K]
) => void

export const INITIAL_FORM: RegisterFormData = {
  educationType: '',
  firstName: '',
  secondName: '',
  thirdName: '',
  lastName: '',
  age: '',
  gender: '',
  nationality: '',
  governorate: '',
  grade: '',
  educationSystem: '',
  school: '',
  guardianOccupation: '',
  personalPhone: '',
  fatherPhone: '',
  motherPhone: '',
  email: '',
  contactDay: '',
  contactTime: '',
  whatsapp: '',
  residencePermit: null,
  nationalityCert: null,
  passportCopy: null,
  password: '',
  confirmPassword: '',
}
