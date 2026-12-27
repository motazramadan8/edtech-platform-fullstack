import { beforeEach, describe, expect, it } from 'vitest'
import { clearUnsent, dropUnsent, keepUnsent, loadUnsent, sendFinal } from './unsentExam'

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
  it('leaves out each recording the server cannot use, and sends the rest', async () => {
    const spoken = (id: number) => ({ selected_choice_ids: [], text_answer: '', recording_id: id })
    const bad = (question_id: string) => ({ status: 400, data: { answers: 'x', code: 'bad_recording', question_id } })
    const submit = { ...SUBMIT, answers: { ...SUBMIT.answers, 5: spoken(50), 6: spoken(60) } }
    const errors: unknown[] = [bad('5'), bad('6')]
    const sent: (typeof submit)[] = []
    const send = (body: unknown) => { sent.push(body as typeof submit); return errors.length ? Promise.reject(errors.shift()) : Promise.resolve('ok') }
    keepUnsent(EXAM, submit)
    expect(await sendFinal(EXAM, submit, send)).toBe('ok')
    expect(sent.map((b) => [b.answers[5].recording_id, b.answers[6].recording_id])).toEqual([[50, 60], [undefined, 60], [undefined, undefined]])
    expect(sent[2].answers[4]).toEqual(SUBMIT.answers[4])
    expect(loadUnsent(EXAM)?.answers[5]).toEqual({ selected_choice_ids: [], text_answer: '' })
    const again = { status: 400, data: { code: 'bad_recording', question_id: '4' } }   // names nothing to leave out: no loop
    await expect(sendFinal(EXAM, SUBMIT, () => Promise.reject(again))).rejects.toBe(again)
  })
  it('is removed on logout', () => {
    keepUnsent(EXAM, SUBMIT)
    clearUnsent()
    expect(localStorage.length).toBe(0)
  })
})
