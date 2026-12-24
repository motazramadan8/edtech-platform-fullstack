import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getTracker, initTracker, stopTracker } from './tracker'

const sizes = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string).events.length)

describe('behaviour tracker flush', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers()
    fetchMock = vi.fn().mockResolvedValue({ status: 200 })
    vi.stubGlobal('fetch', fetchMock)
    initTracker({ apiUrl: '', getToken: () => 'token' })
  })

  afterEach(() => {
    stopTracker()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  // The tracker itself queues session_start and page_view on start.
  const fill = (n: number) => { for (let i = 0; i < n; i++) getTracker()!.push('scroll', { y: i }) }

  it('sends a long queue in batches the server accepts, losing nothing', async () => {
    fill(448)
    await vi.advanceTimersByTimeAsync(10000)
    expect(sizes(fetchMock)).toEqual([200, 200, 50])
  })

  it.each([401, 429, 500])('keeps the events after a %i and sends them next time', async (status) => {
    fetchMock.mockResolvedValueOnce({ status: 200 }).mockResolvedValueOnce({ status })
    fill(248)
    await vi.advanceTimersByTimeAsync(10000)
    expect(sizes(fetchMock)).toEqual([200, 50])
    await vi.advanceTimersByTimeAsync(10000)
    expect(sizes(fetchMock)).toEqual([200, 50, 50])
  })

  it('does not resend a batch the server calls invalid', async () => {
    fetchMock.mockResolvedValueOnce({ status: 400 })
    fill(8)
    await vi.advanceTimersByTimeAsync(20000)
    expect(sizes(fetchMock)).toEqual([10])
  })
})
