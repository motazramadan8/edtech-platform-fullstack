/**
 * GET /api/client-config/ never hangs (docs/design/redesign.md §6.2): 10 s per try, one retry, then an error, so
 * the ui_v2 switch falls back to v1 and the flags to their registry defaults. A real store and the real base
 * query; only fetch is replaced, and the clock is fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureStore } from '@reduxjs/toolkit'
import { baseApi } from './baseApi'
import { CONFIG_TIMEOUT_MS, configApi } from './configApi'
import { isFlagOn } from '@/lib/flags'
import { liveVersion } from '@/lib/uiVersion'

vi.mock('@/store', () => ({}))

type Answer = 'hang' | 'fail' | Record<string, unknown>
let answers: Answer[] = []
const calls: string[] = []

function fakeFetch(input: RequestInfo | URL, init?: RequestInit) {
  const req = input instanceof Request ? input : new Request(input, init)
  calls.push(req.url)
  const answer = answers.shift() ?? 'hang'
  if (answer === 'fail') return Promise.resolve(new Response('{}', { status: 503, headers: { 'Content-Type': 'application/json' } }))
  if (answer === 'hang') {
    return new Promise<Response>((_, reject) => {
      const abort = () => reject(new DOMException('The operation was aborted.', 'AbortError'))
      if (req.signal.aborted) abort()
      req.signal.addEventListener('abort', abort)
    })
  }
  return Promise.resolve(new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } }))
}

const makeStore = () => configureStore({
  reducer: { [baseApi.reducerPath]: baseApi.reducer, auth: () => ({ token: null }) },
  middleware: (gdm) => gdm().concat(baseApi.middleware),
})

/** Starts the config query and returns a reader for its state. */
function start() {
  const store = makeStore()
  const sub = store.dispatch(configApi.endpoints.clientConfig.initiate())
  const state = () => configApi.endpoints.clientConfig.select()(store.getState())
  return { state, done: () => sub.unwrap().catch(() => undefined), unsubscribe: () => sub.unsubscribe() }
}

const CONFIG = { slug: 'fixture', brand_name: 'Fixture', legal_name: 'Fixture', currency: 'EGP', phone_country: 'EG', flags: { ui_v2: true } }

beforeEach(() => {
  answers = []
  calls.length = 0
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('client config: timeout and one retry', () => {
  it('a hung first try times out after 10 s, and the retry that answers wins', async () => {
    answers = ['hang', CONFIG]
    const q = start()
    await vi.advanceTimersByTimeAsync(CONFIG_TIMEOUT_MS - 100)
    expect(calls).toHaveLength(1)
    expect(liveVersion(q.state())).toBe('loading')
    await vi.advanceTimersByTimeAsync(200)
    await q.done()
    expect(calls).toHaveLength(2)
    expect(calls[1]).toMatch(/\/api\/client-config\/$/)
    expect(q.state().isSuccess).toBe(true)
    expect(liveVersion({ ...q.state(), flags: q.state().data?.flags })).toBe('v2')
    q.unsubscribe()
  })

  it('two hung tries end in an error after 20 s: v1, and the protection flags keep their safe defaults', async () => {
    answers = ['hang', 'hang']
    const q = start()
    await vi.advanceTimersByTimeAsync(2 * CONFIG_TIMEOUT_MS + 100)
    await q.done()
    expect(calls).toHaveLength(2)
    expect(q.state().isError).toBe(true)
    expect(liveVersion(q.state())).toBe('v1')
    expect(isFlagOn(q.state().data?.flags, 'ui_v2')).toBe(false)
    expect(isFlagOn(q.state().data?.flags, 'content_protection')).toBe(true)
    expect(isFlagOn(q.state().data?.flags, 'block_devtools')).toBe(true)
    q.unsubscribe()
  })

  it('a server error is retried once too, then falls back', async () => {
    answers = ['fail', 'fail']
    const q = start()
    await vi.advanceTimersByTimeAsync(10)
    await q.done()
    expect(calls).toHaveLength(2)
    expect(liveVersion(q.state())).toBe('v1')
    q.unsubscribe()
  })

  it('an answer on the first try makes one request and parses the flags as before', async () => {
    answers = [{ ...CONFIG, flags: { ui_v2: false, content_protection: false } }]
    const q = start()
    await vi.advanceTimersByTimeAsync(10)
    await q.done()
    expect(calls).toHaveLength(1)
    expect(liveVersion({ ...q.state(), flags: q.state().data?.flags })).toBe('v1')
    expect(isFlagOn(q.state().data?.flags, 'content_protection')).toBe(false)
    q.unsubscribe()
  })
})
