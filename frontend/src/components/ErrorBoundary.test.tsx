import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const reporting = vi.hoisted(() => ({ reportError: vi.fn() }))
vi.mock('@/lib/errorReporting', () => reporting)

import ErrorBoundary from './ErrorBoundary'

function Broken(): never {
  throw new Error('section failed')
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  reporting.reportError.mockClear()
})

describe('ErrorBoundary', () => {
  it('keeps today\'s UI (the fallback) and hands the error to error reporting', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<ErrorBoundary fallback={<p>fallback</p>}><Broken /></ErrorBoundary>)
    expect(screen.getByText('fallback')).toBeTruthy()
    expect(reporting.reportError).toHaveBeenCalledTimes(1)
    const [error, componentStack] = reporting.reportError.mock.calls[0]
    expect((error as Error).message).toBe('section failed')
    expect(componentStack).toContain('Broken')
  })

  it('renders nothing without a fallback, and its children when nothing fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { container } = render(<ErrorBoundary><Broken /></ErrorBoundary>)
    expect(container.innerHTML).toBe('')
    render(<ErrorBoundary><p>fine</p></ErrorBoundary>)
    expect(screen.getByText('fine')).toBeTruthy()
  })
})
