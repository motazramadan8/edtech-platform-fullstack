import { baseApi } from './baseApi'
import type { StudentRegistrationResponse } from '@/types/api'
import type { RegisterFormData } from '@/types/register'

// Builds multipart FormData for school/IG registration (file uploads required)
function buildSchoolFormData(form: RegisterFormData): FormData {
  const fd = new FormData()
  fd.append('first_name', form.firstName)
  fd.append('second_name', form.secondName)
  fd.append('third_name', form.thirdName)
  fd.append('last_name', form.lastName)
  fd.append('age', form.age)
  fd.append('gender', form.gender)
  fd.append('nationality', form.nationalityId)
  fd.append('governorate', form.governorateId)
  fd.append('academic_grade', form.academicGrade)
  fd.append('education_system', form.educationSystemId)
  fd.append('school_name', form.schoolName)
  fd.append('personal_phone', form.personalPhone)
  fd.append('father_phone', form.fatherPhone)
  fd.append('mother_phone', form.motherPhone)
  if (form.email) fd.append('email', form.email)
  fd.append('guardian_occupation', form.guardianOccupation)
  fd.append('preferred_contact_day', form.contactDay)
  fd.append('preferred_contact_time', form.contactTimeId)
  fd.append('confirm_password', form.confirmPassword)
  fd.append('password', form.confirmPassword)
  fd.append('accept_terms', String(form.acceptTerms))
  if (form.birthCertificate) fd.append('birth_certificate', form.birthCertificate)
  if (form.nationalIdCard) fd.append('national_id_card', form.nationalIdCard)
  if (form.residencePermit) fd.append('residence_permit', form.residencePermit)
  if (form.originalNationalityDoc) fd.append('original_nationality_doc', form.originalNationalityDoc)
  if (form.passportCopy) fd.append('passport_copy', form.passportCopy)
  return fd
}

function buildIGFormData(form: RegisterFormData): FormData {
  const fd = new FormData()
  fd.append('first_name', form.firstName)
  fd.append('second_name', form.secondName)
  fd.append('third_name', form.thirdName)
  fd.append('last_name', form.lastName)
  fd.append('age', form.age)
  fd.append('nationality', form.nationalityId)
  fd.append('whatsapp_number', form.whatsapp)
  fd.append('confirm_password', form.confirmPassword)
  fd.append('password', form.confirmPassword)
  fd.append('accept_terms', String(form.acceptTerms))
  if (form.birthCertificate) fd.append('birth_certificate', form.birthCertificate)
  if (form.nationalIdCard) fd.append('national_id_card', form.nationalIdCard)
  return fd
}

export const studentsApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    registerSchoolStudent: builder.mutation<StudentRegistrationResponse, RegisterFormData>({
      query: (form) => ({
        url: '/api/students/general/register/',
        method: 'POST',
        body: buildSchoolFormData(form),
        // Let browser set Content-Type with multipart boundary
        formData: true,
      }),
    }),

    registerIGStudent: builder.mutation<StudentRegistrationResponse, RegisterFormData>({
      query: (form) => ({
        url: '/api/students/ig/register/',
        method: 'POST',
        body: buildIGFormData(form),
        formData: true,
      }),
    }),

    registerAdultLearner: builder.mutation<StudentRegistrationResponse, RegisterFormData>({
      query: (form) => ({
        url: '/api/students/adult/register/',
        method: 'POST',
        body: {
          first_name: form.firstName,
          last_name: form.lastName,
          age: Number(form.age),
          gender: form.gender,
          nationality: Number(form.nationalityId),
          governorate: Number(form.governorateId),
          phone_number: form.personalPhone,
          ...(form.whatsapp && { whatsapp_number: form.whatsapp }),
          ...(form.email && { email: form.email }),
          preferred_contact_time: Number(form.contactTimeId),
          preferred_contact_day: form.contactDay,
          current_english_level: Number(form.currentEnglishLevelId),
          learning_goal: form.learningGoal,
          ...(form.occupation && { occupation: form.occupation }),
          confirm_password: form.confirmPassword,
          password: form.confirmPassword,
          accept_terms: form.acceptTerms,
        },
      }),
    }),

    getGeneralFieldChoices: builder.query<Record<string, unknown[]>, void>({
      query: () => '/api/students/general/field_choices/',
    }),

    getIGFieldChoices: builder.query<Record<string, unknown[]>, void>({
      query: () => '/api/students/ig/field_choices/',
    }),

    getAdultFieldChoices: builder.query<Record<string, unknown[]>, void>({
      query: () => '/api/students/adult/field_choices/',
    }),
  }),
})

export const {
  useRegisterSchoolStudentMutation,
  useRegisterIGStudentMutation,
  useRegisterAdultLearnerMutation,
} = studentsApi
