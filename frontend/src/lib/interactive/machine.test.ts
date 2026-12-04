import { describe, expect, it } from 'vitest'
import {
  DRIFT_TOLERANCE, TRIGGER_LEAD, chapterIndexAt, clampSeek, completeGate, driftTarget, dueGate, openGate, type Gate,
} from './machine'

const g = (id: number, at: number, completed = false): Gate => ({ id, at, completed })
const gates = [g(1, 60), g(2, 120), g(3, 300)]

describe('seek rule: no seeking past an unanswered checkpoint', () => {
  it('clamps a forward seek to the first unanswered checkpoint', () => {
    expect(clampSeek(gates, 10, 200)).toBe(60)
    expect(clampSeek(gates, 10, 1000)).toBe(60)
  })
  it('allows a forward seek that stays before the first unanswered checkpoint', () => {
    expect(clampSeek(gates, 10, 59)).toBe(59)
    expect(clampSeek(gates, 10, 60)).toBe(60)
  })
  it('backward seeks are always allowed, even to 0', () => {
    expect(clampSeek(gates, 100, 0)).toBe(0)
    expect(clampSeek(gates, 59.9, 30)).toBe(30)
  })
  it('checkpoints completed in an earlier viewing do not block', () => {
    const done = [g(1, 60, true), g(2, 120, true), g(3, 300)]
    expect(clampSeek(done, 10, 250)).toBe(250)
    expect(clampSeek(done, 10, 400)).toBe(300)
  })
  it('a retry checkpoint answered wrongly is still unanswered: it still blocks', () => {
    // completion comes from the server (`completed`), so a wrong retry answer leaves completed=false
    expect(clampSeek([g(1, 60, false)], 61, 500)).toBe(60)
  })
  it('a chapter jump past a checkpoint lands on the checkpoint', () => {
    expect(clampSeek(gates, 0, 180)).toBe(60)
  })
  it('the 10-second and arrow-key jumps are clamped too', () => {
    expect(clampSeek(gates, 55, 65)).toBe(60)
    expect(clampSeek(gates, 58, 63)).toBe(60)
  })
  it('no checkpoints: nothing is clamped', () => {
    expect(clampSeek([], 0, 500)).toBe(500)
  })
})

describe('trigger and drift guard', () => {
  it('the first open gate is the earliest incomplete one, whatever the input order', () => {
    expect(openGate([g(3, 300), g(1, 60, true), g(2, 120)])?.id).toBe(2)
    expect(openGate([g(1, 60, true)])).toBeNull()
  })
  it('fires just before the checkpoint time', () => {
    expect(dueGate(gates, 59)).toBeNull()
    expect(dueGate(gates, 60 - TRIGGER_LEAD)?.id).toBe(1)
    expect(dueGate(gates, 61)?.id).toBe(1)
  })
  it('a completed checkpoint is not shown again', () => {
    expect(dueGate([g(1, 60, true), g(2, 120)], 61)).toBeNull()
  })
  it('playback that drifted past an open checkpoint is sent back to it', () => {
    expect(driftTarget(gates, 60 + DRIFT_TOLERANCE)).toBeNull()
    expect(driftTarget(gates, 61)).toBe(60)
    expect(driftTarget(gates, 400)).toBe(60)
    expect(driftTarget([g(1, 60, true)], 400)).toBeNull()
  })
  it('completing a gate opens the next one', () => {
    const next = completeGate(gates, 1)
    expect(gates[0].completed).toBe(false) // pure
    expect(openGate(next)?.id).toBe(2)
    expect(clampSeek(next, 61, 500)).toBe(120)
  })
})

describe('chapters', () => {
  const ch = [{ id: 1, title: 'A', start_seconds: 0 }, { id: 2, title: 'B', start_seconds: 90 }, { id: 3, title: 'C', start_seconds: 200 }]
  it('finds the chapter playing now', () => {
    expect(chapterIndexAt(ch, 0)).toBe(0)
    expect(chapterIndexAt(ch, 89.9)).toBe(0)
    expect(chapterIndexAt(ch, 90)).toBe(1)
    expect(chapterIndexAt(ch, 999)).toBe(2)
    expect(chapterIndexAt([], 5)).toBe(-1)
  })
})
