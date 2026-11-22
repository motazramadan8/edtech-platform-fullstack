import { afterEach, describe, expect, it, vi } from 'vitest'
import { installDevtoolsGuard } from '@/lib/devtoolsGuard'

const press = (init: KeyboardEventInit) => {
  const e = new KeyboardEvent('keydown', { cancelable: true, bubbles: true, ...init })
  window.dispatchEvent(e)
  return e.defaultPrevented
}

describe('devtools guard', () => {
  let uninstall = () => {}
  afterEach(() => uninstall())

  it('blocks devtools / view-source shortcuts but not normal typing', () => {
    uninstall = installDevtoolsGuard(vi.fn())
    expect(press({ key: 'F12', code: 'F12' })).toBe(true)
    expect(press({ key: 'I', code: 'KeyI', ctrlKey: true, shiftKey: true })).toBe(true)
    expect(press({ key: 'ˆ', code: 'KeyI', metaKey: true, altKey: true })).toBe(true)
    expect(press({ key: 'u', code: 'KeyU', ctrlKey: true })).toBe(true)
    expect(press({ key: 'c', code: 'KeyC', ctrlKey: true })).toBe(false) // copy still works
    expect(press({ key: 'a', code: 'KeyA' })).toBe(false)
  })

  it('removes its listeners on uninstall', () => {
    installDevtoolsGuard(vi.fn())()
    expect(press({ key: 'F12', code: 'F12' })).toBe(false)
  })
})
