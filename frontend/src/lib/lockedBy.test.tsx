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
