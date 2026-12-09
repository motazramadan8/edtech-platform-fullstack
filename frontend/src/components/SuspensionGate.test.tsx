/**
 * The paused page (design P2 §3.2): every route but the legal pages, both looks, Arabic RTL and English, the
 * brand name, sign out only with a session, no WebGL, fail open, and the reload when the service is back (at most
 * once a minute). A real store and the real base query; only fetch is replaced.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { configureStore } from '@reduxjs/toolkit'
import { Provider } from 'react-redux'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { baseApi } from '@/services/baseApi'
import { STATUS_POLL_MS, statusApi } from '@/services/statusApi'
import suspensionReducer from '@/store/suspensionSlice'
import { UiVersionContext } from '@/lib/uiVersion'
import { ThemeProvider } from '@/context/ThemeContext'
import { isOpenPath } from '@/lib/suspension'
import { SuspensionGate } from './SuspensionGate'

vi.mock('@/store', () => ({}))

type Answer = { status: number; body: unknown } | 'fail'
let status: Answer = { status: 200, body: { suspended: false } }
let other: Answer = { status: 200, body: {} }
const calls: { url: string; method: string; body: string }[] = []
const auths = new Map<string, string | null>()
const authApps = new Map<string, { app: string | null; credentials: RequestCredentials }>()
const CONFIG = { slug: 'fixture', brand_name: 'Fixture Brand', legal_name: 'Fixture', currency: 'EGP', phone_country: 'EG', flags: {} }

const json = (a: Answer) => a === 'fail'
  ? Promise.reject(new TypeError('Failed to fetch'))
  : Promise.resolve(new Response(JSON.stringify(a.body), { status: a.status, headers: { 'Content-Type': 'application/json' } }))

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit) {
  const req = input instanceof Request ? input : new Request(input, init)
  const path = new URL(req.url).pathname
  calls.push({ url: path, method: req.method, body: req.method === 'POST' ? await req.clone().text() : '' })
  auths.set(path, req.headers.get('Authorization'))
  authApps.set(path, { app: req.headers.get('X-Auth-App'), credentials: req.credentials })
  if (path === '/api/status/') return json(status)
  if (path === '/api/client-config/') return json({ status: 200, body: CONFIG })
  if (path === '/api/auth/token/refresh/') return json({ status: 200, body: req.headers.get('X-Auth-App')
    ? { access: 'new-access', refresh_in_cookie: true } // SEC-6 cookie mode: the token stays in the API's cookie
    : { access: 'new-access', refresh: 'new-refresh' } })
  if (path === '/api/auth/logout/') return json({ status: 205, body: {} })
  return json(other)
}

const makeStore = (token: string | null = null) => configureStore({
  reducer: { [baseApi.reducerPath]: baseApi.reducer, auth: () => ({ token }), suspension: suspensionReducer },
  middleware: (gdm) => gdm().concat(baseApi.middleware),
})

function Landing() {
  return <><p>landing page</p><canvas data-webgl /></>
}

function mount(path: string, { v2 = false, reload = vi.fn(), token = null as string | null, hidden = false } = {}) {
  const store = makeStore(token)
  // RTK Query's "focused" is the tab's visibility when the API was created; only setupListeners (which the app never
  // calls) would update it. A tab opened in the background starts unfocused.
  if (hidden) store.dispatch({ type: '__rtkq/unfocused' }) // what setupListeners dispatches on blur
  const view = render(
    <Provider store={store}>
      <ThemeProvider>
        <MemoryRouter initialEntries={[path]}>
          <UiVersionContext.Provider value={v2 ? 'v2' : 'v1'}>
            <SuspensionGate reload={reload}>
              <Routes>
                <Route path="/" element={<Landing />} />
                <Route path="/terms" element={<p>terms page</p>} />
                <Route path="/privacy" element={<p>privacy page</p>} />
                <Route path="/return-policy" element={<p>return policy page</p>} />
                <Route path="*" element={<p>app page</p>} />
              </Routes>
            </SuspensionGate>
          </UiVersionContext.Provider>
        </MemoryRouter>
      </ThemeProvider>
    </Provider>,
  )
  return { store, reload, view }
}

const paused = { status: 200, body: { suspended: true } }

beforeEach(async () => {
  status = { status: 200, body: { suspended: false } }
  other = { status: 200, body: {} }
  calls.length = 0
  auths.clear()
  authApps.clear()
  localStorage.clear()
  sessionStorage.clear()
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
  await i18n.changeLanguage('ar')
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('SuspensionGate', () => {
  it('renders the app when not paused', async () => {
    mount('/')
    await waitFor(() => expect(calls.some((c) => c.url === '/api/status/')).toBe(true))
    expect(screen.getByText('landing page')).toBeInTheDocument()
  })

  it.each(['/', '/login', '/courses/1/lectures/7', '/parent-dashboard', '/dashboard'])('paused: %s shows the paused page', async (path) => {
    status = paused
    mount(path)
    expect(await screen.findByRole('heading', { name: 'الخدمة متوقفة مؤقتًا' })).toBeInTheDocument()
    expect(screen.queryByText('landing page')).toBeNull()
    expect(screen.queryByText('app page')).toBeNull()
  })

  it.each([['/terms', 'terms page'], ['/privacy', 'privacy page'], ['/return-policy', 'return policy page']])(
    'paused: %s stays reachable', async (path, text) => {
      status = paused
      const { store } = mount(path)
      await waitFor(() => expect(store.getState().suspension.suspended).toBe(true))
      expect(screen.getByText(text)).toBeInTheDocument()
    })

  it('no WebGL or canvas while paused (the landing is not mounted)', async () => {
    status = paused
    const { view } = mount('/')
    await screen.findByRole('heading', { name: 'الخدمة متوقفة مؤقتًا' })
    expect(view.container.querySelector('canvas')).toBeNull()
  })

  it('fails open: a failed status renders the app, and the first refused call flips it', async () => {
    status = 'fail'
    const { store } = mount('/dashboard')
    await waitFor(() => expect(calls.some((c) => c.url === '/api/status/')).toBe(true))
    expect(screen.getByText('app page')).toBeInTheDocument()
    other = { status: 403, body: { detail: 'paused', code: 'service_suspended' } }
    const probe = baseApi.injectEndpoints({ endpoints: (b) => ({ gateProbe: b.query<unknown, void>({ query: () => '/api/courses/' }) }) })
    await act(async () => { await store.dispatch(probe.endpoints.gateProbe.initiate()) })
    expect(await screen.findByRole('heading', { name: 'الخدمة متوقفة مؤقتًا' })).toBeInTheDocument()
  })

  it('Arabic is RTL with the brand name; English reads the same in English', async () => {
    status = paused
    mount('/')
    expect(await screen.findByText(/Fixture Brand غير متاحة الآن بشكل مؤقت/)).toBeInTheDocument()
    expect(document.documentElement.dir).toBe('rtl')
    await act(async () => { await i18n.changeLanguage('en') })
    expect(await screen.findByRole('heading', { name: 'Service temporarily paused' })).toBeInTheDocument()
    expect(await screen.findByText(/Fixture Brand is temporarily unavailable/)).toBeInTheDocument()
    expect(document.documentElement.dir).toBe('ltr')
  })

  it('the redesigned look (ui_v2) has the same texts', async () => {
    status = paused
    const { view } = mount('/', { v2: true })
    expect(await screen.findByRole('heading', { name: 'الخدمة متوقفة مؤقتًا' })).toBeInTheDocument()
    expect(view.container.querySelector('[data-screen="paused-v2"]')).not.toBeNull()
  })

  it('no contact, no support link and no vendor name on the page', async () => {
    status = paused
    const { view } = mount('/')
    await screen.findByRole('heading', { name: 'الخدمة متوقفة مؤقتًا' })
    expect(view.container.querySelector('a[href^="https://"]')).toBeNull()
    expect(view.container.textContent).not.toMatch(/whatsapp|واتساب|khatwa|خطوة/i)
  })

  it('sign out shows only with a session; it revokes the token (refreshed first) and reloads onto the page', async () => {
    status = paused
    mount('/')
    await screen.findByRole('heading', { name: 'الخدمة متوقفة مؤقتًا' })
    expect(screen.queryByRole('button', { name: 'تسجيل الخروج' })).toBeNull()
    cleanup()

    localStorage.setItem('refreshToken', 'old-refresh')
    const reload = vi.fn()
    const replace = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload, replace })
    mount('/dashboard')
    fireEvent.click(await screen.findByRole('button', { name: 'تسجيل الخروج' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(replace).not.toHaveBeenCalled()
    const refresh = calls.find((c) => c.url === '/api/auth/token/refresh/')
    const logout = calls.find((c) => c.url === '/api/auth/logout/')
    expect(JSON.parse(refresh!.body)).toEqual({ refresh: 'old-refresh' })
    expect(JSON.parse(logout!.body)).toEqual({ refresh: 'new-refresh' })
    expect(localStorage.getItem('refreshToken')).toBeNull()
  })

  it('signing out with an access token in memory (maybe expired) still refreshes first and revokes with the new one', async () => {
    status = paused
    localStorage.setItem('refreshToken', 'old-refresh')
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload, replace: vi.fn() })
    mount('/dashboard', { token: 'stale-access' })
    fireEvent.click(await screen.findByRole('button', { name: 'تسجيل الخروج' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls.findIndex((c) => c.url === '/api/auth/token/refresh/')).toBeLessThan(calls.findIndex((c) => c.url === '/api/auth/logout/'))
    expect(JSON.parse(calls.find((c) => c.url === '/api/auth/logout/')!.body)).toEqual({ refresh: 'new-refresh' })
    expect(auths.get('/api/auth/logout/')).toBe('Bearer new-access')
  })

  it('cookie mode (SEC-6): sign out shows, refreshes and revokes through the API cookie, with no token in the body', async () => {
    status = paused
    localStorage.setItem('authSession', 'cookie')
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload, replace: vi.fn() })
    mount('/dashboard')
    fireEvent.click(await screen.findByRole('button', { name: 'تسجيل الخروج' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    for (const path of ['/api/auth/token/refresh/', '/api/auth/logout/']) {
      expect(authApps.get(path), path).toEqual({ app: 'student', credentials: 'include' })
      expect(JSON.parse(calls.find((c) => c.url === path)!.body), path).toEqual({})
    }
    expect(auths.get('/api/auth/logout/')).toBe('Bearer new-access')
    expect(localStorage.getItem('authSession')).toBeNull()
  })

  it('a tab loaded in the background still polls and reloads once the service is back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    status = paused
    const { reload, store } = mount('/', { hidden: true })
    expect(store.getState().api.config.focused).toBe(false)
    await screen.findByRole('heading', { name: 'الخدمة متوقفة مؤقتًا' })
    status = { status: 200, body: { suspended: false } }
    await act(async () => { await vi.advanceTimersByTimeAsync(STATUS_POLL_MS + 1000) })
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it('polls every minute and reloads once the service is back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    status = paused
    const { reload } = mount('/')
    await screen.findByRole('heading', { name: 'الخدمة متوقفة مؤقتًا' })
    const polls = () => calls.filter((c) => c.url === '/api/status/').length
    const first = polls()
    await act(async () => { await vi.advanceTimersByTimeAsync(STATUS_POLL_MS - 1000) })
    expect(polls()).toBe(first) // no more than one request a minute
    status = { status: 200, body: { suspended: false } }
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(polls()).toBe(first + 1)
  })

  it('never reloads in a loop: a "back" answer within a minute of the last reload waits for the next poll', async () => {
    sessionStorage.setItem('pausedReloadAt', String(Date.now())) // this tab just reloaded
    vi.useFakeTimers({ shouldAdvanceTime: true })
    status = paused
    const { reload, store } = mount('/')
    await screen.findByRole('heading', { name: 'الخدمة متوقفة مؤقتًا' })
    status = { status: 200, body: { suspended: false } } // a server that answers inconsistently
    await act(async () => { await store.dispatch(statusApi.endpoints.serviceStatus.initiate(undefined, { forceRefetch: true })) })
    expect(store.getState().suspension.resumeSignals).toBe(1)
    expect(reload).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'الخدمة متوقفة مؤقتًا' })).toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(STATUS_POLL_MS + 1000) })
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('isOpenPath', () => {
  it('the legal pages only', () => {
    expect(isOpenPath('/terms')).toBe(true)
    expect(isOpenPath('/terms/')).toBe(true)
    expect(isOpenPath('/privacy')).toBe(true)
    expect(isOpenPath('/return-policy')).toBe(true)
    expect(isOpenPath('/')).toBe(false)
    expect(isOpenPath('/login')).toBe(false)
    expect(isOpenPath('/terms-x')).toBe(false)
  })
})
