import type { CurrentUser } from '@/types/api'

/** Identity stamped over lectures and exams: name · phone · date, so any leaked frame shows who and when. */
export function watermarkText(me?: Pick<CurrentUser, 'phone_number' | 'display_name'> | null): string {
  if (!me?.phone_number) return ''
  const d = new Date()
  const date = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
  return [me.display_name, me.phone_number, date].filter(Boolean).join(' · ')
}
