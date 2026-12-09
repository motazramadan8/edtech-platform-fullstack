/**
 * Service paused: any 403 `service_suspended` (and only that one) turns the paused page on; /api/status/ turns it
 * on, and a later `false` asks for a reload instead of turning it off in place. A real store and the real base
 * query; only fetch is replaced.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureStore } from '@reduxjs/toolkit'
import { baseApi } from '@/services/baseApi'
import { statusApi } from '@/services/statusApi'
import { isServiceSuspendedError, serviceSuspended } from '@/lib/suspension'
import suspensionReducer from './suspensionSlice'

vi.mock('@/store', () => ({}))

const probeApi = baseApi.injectEndpoints({
  endpoints: (b) => ({ suspensionProbe: b.query<unknown, string>({ query: (url) => url }) }),
})

let answer: { status: number; body: unknown } = { status: 200, body: {} }
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const makeStore = () => configureStore({
  reducer: { [baseApi.reducerPath]: baseApi.reducer, auth: () => ({ token: null }), suspension: suspensionReducer },
  middleware: (gdm) => gdm().concat(baseApi.middleware),
})

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => json(answer.status, answer.body)))
})
afterEach(() => vi.unstubAllGlobals())

describe('isServiceSuspendedError', () => {
  it('is only a 403 with the service_suspended code', () => {
    expect(isServiceSuspendedError({ status: 403, data: { detail: 'x', code: 'service_suspended' } })).toBe(true)
    expect(isServiceSuspendedError({ status: 403, data: { code: 'no_role' } })).toBe(false)
    expect(isServiceSuspendedError({ status: 403, data: 'service_suspended' })).toBe(false)
    expect(isServiceSuspendedError({ status: 503, data: { code: 'service_suspended' } })).toBe(false)
    expect(isServiceSuspendedError(undefined)).toBe(false)
  })
})

describe('baseApi', () => {
  it('a 403 service_suspended on any call turns the paused page on', async () => {
    const store = makeStore()
    answer = { status: 403, body: { detail: 'paused', code: 'service_suspended' } }
    const result = await store.dispatch(probeApi.endpoints.suspensionProbe.initiate('/api/courses/'))
    expect(result.error).toMatchObject({ status: 403 }) // the caller still gets the error
    expect(store.getState().suspension.suspended).toBe(true)
  })

  it('another 403 (no_role) does not', async () => {
    const store = makeStore()
    answer = { status: 403, body: { detail: 'no role', code: 'no_role' } }
    await store.dispatch(probeApi.endpoints.suspensionProbe.initiate('/api/courses/'))
    expect(store.getState().suspension.suspended).toBe(false)
  })
})

describe('suspensionSlice', () => {
  it('the status answer turns it on; a later false asks for a reload and keeps the page', async () => {
    const store = makeStore()
    answer = { status: 200, body: { suspended: true } }
    await store.dispatch(statusApi.endpoints.serviceStatus.initiate(undefined, { forceRefetch: true }))
    expect(store.getState().suspension).toEqual({ suspended: true, resumeSignals: 0 })
    answer = { status: 200, body: { suspended: false } }
    await store.dispatch(statusApi.endpoints.serviceStatus.initiate(undefined, { forceRefetch: true }))
    await store.dispatch(statusApi.endpoints.serviceStatus.initiate(undefined, { forceRefetch: true }))
    expect(store.getState().suspension).toEqual({ suspended: true, resumeSignals: 2 })
  })

  it('a false answer while not paused changes nothing; a failed status changes nothing', async () => {
    const store = makeStore()
    answer = { status: 200, body: { suspended: false } }
    await store.dispatch(statusApi.endpoints.serviceStatus.initiate(undefined, { forceRefetch: true }))
    answer = { status: 500, body: {} }
    await store.dispatch(statusApi.endpoints.serviceStatus.initiate(undefined, { forceRefetch: true }))
    expect(store.getState().suspension).toEqual({ suspended: false, resumeSignals: 0 })
  })

  it('survives an API cache reset (the language toggle)', () => {
    const store = makeStore()
    store.dispatch(serviceSuspended())
    store.dispatch(baseApi.util.resetApiState())
    expect(store.getState().suspension.suspended).toBe(true)
  })
})
