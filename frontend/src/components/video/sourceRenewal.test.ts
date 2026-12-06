import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RENEW_AFTER_MS, RETRY_AFTER_MS, createSourceRenewal, type SignedSource } from './sourceRenewal'

/* SEC-7: signed video URLs live one hour. The player renews them at 50 minutes, and once when a media request is
   refused; a renewed source that fails again before it plays shows the player's usual error. */

const fresh = (n: number): SignedSource => ({ hls: `https://api.example.test/api/courses/hls/t${n}/master.m3u8`, url: null })

describe('createSourceRenewal', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('renews 50 minutes after the URLs were issued, then every 50 minutes, ten minutes before the hour', async () => {
    expect(RENEW_AFTER_MS).toBe(50 * 60 * 1000)
    let n = 0
    const fetchSource = vi.fn(async () => fresh(++n))
    const apply = vi.fn(() => true)
    const r = createSourceRenewal({ fetchSource, apply })
    r.start()
    await vi.advanceTimersByTimeAsync(RENEW_AFTER_MS - 1)
    expect(fetchSource).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchSource).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenLastCalledWith(fresh(1))
    await vi.advanceTimersByTimeAsync(RENEW_AFTER_MS)
    expect(fetchSource).toHaveBeenCalledTimes(2)
    expect(apply).toHaveBeenLastCalledWith(fresh(2))
    r.stop()
    await vi.advanceTimersByTimeAsync(RENEW_AFTER_MS * 3)
    expect(fetchSource).toHaveBeenCalledTimes(2)
  })

  it('a timed renewal that fails is tried again a minute later', async () => {
    const fetchSource = vi.fn<() => Promise<SignedSource | null>>()
      .mockRejectedValueOnce(new Error('offline')).mockResolvedValue(fresh(1))
    const apply = vi.fn(() => true)
    const r = createSourceRenewal({ fetchSource, apply })
    r.start()
    await vi.advanceTimersByTimeAsync(RENEW_AFTER_MS)
    expect(apply).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS)
    expect(apply).toHaveBeenCalledWith(fresh(1))
    r.stop()
  })

  it('a refused media request renews once; a second refusal before playback resumes gives up', async () => {
    let n = 0
    const fetchSource = vi.fn(async () => fresh(++n))
    const apply = vi.fn(() => true)
    const r = createSourceRenewal({ fetchSource, apply })
    r.start()
    await expect(r.onFailure()).resolves.toBe(true)
    expect(apply).toHaveBeenCalledWith(fresh(1))
    await expect(r.onFailure()).resolves.toBe(false) // retry once only
    expect(fetchSource).toHaveBeenCalledTimes(1)
    r.recovered() // the renewed source played: a later refusal may renew again
    await expect(r.onFailure()).resolves.toBe(true)
    expect(fetchSource).toHaveBeenCalledTimes(2)
    r.stop()
  })

  it('a renewal the server refuses (access lost) or the player cannot use is a failure', async () => {
    const refused = createSourceRenewal({ fetchSource: async () => { throw new Error('403') }, apply: () => true })
    await expect(refused.onFailure()).resolves.toBe(false)
    const empty = createSourceRenewal({ fetchSource: async () => ({ hls: null, url: null }), apply: () => true })
    await expect(empty.onFailure()).resolves.toBe(false)
    const unusable = createSourceRenewal({ fetchSource: async () => fresh(1), apply: () => false })
    await expect(unusable.onFailure()).resolves.toBe(false)
  })

  it('a refusal while a timed renewal is in flight waits for it instead of asking twice', async () => {
    let resolve!: (s: SignedSource) => void
    const fetchSource = vi.fn(() => new Promise<SignedSource>((res) => { resolve = res }))
    const apply = vi.fn(() => true)
    const r = createSourceRenewal({ fetchSource, apply })
    r.start()
    await vi.advanceTimersByTimeAsync(RENEW_AFTER_MS)
    const failure = r.onFailure()
    resolve(fresh(1))
    await expect(failure).resolves.toBe(true)
    expect(fetchSource).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledTimes(1)
    r.stop()
  })
})
