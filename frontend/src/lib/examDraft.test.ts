import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearExamDrafts, examDraftKey, loadExamDraft, pruneExamDrafts, saveExamDraft, type DraftAnswer } from './examDraft'
import { clearLocalSession, logout } from './session'

const scope = { userId: 1, courseId: 3, assessmentId: 10 }

beforeEach(() => { localStorage.clear() })

describe('exam drafts (answers that survive a reload)', () => {
  it('saves and loads the answers and marks of one start', () => {
    const key = examDraftKey(scope, '2026-03-01T10:00:00Z')
    expect(key).toBe('examDraft:1:3:10:2026-03-01T10:00:00Z')
    saveExamDraft(key, { answers: { 1: { selectedIds: [11], text: '' }, 2: { selectedIds: [], text: 'x' } }, marked: { 2: true } })
    expect(loadExamDraft(key)).toEqual({
      answers: { 1: { selectedIds: [11], text: '' }, 2: { selectedIds: [], text: 'x' } }, marked: { 2: true },
    })
  })

  it('ignores a malformed copy (no crash, nothing bad restored)', () => {
    localStorage.setItem('examDraft:bad', '{not json')
    expect(loadExamDraft('examDraft:bad')).toBeNull()
    localStorage.setItem('examDraft:odd', JSON.stringify({ answers: { 1: { selectedIds: ['x'], text: '' }, 2: 5 }, marked: { 3: 'yes' } }))
    expect(loadExamDraft('examDraft:odd')).toEqual({ answers: {}, marked: {} })
    expect(loadExamDraft('examDraft:missing')).toBeNull()
  })

  it('a new start keeps an older copy that holds an answer, and drops one with none', () => {
    const cur = examDraftKey(scope, 'Z')
    const save = (start: string, answer: DraftAnswer) => saveExamDraft(examDraftKey(scope, start), { answers: { 1: answer }, marked: { 1: true } })
    save('choice', { selectedIds: [11], text: '' })
    save('text', { selectedIds: [], text: 'x' })
    save('recording', { selectedIds: [], text: '', recordingId: 5 })
    save('blank', { selectedIds: [], text: '  ' })
    localStorage.setItem(examDraftKey(scope, 'broken'), '{not json')
    pruneExamDrafts(scope, cur)
    expect(Object.keys(localStorage).sort()).toEqual(['choice', 'recording', 'text'].map((s) => examDraftKey(scope, s)))
    expect(loadExamDraft(examDraftKey(scope, 'choice'))?.answers[1].selectedIds).toEqual([11])
  })

  it('a new start drops the older empty copies of the same exam only', () => {
    const old = examDraftKey(scope, 'A')
    const cur = examDraftKey(scope, 'B')
    const other = examDraftKey({ ...scope, assessmentId: 11 }, 'A')
    for (const k of [old, cur, other]) saveExamDraft(k, { answers: {}, marked: {} })
    localStorage.setItem('theme', 'dark')
    pruneExamDrafts(scope, cur)
    expect(Object.keys(localStorage).sort()).toEqual([cur, other, 'theme'].sort())
  })

  it('a forced sign-out (clearLocalSession) keeps the saved answers; the session keys go', () => {
    const k = examDraftKey(scope, 'A')
    saveExamDraft(k, { answers: { 5: { selectedIds: [7], text: '' } }, marked: {} })
    localStorage.setItem('refreshToken', 'r')
    localStorage.setItem('theme', 'dark')
    clearLocalSession()
    expect(Object.keys(localStorage).sort()).toEqual([k, 'theme'].sort())
    expect(loadExamDraft(k)?.answers[5].selectedIds).toEqual([7])
  })

  it('an explicit logout removes every copy and keeps UI prefs', async () => {
    saveExamDraft(examDraftKey(scope, 'A'), { answers: {}, marked: {} })
    saveExamDraft(examDraftKey({ ...scope, userId: 2 }, 'A'), { answers: {}, marked: {} })
    localStorage.setItem('theme', 'dark')
    const redirect = vi.fn()
    await logout(null, redirect) // no refresh token: no server call
    expect(Object.keys(localStorage)).toEqual(['theme'])
    expect(redirect).toHaveBeenCalledOnce()
    clearExamDrafts() // nothing left: still fine
  })
})
