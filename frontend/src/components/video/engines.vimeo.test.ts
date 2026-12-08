import { describe, expect, it, vi } from 'vitest'
import { vimeoEngine } from './engines'

describe('vimeoEngine', () => {
  it("reports 'retired' when the Vimeo player script cannot load (e.g. the site's CSP no longer allows it)", async () => {
    const emit = vi.fn()
    const host = document.createElement('div')
    const engine = vimeoEngine(host, '76979871', emit)
    const tag = document.head.querySelector<HTMLScriptElement>('script[src="https://player.vimeo.com/api/player.js"]')
    expect(tag).not.toBeNull()
    tag!.dispatchEvent(new Event('error'))
    await vi.waitFor(() => expect(emit).toHaveBeenCalledWith({ error: 'retired' }))
    engine.destroy()
  })
})
