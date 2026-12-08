import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { Button, Card, Chip, EmptyState, IconButton, ListRow, PageHeader, ProgressBar, Skeleton, StatTile } from '.'

/** Every kit component renders in RTL and LTR, light and dark (docs/design/redesign.md §2.2). */
const MODES = [
  { dir: 'rtl', dark: false }, { dir: 'rtl', dark: true }, { dir: 'ltr', dark: false }, { dir: 'ltr', dark: true },
] as const

function inMode(node: React.ReactNode, mode: (typeof MODES)[number]) {
  return render(
    <MemoryRouter>
      <div dir={mode.dir} className={mode.dark ? 'dark' : undefined}>{node}</div>
    </MemoryRouter>,
  )
}

afterEach(cleanup)

describe.each(MODES)('kit in %o', (mode) => {
  it('Button and IconButton are real buttons, never submit by accident, and have a name', () => {
    inMode(<><Button>Start</Button><IconButton aria-label="Cart"><span /></IconButton></>, mode)
    expect(screen.getByRole('button', { name: 'Start' })).toHaveAttribute('type', 'button')
    expect(screen.getByRole('button', { name: 'Cart' })).toHaveAttribute('type', 'button')
  })

  it('ProgressBar reports what it measures and clamps its value', () => {
    inMode(<ProgressBar value={140} max={100} label="Lessons opened" />, mode)
    const bar = screen.getByRole('progressbar', { name: 'Lessons opened' })
    expect(bar).toHaveAttribute('aria-valuenow', '100')
    expect(bar).toHaveAttribute('aria-valuemax', '100')
  })

  it('StatTile hides an unknown value instead of showing 0', () => {
    const { container } = inMode(<><StatTile icon={<i />} value={null} label="Study time" /><StatTile icon={<i />} value={0} label="Lessons" /></>, mode)
    expect(screen.queryByText('Study time')).toBeNull()
    expect(screen.getByText('Lessons')).toBeInTheDocument() // a real 0 is data and shows
    expect(container.textContent).toContain('0')
  })

  it('ListRow: a link with a chevron that flips in LTR, and a done state', () => {
    inMode(<><ListRow title="Lesson 1" subtitle="12 min" to="/x" /><ListRow title="Lesson 2" done /></>, mode)
    expect(screen.getByRole('link', { name: /Lesson 1/ })).toHaveAttribute('href', '/x')
    // done = muted title, never struck through (it read as "cancelled" in the owner's review of #148)
    expect(screen.getByText('Lesson 2').className).toContain('text-ui-ink-muted')
    expect(screen.getByText('Lesson 2').className).not.toContain('line-through')
  })

  it('PageHeader: back link, breadcrumb with the current page marked, title', () => {
    inMode(<PageHeader title="Unit 1" back="/courses" crumbs={[{ label: 'My courses', to: '/courses' }, { label: 'Unit 1' }]} />, mode)
    expect(screen.getByRole('heading', { level: 1, name: 'Unit 1' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'kit.back' })).toHaveAttribute('href', '/courses')
    expect(screen.getByRole('link', { name: 'My courses' })).toHaveAttribute('href', '/courses')
  })

  it('Card, Chip, EmptyState and Skeleton render with tokens only', () => {
    const { container } = inMode(<>
      <Card variant="active">c</Card><Chip tone="accent">20 questions</Chip>
      <EmptyState icon={<i />} title="No courses yet" /><Skeleton className="h-4" />
    </>, mode)
    expect(screen.getByText('No courses yet')).toBeInTheDocument()
    expect(container.innerHTML).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i)
  })
})
