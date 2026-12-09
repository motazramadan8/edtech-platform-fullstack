import { describe, expect, it } from 'vitest'
import { INITIAL_FORM, type RegisterFormData } from '@/types/register'
import {
  mapServerErrors, normalizePhone, phoneError, requiredDocuments, summarizeErrors, validateStep,
} from '@/lib/registerValidation'

const png = (name = 'a.png') => new File([new Uint8Array([1])], name, { type: 'image/png' })
const form = (over: Partial<RegisterFormData> = {}): RegisterFormData => ({
  ...INITIAL_FORM, educationType: 'general',
  personalPhone: '01012345678', fatherPhone: '01112345678', motherPhone: '01212345678',
  contactDay: 'sun', contactTimeId: '1', ...over,
})
const general = { track: 'general' as const, isLocal: true }

describe('phones', () => {
  it('normalizes like the backend', () => {
    for (const raw of ['01012345678', '+20 101 234 5678', '0020-101-234-5678', '201012345678', '٠١٠١٢٣٤٥٦٧٨'])
      expect(normalizePhone(raw)).toBe('01012345678')
  })
  it('gives a specific message per problem', () => {
    expect(phoneError('', 'رقم هاتف الأب')).toBe('يرجى إدخال رقم هاتف الأب')
    expect(phoneError('0101234', 'X')).toMatch(/11 رقمًا/)
    expect(phoneError('02012345678', 'X')).toMatch(/01/)
    expect(phoneError('01312345678', 'X')).toMatch(/010 أو 011/)
    expect(phoneError('01o12345678', 'X')).toMatch(/أرقام فقط/)
    expect(phoneError('01512345678', 'X')).toBeUndefined()
  })
})

describe('phone variants (login + registration)', () => {
  it.each([
    '+201012345678', '00201012345678', '201012345678', '1012345678', '+20 (0) 10 1234 5678',
    '\u2068+201012345678\u2069', '\u202a+20 10 1234 5678\u202c', '010\u00a01234\u00a05678', '＋２０１０１２３４５６７８',
  ])('%j → 01012345678', (raw) => {
    expect(normalizePhone(raw)).toBe('01012345678')
  })
  it('leaves non-Egyptian values alone', () => {
    expect(normalizePhone('+44 7700 900123')).toBe('+447700900123')
  })
})

describe('distinct student / father / mother phones', () => {
  it('passes when all differ', () => {
    expect(validateStep(4, form(), general)).toEqual({})
  })
  it('rejects father = student (in any format)', () => {
    const e = validateStep(4, form({ fatherPhone: '+20 101 234 5678' }), general)
    expect(e.fatherPhone).toMatch(/الأب.*الطالب/)
  })
  it('rejects mother = student or father', () => {
    expect(validateStep(4, form({ motherPhone: '01012345678' }), general).motherPhone).toMatch(/الطالب/)
    expect(validateStep(4, form({ motherPhone: '01112345678' }), general).motherPhone).toMatch(/الأب/)
  })
})

describe('documents by nationality', () => {
  it('Egyptian: birth certificate + national ID', () => {
    expect(requiredDocuments('general', true).map((d) => d.field)).toEqual(['birthCertificate', 'nationalIdCard'])
  })
  it('non-Egyptian: passport, residence, nationality doc — no national ID', () => {
    const fields = requiredDocuments('general', false).map((d) => d.field)
    expect(fields).toEqual(['birthCertificate', 'passportCopy', 'residencePermit', 'originalNationalityDoc'])
  })
  it('validates only the documents that apply, with named messages', () => {
    const f = form({ confirmPassword: 'Str0ng-Pass', birthCertificate: png(), nationalIdCard: png(), acceptTerms: true })
    expect(validateStep(5, f, general)).toEqual({})
    const foreign = validateStep(5, f, { track: 'general', isLocal: false })
    expect(Object.keys(foreign).sort()).toEqual(['originalNationalityDoc', 'passportCopy', 'residencePermit'])
    expect(foreign.passportCopy).toMatch(/جواز السفر/)
  })
  it('rejects PDFs (the backend only accepts images)', () => {
    const pdf = new File(['%PDF'], 'x.pdf', { type: 'application/pdf' })
    const e = validateStep(5, form({ confirmPassword: 'Str0ng-Pass', birthCertificate: pdf, nationalIdCard: png() }), general)
    expect(e.birthCertificate).toMatch(/صورة/)
  })
})

describe('messages are specific, not just "required"', () => {
  it('names the missing field', () => {
    const e = validateStep(2, form(), general)
    expect(e.firstName).toBe('يرجى إدخال الاسم الأول')
    expect(e.gender).toBe('يرجى اختيار النوع')
    expect(e.age).toBe('يرجى إدخال السن')
  })
  it('explains the age range and the password rule', () => {
    expect(validateStep(2, form({ age: '5' }), general).age).toMatch(/بين 10 و 30/)
    expect(validateStep(5, form({ confirmPassword: '12345678' }), general).confirmPassword).toMatch(/أرقام فقط/)
    expect(validateStep(5, form({ confirmPassword: 'short' }), general).confirmPassword).toMatch(/8 أحرف/)
  })
  it('summarizes several errors by label', () => {
    expect(summarizeErrors({ firstName: 'a', age: 'b' })).toBe('يرجى تصحيح الحقول التالية: الاسم الأول، السن')
  })
})

describe('terms and privacy consent', () => {
  it('is required on the last step of every track', () => {
    expect(validateStep(5, form({ confirmPassword: 'Str0ng-Pass' }), general).acceptTerms).toMatch(/الشروط والأحكام وسياسة الخصوصية/)
    expect(validateStep(3, form(), { track: 'international', isLocal: true }).acceptTerms).toBeDefined()
    expect(validateStep(4, form(), { track: 'adult', isLocal: true }).acceptTerms).toBeDefined()
    expect(validateStep(4, form({ acceptTerms: true }), { track: 'adult', isLocal: true }).acceptTerms).toBeUndefined()
  })
  it('maps the server error back to the checkbox', () => {
    const m = mapServerErrors({ accept_terms: ['يجب الموافقة على الشروط والأحكام وسياسة الخصوصية لإتمام التسجيل'] }, 'adult')
    expect(m.fieldErrors.acceptTerms).toBeDefined()
    expect(m.step).toBe(4)
  })
})

describe('server error mapping', () => {
  it('attaches field labels to generic messages and jumps to the right step', () => {
    const m = mapServerErrors({ father_phone: ['هذا الحقل مطلوب.'], password: ['كلمة المرور شائعة جدًا.'] }, 'general')
    expect(m.fieldErrors.fatherPhone).toBe('رقم هاتف الأب: هذا الحقل مطلوب.')
    expect(m.fieldErrors.confirmPassword).toMatch(/شائعة/)
    expect(m.step).toBe(4)
  })
  it('keeps already-specific messages and surfaces detail', () => {
    const m = mapServerErrors({ personal_phone: ['هذا الرقم مسجل بالفعل. يرجى تسجيل الدخول.'] }, 'general')
    expect(m.summary).toBe('رقم هاتف الطالب: هذا الرقم مسجل بالفعل. يرجى تسجيل الدخول.')
    expect(mapServerErrors({ detail: 'Throttled' }, 'general').summary).toBe('Throttled')
  })
})

describe('explicit Egyptian / non-Egyptian choice', () => {
  const nats = [
    { id: 1, name_ar: 'مصرية', name_en: 'Egyptian', is_active: true, order: 0, is_local: true },
    { id: 15, name_ar: 'أخرى', name_en: 'Other', is_active: true, order: 9, is_local: false },
  ]
  it('derives local/foreign from the choice before a nationality is picked', async () => {
    const { deriveIsLocal } = await import('@/lib/registerValidation')
    expect(deriveIsLocal({ nationalityKind: '', nationalityId: '' }, nats)).toBeNull()
    expect(deriveIsLocal({ nationalityKind: 'foreign', nationalityId: '' }, nats)).toBe(false)
    expect(deriveIsLocal({ nationalityKind: 'local', nationalityId: '1' }, nats)).toBe(true)
    expect(deriveIsLocal({ nationalityKind: '', nationalityId: '15' }, nats)).toBe(false)
  })
  it('asks for the choice, then for the specific nationality', () => {
    const base = { governorateId: '1', academicGrade: '1', educationSystemId: '1', schoolName: 's', guardianOccupation: 'g' }
    expect(validateStep(3, form(base), general).nationalityId).toMatch(/مصري أو غير مصري/)
    expect(validateStep(3, form({ ...base, nationalityKind: 'foreign' }), general).nationalityId).toMatch(/اختيار جنسيتك/)
    expect(validateStep(3, form({ ...base, nationalityKind: 'foreign', nationalityId: '15' }), general)).toEqual({})
  })
})
