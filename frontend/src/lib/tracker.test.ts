import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getTracker, initTracker, stopTracker } from './tracker'

type Sent = { session_id: string; events: { event_id: string; event_type: string; metadata: { y?: number } }[] }
const jwt = (id: number) => `h.${btoa(JSON.stringify({ user_id: String(id) }))}.s`
const KEY = 'behaviourQueue:7'
const ok = { ok: true, status: 201 }
const no = (status: number) => ({ ok: false, status })

describe('behaviour tracker: events are not lost', () => {
  let fetchMock: ReturnType<typeof vi.fn>
  let token: string | null

  const bodies = () => fetchMock.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string) as Sent)
  const sizes = () => bodies().map((b) => b.events.length)
  const kept = () => JSON.parse(localStorage.getItem(KEY) ?? '[]') as { session: string; event: Sent['events'][number] }[]
  const start = (userId: number | undefined = 7) => initTracker({ apiUrl: '', getToken: () => token, userId, idleThreshold: 9999 })
  // The tracker itself queues session_start and page_view on start.
  const fill = (n: number, from = 0) => { for (let i = 0; i < n; i++) getTracker()!.push('scroll', { y: from + i }) }
  const tick = () => vi.advanceTimersByTimeAsync(10000)
  const leave = () => window.dispatchEvent(new Event('pagehide'))
  /** The y of every scroll event the server accepted, by the given verdict per call. */
  const scrolls = (b: Sent[]) => b.flatMap((x) => x.events).filter((e) => e.event_type === 'scroll').map((e) => e.metadata.y)

  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    token = jwt(7)
    fetchMock = vi.fn().mockResolvedValue(ok)
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    stopTracker()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('sends a long queue in batches the server accepts', async () => {
    start(); fill(448)
    await tick()
    expect(sizes()).toEqual([200, 200, 50])
  })

  it.each([401, 403, 404, 429, 500])('keeps the events after a %i and sends them next time', async (status) => {
    fetchMock.mockResolvedValueOnce(ok).mockResolvedValueOnce(no(status))
    start(); fill(248)
    await tick()
    expect(sizes()).toEqual([200, 50])
    await tick()
    expect(sizes()).toEqual([200, 50, 50])
    expect(bodies()[2]).toEqual(bodies()[1])
  })

  it('keeps the events when offline', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'))
    start(); fill(8)
    await tick(); await tick()
    expect(sizes()).toEqual([10, 10])
  })

  it('drops only the event the server refuses (400), and says so', async () => {
    const accepted: Sent[] = []
    fetchMock.mockImplementation((_u: string, init: RequestInit) => {
      const b = JSON.parse(init.body as string) as Sent
      if (b.events.some((e) => e.metadata.y === 77)) return Promise.resolve(no(400))
      accepted.push(b)
      return Promise.resolve(ok)
    })
    start(); fill(198)
    await tick()
    expect(scrolls(accepted)).toEqual(Array.from({ length: 198 }, (_, i) => i).filter((y) => y !== 77))
    expect(console.warn).toHaveBeenCalledTimes(1)
    const calls = fetchMock.mock.calls.length
    await tick()
    expect(fetchMock.mock.calls.length).toBe(calls) // not tried again
  })

  it('a session the server refuses is one answer for the whole batch: the events go under a new session', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400, json: () => Promise.resolve({ detail: 'invalid session' }) })
    start(); fill(98)
    await tick()
    expect(sizes()).toEqual([100]) // not halved
    fill(3, 500)
    await tick()
    expect(sizes()).toEqual([100, 103])
    expect(bodies()[1].session_id).not.toBe(bodies()[0].session_id)
    expect(bodies()[1].events.slice(0, 100)).toEqual(bodies()[0].events)
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('splits a batch that is too large (413) and never drops a single event for it', async () => {
    fetchMock.mockImplementation((_u: string, init: RequestInit) =>
      Promise.resolve((JSON.parse(init.body as string) as Sent).events.length > 50 ? no(413) : ok))
    start(); fill(198)
    await tick()
    expect(sizes().filter((n) => n <= 50).reduce((a, b) => a + b, 0)).toBe(200)
    fetchMock.mockResolvedValue(no(413))
    fill(1)
    await tick(); await tick()
    expect(sizes().slice(-2)).toEqual([1, 1])
  })

  it('never runs two flushes at once', async () => {
    let answer: (v: unknown) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise((r) => { answer = r }))
    start(); fill(8)
    await tick(); fill(5, 100); await tick()
    expect(sizes()).toEqual([10])
    answer(ok)
    await tick()
    expect(sizes()).toEqual([10, 5])
  })

  it('gives every event its own id, and the same one when it is sent again', async () => {
    fetchMock.mockResolvedValueOnce(no(500))
    start(); fill(8)
    await tick(); await tick()
    const [first, again] = bodies().map((b) => b.events.map((e) => e.event_id))
    expect(new Set(first).size).toBe(10)
    expect(first[0]).toMatch(/^[0-9a-f]{32}$/)
    expect(again).toEqual(first)
  })

  it('on leaving: everything is kept before the last request, for a page that never sees its answer', () => {
    let keptAtSend = -1
    fetchMock.mockImplementation(() => { keptAtSend = kept().length; return new Promise(() => {}) })
    start(); fill(48)
    leave()
    expect(sizes()).toEqual([51])
    expect(keptAtSend).toBe(51)
    expect(kept().map((q) => q.event.event_id)).toEqual(bodies()[0].events.map((e) => e.event_id))
  })

  it('on leaving: one last request with the newest events, the rest is sent on the next visit', async () => {
    start(); fill(498)
    const session = getTracker()!['sessionId']
    leave()
    expect(sizes()).toEqual([200])
    expect((fetchMock.mock.calls[0][1] as RequestInit).keepalive).toBe(true)
    expect(bodies()[0].events.at(-1)!.event_type).toBe('session_end')
    expect(kept()).toHaveLength(501)
    await vi.advanceTimersByTimeAsync(0) // the page is still there and sees that it arrived
    expect(kept()).toHaveLength(301)

    stopTracker(); fetchMock.mockClear()
    start()
    expect(localStorage.getItem(KEY)).toBeNull()
    await tick()
    const old = bodies().filter((b) => b.session_id === session)
    expect(old.flatMap((b) => b.events)).toHaveLength(301) // under the session they were recorded in
    expect(bodies().filter((b) => b.session_id !== session).flatMap((b) => b.events)).toHaveLength(2)
  })

  it('on leaving: events of a request still in flight are kept, and not queued a second time', async () => {
    let answer: (v: unknown) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise((r) => { answer = r })).mockResolvedValue(no(500))
    start(); fill(8)
    await tick()
    leave()
    await vi.advanceTimersByTimeAsync(0)
    expect(kept()).toHaveLength(11) // 10 in flight + session_end: the last request failed too
    answer(no(500))
    await vi.advanceTimersByTimeAsync(0)
    expect(getTracker()!['queue']).toHaveLength(0)
    expect(kept()).toHaveLength(11)
  })

  it('on leaving: the last request stays below what browsers allow', async () => {
    start()
    for (let i = 0; i < 150; i++) getTracker()!.push('click', { text: 'ض'.repeat(400), y: i })
    leave()
    expect(new TextEncoder().encode((fetchMock.mock.calls[0][1] as RequestInit).body as string).length).toBeLessThan(64 * 1024)
    await vi.advanceTimersByTimeAsync(0)
    expect(sizes()[0] + kept().length).toBe(153)
  })

  it('a page the browser had only frozen goes on with what it kept', async () => {
    start(); fill(298)
    leave()
    expect(kept().length).toBeGreaterThan(0)
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    expect(localStorage.getItem(KEY)).toBeNull()
    await tick()
    expect(new Set(bodies().flatMap((b) => b.events).map((e) => e.event_id)).size).toBe(301) // sent twice at most, stored once
  })

  it('on a shared computer nothing is sent as the next student', async () => {
    start(); fill(8)
    token = jwt(8) // the next student's token is in place before the first one's tracker stops
    stopTracker()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(kept()).toHaveLength(10)

    start(8)
    await tick()
    expect(bodies().flatMap((b) => b.events)).toHaveLength(2) // only their own
    expect(kept()).toHaveLength(10)
  })

  it('signing out without a token keeps the events for this student', async () => {
    start(); fill(8)
    token = null
    stopTracker()
    await vi.advanceTimersByTimeAsync(0)
    expect(kept()).toHaveLength(10)
  })

  it('a full browser storage gives up scroll events first', () => {
    const real = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (v.length > 2000) throw new DOMException('full', 'QuotaExceededError')
      real.call(this, k, v)
    })
    token = null
    start(); fill(300)
    getTracker()!.push('copy_text', {})
    leave()
    expect(kept().map((q) => q.event.event_type)).toEqual(['session_start', 'page_view', 'copy_text', 'session_end'])
    expect(console.warn).toHaveBeenCalled()
  })

  it('damaged or blocked storage changes nothing for the student', async () => {
    localStorage.setItem(KEY, '{broken')
    start()
    await tick()
    expect(sizes()).toEqual([2])
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    fill(300)
    expect(leave).not.toThrow()
  })
})
