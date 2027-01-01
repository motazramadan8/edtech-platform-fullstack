import { configureStore } from '@reduxjs/toolkit'
import { act, renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { Provider } from 'react-redux'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/* This browser as a device of the account: what is sent when, and what the student reads when it was refused or signed out. */
const redirect = vi.hoisted(() => vi.fn())
vi.mock('@/lib/session', async (load) => ({ ...(await load<object>()), hardRedirectToLogin: redirect }))

const { default: i18n } = await import('@/i18n')
const { baseApi } = await import('@/services/baseApi')
const { authApi } = await import('@/services/authApi')
const { default: authReducer, setCredentials } = await import('@/features/auth/authSlice')
const { storeRefresh, storedRefresh } = await import('./authSession')
const { clearLocalSession } = await import('./session')
const { useLoginForm } = await import('@/hooks/useLoginForm')

const ID = /^[0-9a-f]{32}$/
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const newStore = () => configureStore({
  reducer: { auth: authReducer, [baseApi.reducerPath]: baseApi.reducer }, middleware: (d) => d().concat(baseApi.middleware),
})
let features: () => Response
let answers: Record<string, () => Response>
let sent: { path: string; body: Record<string, unknown> | null }[]
const bodies = (path: string) => sent.filter((s) => s.path === path).map((s) => s.body)
const LOGIN = '/api/auth/login/', REFRESH = '/api/auth/token/refresh/', ME = '/api/auth/me/'

beforeEach(async () => {
  localStorage.clear()
  redirect.mockReset()
  await i18n.changeLanguage('ar')
  sent = []
  features = () => json(200, ['device_limit'])
  answers = { [LOGIN]: () => json(200, { access: 'a1', refresh: 'r1' }), [ME]: () => json(401, {}) }
  vi.stubGlobal('fetch', vi.fn(async (r: Request) => {
    const path = new URL(r.url).pathname
    sent.push({ path, body: r.method === 'POST' ? await r.clone().json() : null })
    return path === '/api/features/' ? features() : answers[path]()
  }))
})
afterEach(async () => { vi.unstubAllGlobals(); localStorage.clear(); await new Promise((r) => setTimeout(r, 1)) })

const login = (store = newStore()) => store.dispatch(authApi.endpoints.login.initiate({ phone_number: '01000000001', password: 'pw' }))

describe('signing in', () => {
  it.each([
    ['off', () => json(200, ['exams'])],
    ['not known (the list did not load)', () => json(500, {})],
  ])('feature %s: the request is as it always was and no id is made', async (_n, list) => {
    features = list
    await login()
    expect(bodies(LOGIN)).toEqual([{ phone_number: '01000000001', password: 'pw' }])
    expect(localStorage.getItem('deviceId')).toBeNull()
  })

  it('on: one random id per browser, kept after signing out, with the kind of device', async () => {
    await login()
    clearLocalSession()
    await login()
    const [first, second] = bodies(LOGIN)
    expect(first).toEqual({ phone_number: '01000000001', password: 'pw', device_id: expect.stringMatching(ID), device_kind: expect.stringMatching(/^(phone|tablet|laptop)$/) })
    expect(second).toEqual(first)
    localStorage.clear()
    await login()
    expect(bodies(LOGIN)[2]?.device_id).not.toBe(first?.device_id)
  })
})

describe('renewing the token', () => {
  const run = async () => {
    const store = newStore()
    store.dispatch(setCredentials({ token: 'a0' }))
    await store.dispatch(authApi.endpoints.me.initiate(undefined, { forceRefetch: true }))
    await new Promise((r) => setTimeout(r, 1))
    return store
  }

  it('sends no id until the server asks for it, then sends it at the next one', async () => {
    storeRefresh({ refresh: 'r1' })
    answers[REFRESH] = () => json(200, { access: 'a2', refresh: 'r2', device_id_wanted: true })
    await run()
    expect(bodies(REFRESH)).toEqual([{ refresh: 'r1' }])
    answers[REFRESH] = () => json(200, { access: 'a3', refresh: 'r3' })
    await run()
    expect(bodies(REFRESH)[1]).toMatchObject({ refresh: 'r2', device_id: expect.stringMatching(ID) })
    expect(storedRefresh()).toBe('r3')
  })

  it.each(['replaced', 'removed'] as const)('a device that was %s: signed out, and the sign-in page says why, once', async (reason) => {
    storeRefresh({ refresh: 'r1' })
    answers[REFRESH] = () => json(401, { detail: 'x', code: 'device_signed_out', reason })
    const store = await run()
    expect(store.getState().auth.token).toBeFalsy()
    expect(storedRefresh()).toBeNull()
    expect(redirect).toHaveBeenCalledTimes(1)
    expect(form().result.current.signedOut).toBe(reason)
    expect(form().result.current.signedOut).toBeNull()
  })

  it('an ordinary end of the session leaves no such notice', async () => {
    storeRefresh({ refresh: 'r1' })
    answers[REFRESH] = () => json(401, { detail: 'x', code: 'token_not_valid' })
    await run()
    expect(redirect).toHaveBeenCalledTimes(1)
    expect(form().result.current.signedOut).toBeNull()
  })

  it('another tab signed in again meanwhile: its session is used, nobody is signed out', async () => {
    storeRefresh({ refresh: 'new' })
    let renewed = false
    answers[REFRESH] = () => { renewed = true; return json(200, { access: 'a9', refresh: 'r9' }) }
    answers[ME] = () => (renewed ? json(200, { id: 1 }) : json(401, { code: 'device_signed_out', reason: 'replaced' }))
    const store = await run()
    expect(store.getState().auth.token).toBe('a9')
    expect(redirect).not.toHaveBeenCalled()
  })
})

function form() {
  const store = newStore()
  return renderHook(() => useLoginForm(), {
    wrapper: ({ children }: { children: ReactNode }) => createElement(Provider, { store, children: createElement(MemoryRouter, null, children) }),
  })
}

describe('a sign-in over the limit', () => {
  it.each([
    ['ar', 'device_limit', 'الحساب ده مفتوح على أقصى عدد أجهزة. كلّم المدرس علشان يشيل جهاز قديم.'],
    ['en', 'device_limit', 'This account is already open on the maximum number of devices. Ask your teacher to remove an old one.'],
    ['ar', 'device_limit_exam', 'الحساب ده مفتوح على أقصى عدد أجهزة، وفيه امتحان شغال دلوقتي. جرّب تاني بعد ما الامتحان يخلص.'],
  ])('%s, %s: the form says so in the language of the page', async (language, code, text) => {
    await i18n.changeLanguage(language)
    answers[LOGIN] = () => json(403, { detail: 'server text', code })
    const { result } = form()
    act(() => { result.current.setPhone('01000000001'); result.current.setPassword('pw') })
    await act(() => result.current.handleSubmit({ preventDefault: () => {} } as React.FormEvent))
    await waitFor(() => expect(result.current.fieldError).toBe(text))
    expect(storedRefresh()).toBeNull()
  })

  it('the text of a device that was replaced', () => {
    expect(i18n.t('auth.device.replaced')).toBe('اتعمل تسجيل خروج من الجهاز ده لأن الحساب اتفتح على جهاز جديد.')
  })
})
