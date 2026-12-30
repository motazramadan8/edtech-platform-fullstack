import { afterEach, describe, expect, it, vi } from 'vitest'
import { contrast } from '../../../../clients/brand-colors'
import { vstreamEngine, type VStreamTicket } from './vstreamEngine'

const ORIGIN = 'https://player.test'
const ticket = (token: string, inMs = 3_600_000): VStreamTicket =>
  ({ status: 'READY', embed_url: `${ORIGIN}/player/v1?token=${token}`, token_expires_at: new Date(Date.now() + inMs).toISOString() })

async function start(fetchTicket: () => Promise<VStreamTicket>) {
  const host = document.body.appendChild(document.createElement('div'))
  const emit = vi.fn()
  const engine = vstreamEngine(host, fetchTicket, emit, 'Lecture video')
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
    expect(frame().allow).toContain("picture-in-picture 'none'")
    frame().dispatchEvent(new Event('load')) // a frame the browser refused also fires this
    expect(emit).not.toHaveBeenCalledWith(expect.objectContaining({ ready: true }))
    emit.mockClear()
    say(player({ event: 'timeupdate', currentTime: 5 }), 'https://evil.test')
    say({ event: 'timeupdate', currentTime: 5 })
    expect(emit).not.toHaveBeenCalled()
    say(player({ event: 'timeupdate', currentTime: 12, duration: 600 }))
    expect(emit).toHaveBeenLastCalledWith({ ready: true, error: null, current: 12, duration: 600 })
    say(player({ event: 'play' }))
    expect(emit).toHaveBeenLastCalledWith({ ready: true, error: null, playing: true })
    engine.destroy()
    expect(host.querySelector('iframe')).toBeNull()
  })

  it('renews before the token ends without touching the player, and keeps the new address for when it fails', async () => {
    vi.useFakeTimers()
    const fetchTicket = vi.fn().mockResolvedValueOnce(ticket('a', 100_000)).mockResolvedValue(ticket('b'))
    const { frame, say, engine } = await start(fetchTicket)
    say(player({ event: 'timeupdate', currentTime: 42.7 }))
    await vi.advanceTimersByTimeAsync(80_000)
    expect(fetchTicket).toHaveBeenCalledTimes(2)
    expect(frame().src).toBe(`${ORIGIN}/player/v1?token=a`) // a new load would stop the picture
    say(player({ event: 'error' }))
    await vi.advanceTimersByTimeAsync(0)
    expect(frame().src).toBe(`${ORIGIN}/player/v1?token=b&t=42`)
    expect(fetchTicket).toHaveBeenCalledTimes(2)
    engine.destroy()
  })

  it('a failed renewal never covers a working player, and is asked for again', async () => {
    vi.useFakeTimers()
    const fetchTicket = vi.fn().mockResolvedValueOnce(ticket('a', 1_000_000)).mockRejectedValueOnce(new Error('503'))
      .mockResolvedValueOnce({ status: 'PROCESSING' }).mockResolvedValue(ticket('b'))
    const { frame, say, engine, emit } = await start(fetchTicket)
    expect(frame().title).toBe('Lecture video')
    say(player({ event: 'pause', currentTime: 30 })) // paused: no message will come to wake it
    emit.mockClear()
    await vi.advanceTimersByTimeAsync(800_000)
    expect(fetchTicket).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetchTicket).toHaveBeenCalledTimes(3)
    expect(emit).not.toHaveBeenCalled()
    expect(frame().src).toContain('token=a')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetchTicket).toHaveBeenCalledTimes(4)
    say(player({ event: 'error' }))
    await vi.advanceTimersByTimeAsync(0)
    expect(frame().src).toContain('token=b')
    engine.destroy()
  })

  it('goes on asking, slower, after the address has ended: the open player still plays', async () => {
    vi.useFakeTimers()
    const fetchTicket = vi.fn().mockResolvedValueOnce(ticket('a', 1_000_000)).mockRejectedValue({ status: 'FETCH_ERROR' })
    const { emit, engine, say, host } = await start(fetchTicket)
    say(player({ event: 'ready', currentTime: 0 }))
    await vi.advanceTimersByTimeAsync(1_000_000)
    const calls = fetchTicket.mock.calls.length
    await vi.advanceTimersByTimeAsync(1_500_000)
    expect(fetchTicket).toHaveBeenCalledTimes(calls + 5)
    expect(emit).not.toHaveBeenCalledWith(expect.objectContaining({ error: 'playback' }))
    fetchTicket.mockRejectedValue({ status: 403, data: {} })
    await vi.advanceTimersByTimeAsync(300_000)
    expect(host.querySelector('iframe')).toBeNull()
    engine.destroy()
  })

  it('takes the player away when a renewal says that the access ended, and asks no more', async () => {
    vi.useFakeTimers()
    for (const status of [403, 404]) {
      const fetchTicket = vi.fn().mockResolvedValueOnce(ticket('a', 100_000)).mockRejectedValue({ status, data: {} })
      const { emit, engine, say, host } = await start(fetchTicket)
      say(player({ event: 'play', currentTime: 5 }))
      await vi.advanceTimersByTimeAsync(80_000)
      expect(host.querySelector('iframe')).toBeNull()
      expect(emit).toHaveBeenLastCalledWith({ playing: false, error: 'playback' })
      const calls = fetchTicket.mock.calls.length
      await vi.advanceTimersByTimeAsync(5 * 3_600_000)
      expect(fetchTicket).toHaveBeenCalledTimes(calls)
      engine.destroy()
    }
  })

  it('takes the player away when the access ended before the first renewal and the player failed', async () => {
    vi.useFakeTimers()
    const fetchTicket = vi.fn().mockResolvedValueOnce(ticket('a')).mockRejectedValue({ status: 403, data: {} })
    const { emit, engine, say, host } = await start(fetchTicket)
    say(player({ event: 'play', currentTime: 5 }))
    say(player({ event: 'error' }))
    await vi.advanceTimersByTimeAsync(0)
    expect(host.querySelector('iframe')).toBeNull()
    expect(emit).toHaveBeenLastCalledWith({ playing: false, error: 'playback' })
    engine.destroy()
  })

  it('goes on checking the access of a player that plays on after no new address came', async () => {
    vi.useFakeTimers()
    const fetchTicket = vi.fn().mockResolvedValueOnce(ticket('a')).mockRejectedValueOnce({ status: 400, data: {} })
      .mockRejectedValue({ status: 404, data: {} })
    const { engine, say, host } = await start(fetchTicket)
    say(player({ event: 'error' }))
    await vi.advanceTimersByTimeAsync(0)
    say(player({ event: 'timeupdate', currentTime: 6 }))
    expect(host.querySelector('iframe')).not.toBeNull()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(host.querySelector('iframe')).toBeNull()
    engine.destroy()
  })

  it('renews in time on a device whose clock is wrong', async () => {
    vi.useFakeTimers()
    for (const off of [-3 * 3_600_000, 20 * 60_000]) {
      const fetchTicket = vi.fn(async () => ({ ...ticket('a', 900_000 + off), expires_in: 900 }))
      const { engine } = await start(fetchTicket)
      await vi.advanceTimersByTimeAsync(719_000)
      expect(fetchTicket).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(fetchTicket).toHaveBeenCalledTimes(2)
      engine.destroy()
    }
  })

  it('loads the player again before its own media address ends, at the same second', async () => {
    vi.useFakeTimers()
    let n = 0
    const { frame, engine, say } = await start(async () => ticket(`t${(n += 1)}`, 900_000))
    say(player({ event: 'pause', currentTime: 70 }))
    await vi.advanceTimersByTimeAsync(3.4 * 3_600_000)
    expect(frame().src).toContain('token=t1')
    await vi.advanceTimersByTimeAsync(0.2 * 3_600_000)
    expect(frame().src).not.toContain('token=t1&')
    expect(frame().src).toContain('t=70')
    engine.destroy()
  })

  it('gets a player that stands still going again: the same second, then a new load, once each', async () => {
    vi.useFakeTimers()
    const fetchTicket = vi.fn(async () => ticket('a'))
    const { frame, say, engine, emit } = await start(fetchTicket)
    const sent = vi.spyOn(frame().contentWindow!, 'postMessage')
    const commands = () => sent.mock.calls.map(([m]) => (m as { command: string }).command)
    say(player({ event: 'timeupdate', currentTime: 12 }))
    say(player({ event: 'pause', currentTime: 12 })) // a question came up
    await vi.advanceTimersByTimeAsync(60_000)
    expect(commands()).toEqual([]) // paused is not stuck
    engine.play()
    say(player({ event: 'play', currentTime: 12 }))
    await vi.advanceTimersByTimeAsync(4_900)
    expect(commands()).toEqual(['play'])
    await vi.advanceTimersByTimeAsync(200)
    expect(commands()).toEqual(['play', 'seek', 'play'])
    expect(fetchTicket).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fetchTicket).toHaveBeenCalledTimes(2)
    expect(frame().src).toContain('t=12')
    say(player({ event: 'ready', currentTime: 0 }))
    await vi.advanceTimersByTimeAsync(120_000)
    expect(fetchTicket).toHaveBeenCalledTimes(2) // never a loop
    expect(emit).not.toHaveBeenCalledWith({ error: 'playback' })
    say(player({ event: 'timeupdate', currentTime: 13 })) // it moved: the next stall is helped again
    const again = vi.spyOn(frame().contentWindow!, 'postMessage') // the new load has a new window
    await vi.advanceTimersByTimeAsync(5_100)
    expect(again.mock.calls.map(([m]) => (m as { command: string }).command)).toEqual(['seek', 'play'])
    engine.destroy()
  })

  it('leaves a video alone that plays', async () => {
    vi.useFakeTimers()
    const { frame, say, engine } = await start(async () => ticket('a'))
    const sent = vi.spyOn(frame().contentWindow!, 'postMessage')
    say(player({ event: 'play', currentTime: 0 }))
    for (let s = 1; s < 30; s++) { say(player({ event: 'timeupdate', currentTime: s })); await vi.advanceTimersByTimeAsync(1_000) }
    say(player({ event: 'ended', currentTime: 30 }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sent).not.toHaveBeenCalled()
    engine.destroy()
  })

  it('shows 0:00 at the start, and leaves their full screen when the watermark is no longer confirmed', async () => {
    vi.useFakeTimers()
    const fetchTicket = vi.fn().mockResolvedValueOnce({ ...ticket('a', 100_000), watermarked: true }).mockResolvedValue(ticket('b'))
    const { frame, say, engine } = await start(fetchTicket)
    const sent = vi.spyOn(frame().contentWindow!, 'postMessage')
    say(player({ event: 'ready', currentTime: 0, duration: 0 })) // as the real player does
    expect(sent).not.toHaveBeenCalled()
    say(player({ event: 'resize', currentTime: 0, duration: 30 }))
    say(player({ event: 'resize', currentTime: 0, duration: 30 }))
    expect(sent).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    say(player({ event: 'seeked', currentTime: 0, duration: 30 }))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent.mock.calls.map(([m]) => m)).toEqual([{ source: 'vstream-host', command: 'seek', time: 0 }])
    await vi.advanceTimersByTimeAsync(9_000)
    expect(sent).toHaveBeenCalledTimes(3) // then it leaves the player alone
    const exit = vi.fn(async () => {})
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit })
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: frame() })
    await vi.advanceTimersByTimeAsync(80_000)
    say(player({ event: 'error' })) // loaded again, with the address of the renewal
    await vi.advanceTimersByTimeAsync(0)
    expect(exit).toHaveBeenCalledTimes(1)
    expect(frame().allow).not.toContain('fullscreen')
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null })
    engine.destroy()
  })

  it('keeps the position of a paused lecture over a new load, whatever the new player says before it got there', async () => {
    vi.useFakeTimers()
    const { frame, say, engine, emit } = await start(vi.fn(async () => ticket('a', 100_000)))
    say(player({ event: 'seeked', currentTime: 300, duration: 600, paused: true }))
    say(player({ event: 'error' }))
    await vi.advanceTimersByTimeAsync(0)
    expect(frame().src).toContain('t=300')
    const sent = vi.spyOn(frame().contentWindow!, 'postMessage')
    emit.mockClear()
    say(player({ event: 'ready', currentTime: 0, duration: 0 }))
    say(player({ event: 'timeupdate', currentTime: 0, duration: 600 }))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent).not.toHaveBeenCalled()
    expect(emit.mock.calls.some(([p]) => p.current === 0)).toBe(false)
    say(player({ event: 'seeked', currentTime: 300, duration: 600 }))
    say(player({ event: 'seeked', currentTime: 0, duration: 600 })) // the student goes back to the start
    expect(emit).toHaveBeenLastCalledWith(expect.objectContaining({ current: 0 }))
    engine.destroy()
  })

  it('asks again before it shows an error: after the time it was told, else after 2 and 6 seconds', async () => {
    vi.useFakeTimers()
    const refused = (status: unknown, data: object = {}) => ({ status, data })
    const fetchTicket = vi.fn().mockRejectedValueOnce(refused(503, { retry_after: 7 })).mockRejectedValueOnce(refused('FETCH_ERROR'))
      .mockResolvedValue(ticket('a'))
    const { emit, frame, engine } = await start(fetchTicket)
    await vi.advanceTimersByTimeAsync(6_900)
    expect(fetchTicket).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(fetchTicket).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(6_000)
    expect(frame().src).toContain('token=a')
    expect(emit).not.toHaveBeenCalledWith({ error: 'playback' })
    engine.destroy()
  })

  it('says so when asking again does not help, and at once after a refusal that will not change', async () => {
    vi.useFakeTimers()
    for (const [error, calls] of [[{ status: 503, data: {} }, 3], [{ status: 404, data: {} }, 1], [{ status: 503, data: { retry_after: 120 } }, 1]] as const) {
      const fetchTicket = vi.fn().mockRejectedValue(error)
      const { emit, engine } = await start(fetchTicket)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(fetchTicket).toHaveBeenCalledTimes(calls)
      expect(emit).toHaveBeenLastCalledWith(expect.objectContaining({ error: 'playback' }))
      engine.destroy()
    }
  })

  it('plays when told to while the player was loading', async () => {
    vi.useFakeTimers()
    const { frame, say, engine } = await start(async () => ticket('a'))
    const sent = vi.spyOn(frame().contentWindow!, 'postMessage')
    engine.play() // the question was answered during a renewal: nobody hears this
    sent.mockClear()
    say(player({ event: 'ready', currentTime: 0 }))
    expect(sent.mock.calls.map(([m]) => (m as { command: string }).command)).toEqual(['play'])
    engine.destroy()
  })

  it('says so while the video is not ready', async () => {
    vi.useFakeTimers()
    const { emit, host } = await start(async () => ({ status: 'PROCESSING' }))
    expect(emit).toHaveBeenCalledWith({ error: 'preparing' })
    expect(host.querySelector('iframe')).toBeNull()
  })

  it('says so when the player never speaks (a refused frame)', async () => {
    vi.useFakeTimers()
    const { emit, engine } = await start(async () => ticket('a'))
    await vi.advanceTimersByTimeAsync(20_000)
    expect(emit).toHaveBeenLastCalledWith({ error: 'playback' })
    engine.destroy()
  })

  it('asks for a new address once when the player fails, then says so', async () => {
    vi.useFakeTimers()
    const fetchTicket = vi.fn().mockResolvedValueOnce(ticket('a')).mockResolvedValue(ticket('b'))
    const { emit, frame, say, engine } = await start(fetchTicket)
    say(player({ event: 'timeupdate', currentTime: 30 }))
    say(player({ event: 'error', errorCode: 'x' }))
    await vi.advanceTimersByTimeAsync(0)
    expect(frame().src).toBe(`${ORIGIN}/player/v1?token=b&t=30`)
    say(player({ event: 'ready', currentTime: 0, duration: 600 }))
    expect(emit).toHaveBeenLastCalledWith({ ready: true, error: null, duration: 600 }) // not back to 0
    say(player({ event: 'error', errorCode: 'x' }))
    expect(emit).toHaveBeenLastCalledWith({ error: 'playback' })
    expect(fetchTicket).toHaveBeenCalledTimes(2)
    engine.destroy()
  })

  it("carries the client's brand colour, and a new theme never interrupts a playing video", async () => {
    vi.useFakeTimers()
    const css = vi.spyOn(window, 'getComputedStyle')   // jsdom does not hand custom properties down
    const paint = (hex: string) => css.mockImplementation(() => ({ getPropertyValue: (n: string) => (n === '--ui-primary-ink' ? hex : '') }) as CSSStyleDeclaration)
    paint('#194e6b')
    const fetchTicket = vi.fn(async () => ticket('a'))
    const { frame, say, engine } = await start(fetchTicket)
    const shade = new URL(frame().src).searchParams.get('color')!
    expect(shade).toMatch(/^[0-9a-f]{6}$/) // the dark brand blue, just light enough for their dark bar
    expect(contrast(`#${shade}`, '#000000')).toBeGreaterThanOrEqual(3)
    expect(contrast(`#${shade}`, '#ffffff')).toBeGreaterThan(4.5)
    expect(frame().src).toBe(`${ORIGIN}/player/v1?token=a&color=${shade}`)
    say(player({ event: 'play', currentTime: 5 }))
    paint('#6a8c9f')
    document.documentElement.classList.toggle('dark')
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchTicket).toHaveBeenCalledTimes(1)
    say(player({ event: 'pause', currentTime: 9 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(frame().src).toBe(`${ORIGIN}/player/v1?token=a&color=6a8c9f&t=9`)
    engine.destroy()
    document.documentElement.removeAttribute('class')
    css.mockRestore()
  })
})
