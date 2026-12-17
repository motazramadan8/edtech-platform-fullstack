import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import '@/i18n'
import { LazyPages } from './PageLoading'

function ChunkGone(): never {
  throw new TypeError('Failed to fetch dynamically imported module: /assets/Old-abc123.js')
}

describe('LazyPages', () => {
  it('shows a retry screen, not a blank page, when a page chunk cannot load', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<LazyPages><ChunkGone /></LazyPages>)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('button')).toBeInTheDocument()
  })

  it('renders the page when it loads', () => {
    render(<LazyPages><p>page</p></LazyPages>)
    expect(screen.getByText('page')).toBeInTheDocument()
  })
})
