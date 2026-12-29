import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/flags', () => ({ useFlag: () => true }))
vi.mock('@/lib/authSession', () => ({ hasSession: () => true }))
vi.mock('@/lib/tracker', () => ({ getTracker: () => null }))
vi.mock('@/services/authApi', () => ({ useMeQuery: () => ({ data: { user_type: 'STUDENT' } }) }))
vi.mock('@/services/protectionApi', () => ({ useGetProtectionStatusQuery: () => ({ data: { enabled: false }, refetch: () => Promise.resolve(), isFetching: false }) }))
vi.mock('@/lib/contentProtection', async (o) => ({ ...(await o<object>()), detectAdBlock: async () => false }))

import { ContentProtectionGuard } from './ContentProtectionGuard'

afterEach(cleanup)
const show = () => render(<MemoryRouter initialEntries={['/courses/1/assessments/9']}><ContentProtectionGuard /></MemoryRouter>)

it('the cover of an unfocused window takes the theme colours: white text would vanish in light mode', () => {
  show()
  act(() => { window.dispatchEvent(new Event('blur')) })
  const title = screen.getByRole('status').querySelector('h2')!
  expect(title.className).toContain('text-foreground')
  expect(title.className).not.toContain('text-white')
  expect(title.parentElement!.className).toContain('bg-card')
})

it('the screenshot cover stays black with white text in both themes', () => {
  show()
  act(() => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'PrintScreen' })) })
  const cover = screen.getByRole('alertdialog')
  expect(cover.className).toContain('bg-black')
  expect(cover.querySelector('h2')!.className).toContain('text-white')
})
