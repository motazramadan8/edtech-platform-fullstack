import { beforeEach, describe, expect, it } from 'vitest'
import { clearUnsent, dropUnsent, keepUnsent, loadUnsent } from './unsentExam'

const EXAM = { userId: 7, courseId: 1, assessmentId: 9 }
const SUBMIT = { duration_seconds: 60, answers: { 4: { selected_choice_ids: [1], text_answer: '' } }, sitting_key: 'a'.repeat(32) }

beforeEach(() => { localStorage.clear() })

describe('an exam submit that did not reach the server', () => {
  it('comes back as it was, for the same student and exam only', () => {
    keepUnsent(EXAM, SUBMIT)
    expect(loadUnsent(EXAM)).toEqual(SUBMIT)
    expect(loadUnsent({ ...EXAM, userId: 8 })).toBeNull()
    expect(loadUnsent({ ...EXAM, assessmentId: 10 })).toBeNull()
  })
  it('an answer to an older sitting does not remove a newer one', () => {
    keepUnsent(EXAM, { ...SUBMIT, sitting_key: 'b'.repeat(32) })
    dropUnsent(EXAM, SUBMIT)
    expect(loadUnsent(EXAM)).not.toBeNull()
    dropUnsent(EXAM, { ...SUBMIT, sitting_key: 'b'.repeat(32) })
    expect(loadUnsent(EXAM)).toBeNull()
  })
  it.each(['x', '5', '{}', '{"answers":{},"duration_seconds":1}', '{"answers":null,"duration_seconds":1,"started_at":"x"}'])('ignores what it cannot use: %s', (raw) => {
    localStorage.setItem('examUnsent:7:1:9', raw)
    expect(loadUnsent(EXAM)).toBeNull()
  })
  it('a second sitting does not write over the first: both wait, each goes on its own answer', () => {
    const later = { ...SUBMIT, sitting_key: 'b'.repeat(32) }
    keepUnsent(EXAM, SUBMIT)
    keepUnsent(EXAM, later)
    keepUnsent(EXAM, SUBMIT)   // the same sitting again takes no second place
    expect(localStorage.length).toBe(2)
    expect(loadUnsent({ ...EXAM, assessmentId: 90 })).toBeNull()
    dropUnsent(EXAM, SUBMIT)
    expect(loadUnsent(EXAM)).toEqual(later)
    dropUnsent(EXAM, later)
    expect(localStorage.length).toBe(0)
  })
  it('is removed on logout', () => {
    keepUnsent(EXAM, SUBMIT)
    clearUnsent()
    expect(localStorage.length).toBe(0)
  })
})
