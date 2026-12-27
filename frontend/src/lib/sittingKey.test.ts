import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agreeSittingKey, clearSittingKeys, confirmSittingKey, openSittingKey, sentSittingKey } from './sittingKey'

const EXAM = { userId: 7, courseId: 1, assessmentId: 9 }

beforeEach(() => { localStorage.clear() })
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

describe('the key of a sitting', () => {
  it('is one the server accepts, and shared by the tabs of a sitting nobody submitted', () => {
    const a = openSittingKey(EXAM)
    expect(a.key).toMatch(/^[0-9a-f]{32}$/)
    expect(openSittingKey(EXAM)).toEqual(a)
    expect(openSittingKey({ ...EXAM, assessmentId: 10 }).key).not.toBe(a.key)
    expect(openSittingKey({ ...EXAM, userId: 8 }).key).not.toBe(a.key)
  })
  it('never goes to a new sitting once it was sent, whether or not the answer came', () => {
    const a = openSittingKey(EXAM)
    sentSittingKey(EXAM, a)
    expect(openSittingKey(EXAM).key).not.toBe(a.key)
  })
  it('a late submit of the old sitting does not mark the new one as sent', () => {
    const old = openSittingKey(EXAM)
    sentSittingKey(EXAM, old)
    const next = openSittingKey(EXAM)
    sentSittingKey(EXAM, old)
    expect(openSittingKey(EXAM)).toEqual(next)
  })
  it('a new sitting does not keep the key of one that ran out in another tab', () => {
    const old = confirmSittingKey(EXAM, openSittingKey(EXAM), '2026-12-25T08:00:00Z')
    const taken = openSittingKey(EXAM)            // the exam started again: the old tab never submitted
    expect(taken.key).toBe(old.key)
    const own = confirmSittingKey(EXAM, taken, '2026-12-25T10:00:00Z')
    expect(own.key).not.toBe(old.key)
    expect(openSittingKey(EXAM)).toEqual(own)     // a third tab of the new sitting shares the new key
    expect(confirmSittingKey(EXAM, own, '2026-12-25T10:00:00Z')).toEqual(own)
  })
  it('two tabs of the same sitting keep one key, and a sent key stays sent', () => {
    const a = confirmSittingKey(EXAM, openSittingKey(EXAM), '2026-12-25T08:00:00Z')
    expect(confirmSittingKey(EXAM, openSittingKey(EXAM), '2026-12-25T08:00:00Z')).toEqual(a)
    sentSittingKey(EXAM, a)
    confirmSittingKey(EXAM, a, '2026-12-25T08:00:00Z')
    expect(openSittingKey(EXAM).key).not.toBe(a.key)
  })
  it('two tabs that made one at the same moment agree, also when the other has already sent it', () => {
    const a = { key: 'a'.repeat(32), at: Date.now() }
    const b = openSittingKey(EXAM)
    expect(agreeSittingKey(EXAM, a)).toEqual(b)
    sentSittingKey(EXAM, b)
    expect(agreeSittingKey(EXAM, a)).toEqual(b)
  })
  it('does not take the key of a sitting that began at another time', () => {
    const a = { key: 'a'.repeat(32), at: Date.now() - 60_000 }
    openSittingKey(EXAM)
    expect(agreeSittingKey(EXAM, a)).toEqual(a)
  })
  it('an exam left for a day is a new sitting', () => {
    vi.useFakeTimers()
    const a = openSittingKey(EXAM)
    vi.advanceTimersByTime(24 * 3600_000)
    expect(openSittingKey(EXAM).key).not.toBe(a.key)
  })
  it('works when nothing can be stored', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
    const a = openSittingKey(EXAM)
    expect(agreeSittingKey(EXAM, a)).toEqual(a)
  })
  it('is removed on logout', () => {
    openSittingKey(EXAM)
    clearSittingKeys()
    expect(localStorage.length).toBe(0)
  })
})
