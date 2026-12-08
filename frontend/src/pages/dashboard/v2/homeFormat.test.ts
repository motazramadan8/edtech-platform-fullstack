import { describe, expect, it } from 'vitest'
import { marks, studyTime } from './homeFormat'

describe('studyTime', () => {
  it.each([[0, 'home.minutes', 0], [45, 'home.minutes', 45], [60, 'home.hours', 1], [570, 'home.hours', 9.5], [125, 'home.hours', 2.1]])(
    '%i min → %s %s', (m, key, count) => expect(studyTime(m)).toEqual({ key, count }))
})

describe('marks', () => {
  const r = { marks_awarded: '18', total_marks: '20', grade_pct: 90, review_status: 'AUTO' as const }
  it('graded: marks over the total, trailing zeros dropped', () => {
    expect(marks(r)).toBe('18 / 20')
    expect(marks({ ...r, marks_awarded: '7.50', total_marks: '10.00' })).toBe('7.5 / 10')
  })
  it('the percentage while waiting for the teacher, or without a total', () => {
    expect(marks({ ...r, review_status: 'PENDING' })).toBe('90%')
    expect(marks({ ...r, total_marks: null })).toBe('90%')
    expect(marks({ ...r, total_marks: '0' })).toBe('90%')
  })
})
