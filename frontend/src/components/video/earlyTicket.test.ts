import { afterEach, describe, expect, it, vi } from 'vitest'
import { EarlyTicket } from './earlyTicket'

const ready = { status: 'READY', embed_url: 'https://player.test/p' }

describe('EarlyTicket', () => {
  afterEach(() => vi.useRealTimers())

  it('hands the address out once, for its own lecture', async () => {
    const e = new EarlyTicket()
    e.ask(1, 6, Promise.resolve(ready))
    expect(await e.take(1, 6)).toEqual(ready)
    expect(await e.take(1, 6)).toBeNull() // a renewal asks anew
    e.ask(1, 6, Promise.resolve(ready))
    expect(await e.take(1, 7)).toBeNull()
  })

  it('gives nothing for a refusal, a video that is not ready, or an old address', async () => {
    vi.useFakeTimers()
    const e = new EarlyTicket()
    e.ask(1, 6, Promise.reject(new Error('404')))
    expect(await e.take(1, 6)).toBeNull()
    e.ask(1, 6, Promise.resolve({ status: 'PROCESSING' }))
    expect(await e.take(1, 6)).toBeNull()
    e.ask(1, 6, Promise.resolve(ready))
    vi.advanceTimersByTime(61_000)
    expect(await e.take(1, 6)).toBeNull()
  })
})
