/**
 * Every student-app feature flag on and off (backend/core/flags.py, apps "student").
 * The server's flags come from GET /api/client-config/; here the config query is mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'
import i18n from '@/i18n'
import { FLAG_DEFAULTS, type FlagName } from './flags.gen'
import { isFlagOn } from './flags'

// These tests render the whole router: fast alone, but over 5 s when the machine runs several test suites
// at once. A longer limit for this file only; what the tests check is unchanged.
vi.setConfig({ testTimeout: 30_000 })

const h = vi.hoisted(() => ({
  flags: {} as Record<string, boolean>,
  features: ['exams', 'online_sales', 'student_tracking'] as string[],
  initTracker: vi.fn(),
  installDevtoolsGuard: vi.fn(() => () => {}),
  installBlurShield: vi.fn(() => ({ uninstall: () => {}, acknowledge: () => {} })),
  protectionQuery: vi.fn(() => ({ data: undefined, refetch: vi.fn(), isFetching: false })),
}))

vi.mock('@/services/featuresApi', () => ({ useFeaturesQuery: () => ({ data: h.features, isLoading: false }) }))
vi.mock('@/services/configApi', () => ({ useClientConfigQuery: () => ({ data: { flags: h.flags } }) }))
vi.mock('@/services/authApi', () => ({ useMeQuery: () => ({ data: { id: 1, user_type: 'STUDENT' } }) }))
vi.mock('@/services/paymentsApi', () => ({ useAddToCartMutation: () => [vi.fn(), { isLoading: false }] }))
vi.mock('@/services/protectionApi', () => ({ useGetProtectionStatusQuery: h.protectionQuery }))
vi.mock('@/lib/tracker', () => ({ initTracker: h.initTracker, stopTracker: vi.fn(), getTracker: () => null }))
vi.mock('@/lib/devtoolsGuard', () => ({ installDevtoolsGuard: h.installDevtoolsGuard }))
vi.mock('@/lib/contentProtection', () => ({ detectAdBlock: () => Promise.resolve(false), installBlurShield: h.installBlurShield }))
vi.mock('@/store', () => ({ store: { getState: () => ({ auth: { token: 't' } }) } }))
vi.mock('@/hooks/useLoginForm', () => ({
  useLoginForm: () => ({
    userType: 'student', setUserType: vi.fn(), phone: '', setPhone: vi.fn(), password: '', setPassword: vi.fn(),
    isLoading: false, fieldError: null, lockedFor: 0, handleSubmit: vi.fn(),
  }),
}))
// Captain English landing: stub the heavy sections, keep the two promo parts visible by test id.
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ isDark: false, toggle: vi.fn() }) }))
vi.mock('@/components/landing/Navbar', () => ({ default: () => null }))
vi.mock('@/components/landing/HeroSection', () => ({ default: () => null }))
vi.mock('@/components/landing/LectureSection', () => ({ default: () => null }))
vi.mock('@/components/landing/GradesSection', () => ({ default: () => null }))
vi.mock('@/components/landing/Footer', () => ({ default: () => null }))
vi.mock('@/components/landing/GlobeSection', () => ({ default: () => null }))
vi.mock('@/components/landing/NewYearModal', () => ({ default: () => <div data-testid="new-year-modal" /> }))
vi.mock('@/components/landing/NewYearSection', () => ({ default: () => <div data-testid="new-year-section" /> }))

const setFlags = (f: Partial<Record<FlagName, boolean>>) => { h.flags = f as Record<string, boolean> }
const testStore = () => configureStore({ reducer: { auth: () => ({ token: null, user: null, refreshToken: null }) } })
const at = (path: string, ui: React.ReactElement) =>
  render(<Provider store={testStore()}><MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter></Provider>)

beforeEach(async () => {
  h.flags = {}
  h.features = ['exams', 'online_sales', 'student_tracking']
  vi.clearAllMocks()
  localStorage.clear()
  await i18n.changeLanguage('en')
})
afterEach(() => { cleanup(); vi.unstubAllEnvs() })

describe('isFlagOn', () => {
  it('uses the server value, else the registry default', () => {
    expect(isFlagOn(undefined, 'cart')).toBe(FLAG_DEFAULTS.cart)
    expect(isFlagOn({}, 'cart')).toBe(FLAG_DEFAULTS.cart)
    expect(isFlagOn({ cart: false }, 'cart')).toBe(false)
    expect(isFlagOn({ cart: 'no' as unknown as boolean }, 'cart')).toBe(FLAG_DEFAULTS.cart)
  })
})

describe.each([true, false])('flags = %s', (on) => {
  it('cart: route, header-independent "Add to cart"; "Buy now" always works', async () => {
    setFlags({ cart: on })
    const { FlagRoute } = await import('@/components/FlagRoute')
    at('/cart', <FlagRoute flag="cart"><p>cart page</p></FlagRoute>)
    expect(screen.queryByText('cart page') !== null).toBe(on)

    const { PurchasePanel } = await import('@/components/dashboard/PurchasePanel')
    const course = { id: 1, price: '100.00', in_cart: false } as never
    at('/courses/1', <PurchasePanel course={course} />)
    expect(screen.queryByText(i18n.t('purchase.addToCart')) !== null).toBe(on)
    expect(screen.getByText(i18n.t('purchase.buyNow'))).toBeInTheDocument()
  })

  it('parent_dashboard: route and the parent tab on the login page', async () => {
    setFlags({ parent_dashboard: on })
    const { FlagRoute } = await import('@/components/FlagRoute')
    at('/parent-dashboard', <FlagRoute flag="parent_dashboard"><p>parent portal</p></FlagRoute>)
    expect(screen.queryByText('parent portal') !== null).toBe(on)

    const { default: Login } = await import('@/pages/auth/Login')
    at('/login', <Login />)
    expect(screen.queryByText(i18n.t('auth.parent')) !== null).toBe(on)
  })

  it('registration_track_*: only open tracks are offered; none open = closed notice', async () => {
    const { EducationTypeStep } = await import('@/components/auth/steps/EducationTypeStep')
    for (const [flag, key] of [['registration_track_school', 'general'], ['registration_track_ig', 'international'],
      ['registration_track_adult', 'adult']] as const) {
      setFlags({ registration_track_school: !on, registration_track_ig: !on, registration_track_adult: !on, [flag]: on })
      const { unmount } = render(<EducationTypeStep value="" onSelect={vi.fn()} />)
      expect(screen.queryByText(i18n.t(`register.type.${key}.title`)) !== null).toBe(on)
      unmount()
    }
    setFlags({ registration_track_school: on, registration_track_ig: on, registration_track_adult: on })
    render(<EducationTypeStep value="" onSelect={vi.fn()} />)
    expect(screen.queryByText(i18n.t('register.type.closed')) !== null).toBe(!on)
  })

  it('behavior_tracking: the tracker starts only when on', async () => {
    setFlags({ behavior_tracking: on })
    localStorage.setItem('refreshToken', 'r')
    const { TrackerBridge } = await import('@/components/TrackerBridge')
    render(<TrackerBridge />)
    expect(h.initTracker).toHaveBeenCalledTimes(on ? 1 : 0)
  })

  it('behavior_tracking is a sub-switch of the student_tracking module: without the key the tracker never starts', async () => {
    setFlags({ behavior_tracking: on })
    h.features = ['exams', 'online_sales']
    localStorage.setItem('refreshToken', 'r')
    const { TrackerBridge } = await import('@/components/TrackerBridge')
    render(<TrackerBridge />)
    expect(h.initTracker).not.toHaveBeenCalled()
  })

  it('block_devtools: the guard installs only when on (production build)', async () => {
    vi.stubEnv('PROD', true)
    setFlags({ block_devtools: on })
    localStorage.setItem('refreshToken', 'r')
    const { DevtoolsGuard } = await import('@/components/DevtoolsGuard')
    at('/dashboard', <DevtoolsGuard />)
    expect(h.installDevtoolsGuard).toHaveBeenCalledTimes(on ? 1 : 0)
  })

  it('content_protection: blur shield and server status polling only when on', async () => {
    setFlags({ content_protection: on })
    localStorage.setItem('refreshToken', 'r')
    const { ContentProtectionGuard } = await import('@/components/ContentProtectionGuard')
    at('/courses/1/lectures/2', <ContentProtectionGuard />)
    await waitFor(() => expect(h.installBlurShield).toHaveBeenCalledTimes(on ? 1 : 0))
    expect(h.protectionQuery).toHaveBeenLastCalledWith(undefined, expect.objectContaining({ skip: !on }))
  })

  it('landing_new_year_promo: pop-up and section only when on', async () => {
    setFlags({ landing_new_year_promo: on })
    const { default: LandingPage } = await import('@/pages/landing/LandingPage')
    at('/', <LandingPage />)
    if (on) {
      expect(screen.getByTestId('new-year-modal')).toBeInTheDocument()
      expect(await screen.findByTestId('new-year-section')).toBeInTheDocument()
    } else {
      await new Promise((r) => setTimeout(r, 50))
      expect(screen.queryByTestId('new-year-modal')).toBeNull()
      expect(screen.queryByTestId('new-year-section')).toBeNull()
    }
  })
})

it('ui_v2 is off by default: the current screens, unchanged (docs/design/redesign.md §6.2)', () => {
  expect(FLAG_DEFAULTS.ui_v2).toBe(false)
})

it('every student flag in the registry is covered by this file', () => {
  const covered = ['ui_v2', 'cart', 'parent_dashboard', 'registration_track_school', 'registration_track_ig',
    'registration_track_adult', 'behavior_tracking', 'block_devtools', 'content_protection', 'landing_new_year_promo']
  expect(Object.keys(FLAG_DEFAULTS).sort()).toEqual(covered.sort())
})
