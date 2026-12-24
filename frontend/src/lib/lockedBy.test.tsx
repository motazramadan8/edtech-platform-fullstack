import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { lockedByOf } from './lockedBy'
import { LockedNotice } from '@/components/LockedNotice'

describe('exam locks on the student side', () => {
  it('reads the 403 locked answer, and nothing else', () => {
    const by = { assessment_id: 9, title: 'Gate exam', min_score_pct: 60 }
    expect(lockedByOf({ status: 403, data: { code: 'locked', locked_by: by } })).toEqual(by)
    expect(lockedByOf({ status: 403, data: { code: 'other' } })).toBeNull()
    expect(lockedByOf({ status: 404, data: { code: 'locked', locked_by: by } })).toBeNull()
    expect(lockedByOf(undefined)).toBeNull()
  })
  it('the notice names the exam, the minimum score and links to it', () => {
    render(<MemoryRouter><LockedNotice courseId={3} by={{ assessment_id: 9, title: 'Gate exam', min_score_pct: 60 }} /></MemoryRouter>)
    expect(screen.getByRole('status')).toHaveTextContent('locked.bodyMin')
    expect(screen.getByRole('link')).toHaveAttribute('href', '/courses/3/assessments/9')
  })
})

describe('locked notice colours', () => {
  it('the redesigned screens get the ui-* tokens, the current ones keep theirs', () => {
    const by = { assessment_id: 9, title: 'Gate exam', min_score_pct: null }
    const { container, rerender } = render(<MemoryRouter><LockedNotice courseId={3} by={by} v2 /></MemoryRouter>)
    expect(container.querySelector('[data-locked]')?.className).toContain('text-ui-ink-muted')
    rerender(<MemoryRouter><LockedNotice courseId={3} by={by} /></MemoryRouter>)
    expect(container.querySelector('[data-locked]')?.className).toContain('text-muted-foreground')
  })
})

describe('access problems', () => {
  it('knows an ended access from any other 403', async () => {
    const { accessExpiredOf } = await import('./lockedBy')
    expect(accessExpiredOf({ status: 403, data: { code: 'access_expired' } })).toBe(true)
    expect(accessExpiredOf({ status: 403, data: {} })).toBe(false)
    expect(accessExpiredOf({ status: 404, data: { code: 'access_expired' } })).toBe(false)
  })
})
