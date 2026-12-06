import { describe, expect, it } from 'vitest'
import { isHoldRoute, liveVersion, nextHeld } from './uiVersion'

describe('ui_v2 switch (docs/design/redesign.md §6.2)', () => {
  it('waits for the config, falls back to v1 on failure, follows the flag', () => {
    expect(liveVersion({ isError: false, isSuccess: false })).toBe('loading')
    expect(liveVersion({ isError: true, isSuccess: false })).toBe('v1')
    expect(liveVersion({ isError: false, isSuccess: true, flags: {} })).toBe('v1') // default off
    expect(liveVersion({ isError: false, isSuccess: true, flags: { ui_v2: false } })).toBe('v1')
    expect(liveVersion({ isError: false, isSuccess: true, flags: { ui_v2: true } })).toBe('v2')
  })

  it('lecture and exam routes are hold routes; nothing else is', () => {
    expect(isHoldRoute('/courses/3/lectures/9')).toBe(true)
    expect(isHoldRoute('/courses/3/assessments/12')).toBe(true)
    for (const p of ['/dashboard', '/courses', '/courses/3', '/courses/3/modules/2', '/courses/3/documents/4', '/results'])
      expect(isHoldRoute(p)).toBe(false)
  })

  it('never swaps a settled value on a lecture or exam', () => {
    expect(nextHeld('v1', 'v2', '/courses/3/lectures/9')).toBe('v1')
    expect(nextHeld('v2', 'v1', '/courses/3/assessments/12')).toBe('v2')
    expect(nextHeld('v2', 'loading', '/courses/3/assessments/12')).toBe('v2')
  })

  it('settles from loading anywhere, and follows the flag on other routes', () => {
    expect(nextHeld('loading', 'v2', '/courses/3/lectures/9')).toBe('v2')
    expect(nextHeld('loading', 'v1', '/courses/3/assessments/12')).toBe('v1')
    expect(nextHeld('v1', 'v2', '/dashboard')).toBe('v2')
    expect(nextHeld('v2', 'v1', '/courses')).toBe('v1')
  })

  it('a settled value never goes back to loading (a failed config being fetched again)', () => {
    expect(nextHeld('v1', 'loading', '/dashboard')).toBe('v1')
    expect(nextHeld('v2', 'loading', '/courses')).toBe('v2')
    expect(nextHeld('loading', 'loading', '/dashboard')).toBe('loading')
  })
})
