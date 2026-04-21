// Global TypeScript types for Captain English

export type UserRole = 'student' | 'parent'

export type EducationType = 'general' | 'international'

export type EducationSystem = 'ثانوي عام' | 'بكالوريا' | 'أزهري'

export type Grade = 'الأول الثانوي' | 'الثاني الثانوي' | 'الثالث الثانوي'

export interface User {
  id: string
  role: UserRole
  phone: string
  firstName: string
  secondName: string
  thirdName: string
  lastName: string
}
