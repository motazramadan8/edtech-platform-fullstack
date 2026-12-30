import { afterEach, describe, expect, it, vi } from 'vitest'
import { EarlyTicket } from './earlyTicket'

const ready = { status: 'READY', embed_url: 'https://player.test/p' }

describe('EarlyTicket', () => {
  afterEach(() => vi.useRealTimers())

  it('hands the address out once, for its own lecture', async () => {
    const e = new EarlyTicket()
    e.ask(1, 6, async () => ready)
    expect(await e.take(1, 6)).toEqual(ready)
    expect(await e.take(1, 6)).toBeNull() // a renewal or a retry asks anew
    e.ask(1, 7, async () => ready)
    expect(await e.take(1, 8)).toBeNull()
  })

  it('asks nothing when the player was first, nor twice; back on an earlier lecture it asks again', async () => {
    const request = vi.fn(async () => ready)
    const e = new EarlyTicket()
    expect(await e.take(1, 6)).toBeNull()
    e.ask(1, 6, request) // the feature list came after the lecture
    expect(request).not.toHaveBeenCalled()
    expect(await e.take(1, 6)).toBeNull()
    e.ask(1, 7, request)
    e.ask(1, 7, request)
    expect(request).toHaveBeenCalledTimes(1)
    expect(await e.take(1, 7)).toEqual(ready)
    e.ask(1, 6, request)
    expect(await e.take(1, 6)).toEqual(ready)
  })

  it('gives nothing for a refusal, a video that is not ready, or an old address', async () => {
    vi.useFakeTimers()
    let e = new EarlyTicket()
    e.ask(1, 6, async () => { throw new Error('404') })
    expect(await e.take(1, 6)).toBeNull()
    e = new EarlyTicket()
    e.ask(1, 6, async () => ({ status: 'PROCESSING' }))
    expect(await e.take(1, 6)).toBeNull()
    e = new EarlyTicket()
    e.ask(1, 6, async () => ready)
    vi.advanceTimersByTime(61_000)
    expect(await e.take(1, 6)).toBeNull()
  })
})
