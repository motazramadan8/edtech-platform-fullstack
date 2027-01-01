/**
 * The redesigned screens outside the signed-in shell (ui_v2): sign-in, register, pending approval, 404 and the
 * legal frame. Each route picks its screen from the switch; the redesign drives the same hooks (so the same
 * requests, validation, errors, tokens and redirects) and hides the same things behind the same flags.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  version: 'v1' as 'loading' | 'v1' | 'v2',
  flags: {} as Record<string, boolean>,
}))
const login = vi.hoisted(() => ({
  userType: 'student' as 'student' | 'parent', setUserType: vi.fn(), phone: '', setPhone: vi.fn(), password: '',
  setPassword: vi.fn(), isLoading: false, fieldError: '', lockedFor: 0, signedOut: null as 'replaced' | 'removed' | null, handleSubmit: vi.fn((e: Event) => e.preventDefault()),
}))
const register = vi.hoisted(() => ({
  step: 1, form: { educationType: '' }, error: '', fieldErrors: {}, direction: 1, isGeneral: false, isIntl: false,
  isAdult: false, isLastStep: false, isLocal: false, requiredDocs: [], docsNote: '', totalSteps: 5,
  labels: ['a', 'b', 'c', 'd', 'e'], cardTitle: 'Register title', cardSubtitle: 'Register subtitle', choices: {},
  choicesLoading: false, isSubmitting: false, upd: vi.fn(), goNext: vi.fn(), goPrev: vi.fn(),
  handleSubmit: vi.fn((e: Event) => e.preventDefault()), selectEducationType: vi.fn(),
}))
const pending = vi.hoisted(() => ({ checking: false, status: null as string | null, handleLogout: vi.fn(), handleCheckStatus: vi.fn() }))

vi.mock('@/lib/uiVersion', () => ({ useUiVersion: () => state.version }))
vi.mock('@/lib/flags', () => ({ useFlag: (name: string) => state.flags[name] ?? false }))
vi.mock('@/services/configApi', () => ({ useClientConfigQuery: () => ({ data: undefined }) }))
vi.mock('@/hooks/useLoginForm', () => ({ useLoginForm: () => login }))
vi.mock('@/hooks/useRegisterForm', () => ({ useRegisterForm: () => register }))
vi.mock('@/hooks/usePendingApproval', () => ({ usePendingApproval: () => pending }))
vi.mock('@/components/LanguageToggle', () => ({ LanguageToggle: () => <button type="button">lang</button> }))
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ isDark: false, theme: 'light', toggle: () => {} }) }))
vi.mock('@/components/auth/steps/GeneralPersonalStep', () => ({ GeneralPersonalStep: () => <p>current-personal-step</p> }))

import i18n from '@/i18n'
import { nextPublicV2 } from '@/lib/publicUiVersion'
import Login from '../Login'
import Register from '../Register'
import PendingApproval from '../PendingApproval'
import PageNotFound from '@/pages/layout/PageNotFound'
import LegalLayout from '@/pages/legal/LegalLayout'
import PrivacyPolicy from '@/pages/legal/PrivacyPolicy'
import TermsAndConditions from '@/pages/legal/TermsAndConditions'
import { AccountStep } from '@/components/auth/steps/AccountStep'
import { RegisterErrorsContext } from '@/lib/registerErrorsContext'
import { BRAND } from '@client/brand'

const at = (node: React.ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>)
const v2 = (container: HTMLElement, name: string) => container.querySelector(`[data-ui="v2"][data-screen="${name}"]`)

beforeEach(async () => {
  await i18n.changeLanguage('en')
  state.version = 'v1'
  state.flags = {}
  Object.assign(login, { userType: 'student', phone: '', password: '', isLoading: false, fieldError: '', lockedFor: 0, signedOut: null })
  Object.assign(register, { step: 1, isGeneral: false, error: '' })
  pending.status = null
  localStorage.clear()
  vi.clearAllMocks()
})
afterEach(cleanup)

it.each(['v1', 'v2'] as const)('sign-in (%s) says that this device was signed out, and only then', (version) => {
  state.version = version
  const { unmount } = at(<Login />)
  expect(screen.queryByRole('status')).toBeNull()
  unmount()
  login.signedOut = 'replaced'
  at(<Login />)
  expect(screen.getByRole('status')).toHaveTextContent('This device was signed out because the account was opened on a new device.')
})

describe('the switch for public screens', () => {
  it('keeps the current screen until a version settles, then holds the settled value through a reload', () => {
    expect(nextPublicV2(false, 'loading')).toBe(false)
    expect(nextPublicV2(true, 'loading')).toBe(true)
    expect(nextPublicV2(true, 'v1')).toBe(false)
    expect(nextPublicV2(false, 'v2')).toBe(true)
  })

  it.each([
    ['sign-in', () => <Login />, 'login-v2'],
    ['register', () => <Register />, 'register-v2'],
    ['pending approval', () => <PendingApproval />, 'pending-v2'],
    ['404', () => <PageNotFound />, 'not-found-v2'],
    ['legal', () => <LegalLayout title="Terms" updatedAt="July 2026"><p>body</p></LegalLayout>, 'legal-v2'],
  ])('%s: ui_v2 off or still loading draws the current screen; v2 draws the redesign', (_name, page, screenName) => {
    for (const version of ['v1', 'loading'] as const) {
      state.version = version
      const { container, unmount } = at(page())
      expect(v2(container, screenName)).toBeNull()
      expect(container.querySelector('[data-ui="v2"]')).toBeNull()
      unmount()
    }
    state.version = 'v2'
    const { container } = at(page())
    expect(v2(container, screenName)).not.toBeNull()
  })
})

describe('sign-in (v2)', () => {
  beforeEach(() => { state.version = 'v2' })

  it('drives the same form hook: typing and submitting go through useLoginForm', () => {
    at(<Login />)
    fireEvent.change(screen.getByLabelText('Phone number', { exact: false }), { target: { value: '01000000001' } })
    expect(login.setPhone).toHaveBeenCalledWith('01000000001')
    fireEvent.change(screen.getByLabelText(/password/i, { selector: 'input' }), { target: { value: 'secret' } })
    expect(login.setPassword).toHaveBeenCalledWith('secret')
    cleanup()
    Object.assign(login, { phone: '01000000001', password: 'secret' }) // the hook holds the values
    at(<Login />)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('auth.login.submit') }))
    expect(login.handleSubmit).toHaveBeenCalledTimes(1)
  })

  it('no student / parent tabs while the parent portal is off; tabs (and the parent note) when it is on', () => {
    const off = at(<Login />)
    expect(screen.queryByRole('button', { name: i18n.t('auth.parent') })).toBeNull()
    off.unmount()
    state.flags.parent_dashboard = true
    login.userType = 'parent'
    at(<Login />)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('auth.student') }))
    expect(login.setUserType).toHaveBeenCalledWith('student')
    expect(screen.getByText(i18n.t('auth.login.parentNote'))).toBeInTheDocument()
    // parents get no "register now" link, as today
    expect(screen.queryByRole('link', { name: i18n.t('auth.login.registerNow') })).toBeNull()
  })

  it('shows the error the hook sets, and the lock countdown instead of it while locked', () => {
    login.fieldError = 'Wrong phone or password'
    const first = at(<Login />)
    expect(screen.getByRole('alert')).toHaveTextContent('Wrong phone or password')
    first.unmount()
    login.lockedFor = 65
    at(<Login />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('timer')).toHaveTextContent('1:05')
    expect(screen.getByRole('button', { name: i18n.t('auth.login.submit') })).toBeDisabled()
  })

  it('links to register and home', () => {
    at(<Login />)
    expect(screen.getByRole('link', { name: i18n.t('auth.login.registerNow') })).toHaveAttribute('href', '/register')
    expect(screen.getByRole('link', { name: i18n.t('auth.backToHome') })).toHaveAttribute('href', '/')
  })
})

describe('register (v2)', () => {
  beforeEach(() => { state.version = 'v2' })

  it('offers only the tracks open on this server', () => {
    state.flags = { registration_track_school: true, registration_track_adult: true }
    const { container } = at(<Register />)
    expect([...container.querySelectorAll('[data-track]')].map((b) => b.getAttribute('data-track'))).toEqual(['general', 'adult'])
    fireEvent.click(container.querySelector('[data-track="adult"]')!)
    expect(register.selectEducationType).toHaveBeenCalledWith('adult')
  })

  it('every track closed: the same notice as today', () => {
    const { container } = at(<Register />)
    expect(container.querySelector('[data-track]')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent(i18n.t('register.type.closed'))
  })

  it('form steps are the current step components; next, back and the error come from the same hook', () => {
    Object.assign(register, { step: 2, isGeneral: true, error: 'Fix the fields' })
    at(<Register />)
    expect(screen.getByText('current-personal-step')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Fix the fields')
    expect(document.querySelector('[aria-current="step"]')).toHaveTextContent('2')
    fireEvent.click(screen.getByRole('button', { name: i18n.t('register.next') }))
    fireEvent.click(screen.getByRole('button', { name: i18n.t('register.prev') }))
    expect(register.goNext).toHaveBeenCalledTimes(1)
    expect(register.goPrev).toHaveBeenCalledTimes(1)
  })
})

describe('pending approval (v2)', () => {
  beforeEach(() => { state.version = 'v2' })

  it('the same two actions and the status line', () => {
    pending.status = 'Not yet'
    at(<PendingApproval />)
    expect(screen.getByRole('status')).toHaveTextContent('Not yet')
    fireEvent.click(screen.getByRole('button', { name: i18n.t('pending.check') }))
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.logout') }))
    expect(pending.handleCheckStatus).toHaveBeenCalledTimes(1)
    expect(pending.handleLogout).toHaveBeenCalledTimes(1)
  })
})

describe('404 (v2)', () => {
  beforeEach(() => { state.version = 'v2' })

  it.each([
    [{}, '/'],
    [{ refreshToken: 'r', pendingApproval: 'true' }, '/pending-approval'],
    [{ refreshToken: 'r', userType: 'PARENT' }, '/parent-dashboard'],
    [{ refreshToken: 'r', userType: 'STUDENT' }, '/dashboard'],
  ])('home link for %o is %s, as on the current screen', (storage, href) => {
    for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v)
    at(<PageNotFound />)
    expect(screen.getByRole('link', { name: i18n.t('common.backHome') })).toHaveAttribute('href', href)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(i18n.t('notFound.title'))
  })
})

describe('legal frame (v2)', () => {
  it('same title, date line, home link and text', () => {
    state.version = 'v2'
    at(<LegalLayout title="Terms" updatedAt="July 2026"><p>Section text</p></LegalLayout>)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Terms')
    expect(screen.getByText(i18n.t('legal.lastUpdated', { date: 'July 2026' }))).toBeInTheDocument()
    expect(screen.getByText('Section text')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: i18n.t('common.backHome') })).toHaveAttribute('href', '/')
  })
})

describe('legal pages (both shells)', () => {
  for (const version of ['v1', 'v2'] as const) {
    it(`${version}: privacy and terms render the generic text with the brand's values, and link to each other`, async () => {
      state.version = version
      for (const lang of ['ar', 'en']) {
        await i18n.changeLanguage(lang)
        const { container, unmount } = at(<PrivacyPolicy />)
        expect(!!v2(container, 'legal-v2')).toBe(version === 'v2')
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(lang === 'en' ? 'Privacy Policy' : 'سياسة الخصوصية')
        expect(container.textContent).toContain(`${BRAND.name.primary} ${BRAND.name.accent}`)
        expect(container.textContent).toContain(lang === 'en' ? BRAND.legal.jurisdictionEn ?? BRAND.legal.jurisdiction : BRAND.legal.jurisdiction)
        expect(container.textContent).not.toMatch(/{{/)
        expect(container.querySelector('[data-legal-links] a[href="/terms"]')).not.toBeNull()
        expect(container.querySelector('[data-legal-links] a[href="/privacy"]')).not.toBeNull()
        unmount()
      }
      at(<TermsAndConditions />)
      expect(screen.getAllByRole('heading', { level: 2 }).length).toBeGreaterThan(5)
    })
  }
})

describe('sign-up consent (AccountStep: every track, both shells)', () => {
  const form = { confirmPassword: '', birthCertificate: null, nationalIdCard: null, residencePermit: null,
    originalNationalityDoc: null, passportCopy: null, acceptTerms: false }

  it('a required checkbox whose links open the terms and the privacy policy in a new tab', () => {
    const upd = vi.fn()
    at(<AccountStep form={form} upd={upd} docs={[]} />)
    const box = screen.getByRole('checkbox')
    expect(box).toBeRequired()
    expect(box).not.toBeChecked()
    for (const [name, href] of [[/terms and conditions/i, '/terms'], [/privacy policy/i, '/privacy']] as const) {
      const link = screen.getByRole('link', { name })
      expect(link).toHaveAttribute('href', href)
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    }
    fireEvent.click(box)
    expect(upd).toHaveBeenCalledWith('acceptTerms', true)
  })

  it('shows the validation error under the checkbox', () => {
    render(
      <MemoryRouter>
        <RegisterErrorsContext.Provider value={{ acceptTerms: 'Agree first' }}>
          <AccountStep form={form} upd={vi.fn()} docs={[]} />
        </RegisterErrorsContext.Provider>
      </MemoryRouter>,
    )
    expect(screen.getByRole('checkbox')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent('Agree first')
  })
})
