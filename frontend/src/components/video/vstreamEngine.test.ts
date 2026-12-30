import { afterEach, describe, expect, it, vi } from 'vitest'
import { vstreamEngine, type VStreamTicket } from './vstreamEngine'

const ORIGIN = 'https://player.test'
const ticket = (token: string, inMs = 3_600_000): VStreamTicket =>
  ({ status: 'READY', embed_url: `${ORIGIN}/player/v1?token=${token}`, token_expires_at: new Date(Date.now() + inMs).toISOString() })

async function start(fetchTicket: () => Promise<VStreamTicket>) {
  const host = document.body.appendChild(document.createElement('div'))
  const emit = vi.fn()
  const engine = vstreamEngine(host, fetchTicket, emit)
  await vi.advanceTimersByTimeAsync(0)
  const frame = () => host.querySelector('iframe')!
  const say = (data: object, origin = ORIGIN) =>
    window.dispatchEvent(new MessageEvent('message', { data, origin, source: frame().contentWindow }))
  return { host, emit, engine, frame, say }
}
const player = (data: object) => ({ source: 'vstream-player', version: 1, ...data })

describe('vstreamEngine', () => {
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = '' })

  it('shows the signed player and follows only its own messages', async () => {
    vi.useFakeTimers()
    const { emit, frame, say, engine, host } = await start(async () => ticket('a'))
    expect(frame().src).toBe(`${ORIGIN}/player/v1?token=a`)
    emit.mockClear()
    say(player({ type: 'timeupdate', currentTime: 5 }), 'https://evil.test')
    say({ type: 'timeupdate', currentTime: 5 })
    expect(emit).not.toHaveBeenCalled()
    say(player({ type: 'timeupdate', currentTime: 12, duration: 600 }))
    expect(emit).toHaveBeenLastCalledWith({ current: 12, duration: 600 })
    say(player({ type: 'play' }))
    expect(emit).toHaveBeenLastCalledWith({ playing: true })
    engine.destroy()
    expect(host.querySelector('iframe')).toBeNull()
  })

  it('renews before the token ends and goes on from the same second', async () => {
    vi.useFakeTimers()
    const fetchTicket = vi.fn().mockResolvedValueOnce(ticket('a', 100_000)).mockResolvedValue(ticket('b'))
    const { frame, say, engine } = await start(fetchTicket)
    say(player({ type: 'timeupdate', currentTime: 42.7 }))
    await vi.advanceTimersByTimeAsync(80_000)
    expect(fetchTicket).toHaveBeenCalledTimes(2)
    expect(frame().src).toBe(`${ORIGIN}/player/v1?token=b&t=42`)
    engine.destroy()
  })

  it('says so while the video is not ready', async () => {
    vi.useFakeTimers()
    const { emit, host } = await start(async () => ({ status: 'PROCESSING' }))
    expect(emit).toHaveBeenCalledWith({ error: 'preparing' })
    expect(host.querySelector('iframe')).toBeNull()
  })
})
