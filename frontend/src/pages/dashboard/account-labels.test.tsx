/// <reference types="node" />
/**
 * "My account" detail labels follow the UI language, on the current (v1) and the redesigned (v2) screen. The server
 * sends each detail's label as its model's Arabic verbose_name whatever the language, and the screenshot fixtures sent
 * English ones: the Arabic screen showed English labels, the English screen Arabic ones. The screen now labels every
 * field the server can send through i18n (accountDetails.ts), and keeps the server's label only for a key it does not
 * know.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AccountProfile } from '@/types/api'

const state = vi.hoisted(() => ({ version: 'v2' as 'v1' | 'v2', profile: undefined as unknown }))
const pw = vi.hoisted(() => ({
  current: '', setCurrent: () => {}, next: '', setNext: () => {}, confirm: '', setConfirm: () => {},
  errors: {}, message: null, isLoading: false, clear: () => {}, submit: (e: Event) => e.preventDefault(),
}))

vi.mock('@/lib/uiVersion', () => ({ useUiVersion: () => state.version }))
vi.mock('@/components/dashboard/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
vi.mock('@/services/authApi', () => ({
  useMeQuery: () => ({ data: undefined }),
  useProfileQuery: () => ({ data: state.profile, isLoading: false, isError: false, refetch: () => {} }),
}))
vi.mock('@/hooks/useChangePasswordForm', () => ({ useChangePasswordForm: () => pw }))

import i18n from '@/i18n'
import AccountPage from './AccountPage'
import { LABELLED_KEYS, NAME_KEYS } from './accountDetails'

// What the server sends for a school student (backend accounts/views.py), with English labels as the screenshot
// fixtures had them: the label must come from the screen, not from here.
const DETAILS: [string, string][] = [
  ['first_name', 'First name'], ['age', 'Age'], ['gender', 'Gender'], ['nationality', 'Nationality'],
  ['governorate', 'Governorate'], ['academic_grade', 'Grade'], ['education_system', 'Education system'],
  ['school_name', 'School'], ['email', 'Email'], ['father_phone', 'Father phone'], ['mother_phone', 'Mother phone'],
  ['guardian_occupation', 'Guardian occupation'], ['preferred_contact_day', 'Contact day'],
  ['preferred_contact_time', 'Contact time'], ['whatsapp_number', 'WhatsApp'], ['occupation', 'Occupation'],
  ['current_english_level', 'English level'], ['learning_goal', 'Learning goal'],
]
const profile = (details: [string, string][]): AccountProfile => ({
  phone_number: '01000000001', user_type: 'STUDENT', student_type: 'SCHOOL', date_joined: '2026-01-15T09:00:00Z',
  full_name: 'Fixture Student', is_approved: true, children: [],
  details: details.map(([key, label], i) => ({ key, label, value: `value ${i}` })),
})

/** The label cell of every detail row: the v2 <dt>, the v1 row's first span. */
const labels = (root: HTMLElement) =>
  [...root.querySelectorAll(state.version === 'v2' ? 'dt' : 'section .border-b > span:first-child')].map((n) => n.textContent ?? '')

const LATIN = /[A-Za-z]/

afterEach(async () => { cleanup(); await i18n.changeLanguage('en') })

describe.each(['v1', 'v2'] as const)('account details (%s)', (version) => {
  it('Arabic: every label is Arabic, even when the server sends English ones', async () => {
    await i18n.changeLanguage('ar')
    state.version = version
    state.profile = profile(DETAILS)
    const { container } = render(<MemoryRouter><AccountPage /></MemoryRouter>)
    const shown = labels(container)
    // phone (username), joined, and every detail but the name part
    expect(shown).toHaveLength(2 + DETAILS.length - 1)
    expect(shown.filter((l) => LATIN.test(l))).toEqual([])
    expect(shown).toContain('اسم المدرسة')
    expect(shown).toContain('رقم هاتف الأب')
    expect(shown).not.toContain('الاسم الأول') // the name parts stay out of the rows
  })

  it('English: every label is English, though the real server sends Arabic ones', async () => {
    await i18n.changeLanguage('en')
    state.version = version
    state.profile = profile(DETAILS.map(([k]) => [k, 'تسمية من الخادم']))
    const { container } = render(<MemoryRouter><AccountPage /></MemoryRouter>)
    const shown = labels(container)
    expect(shown.filter((l) => /[؀-ۿ]/.test(l))).toEqual([])
    expect(shown).toContain('School name')
    expect(shown).toContain("Father's phone number")
  })

  it('a key the screen does not know yet keeps the server\'s label', async () => {
    await i18n.changeLanguage('ar')
    state.version = version
    state.profile = profile([['new_field', 'حقل جديد']])
    const { container } = render(<MemoryRouter><AccountPage /></MemoryRouter>)
    expect(labels(container)).toContain('حقل جديد')
  })
})

it('the screen labels every field the server can send (backend PROFILE_FIELDS), and only those', () => {
  const views = readFileSync(join(__dirname, '../../../../backend/accounts/views.py'), 'utf8')
  const block = /PROFILE_FIELDS = \{([\s\S]*?)\n\}/.exec(views)![1]
  const sent = new Set([...block.matchAll(/'([a-z_]+)'(?!:)/g)].map((m) => m[1]))
  expect(sent.size).toBeGreaterThan(10)
  expect([...LABELLED_KEYS].sort()).toEqual([...sent].filter((k) => !NAME_KEYS.includes(k)).sort())
})
