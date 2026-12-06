import { configureStore } from '@reduxjs/toolkit'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Provider } from 'react-redux'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const flags = vi.hoisted(() => ({ cart: true }))
const cartQuery = vi.hoisted(() => vi.fn(() => ({ data: { item_count: 2 } })))
vi.mock('@/lib/flags', () => ({ useFlag: (name: 'cart') => flags[name] }))
vi.mock('@/services/paymentsApi', () => ({ useGetCartQuery: cartQuery }))
vi.mock('@/lib/session', () => ({ logout: vi.fn() }))
vi.mock('@/services/authApi', () => ({ useMeQuery: () => ({ data: { id: 1, display_name: 'Test Student', phone_number: '01000000000' } }) }))

import i18n from '@/i18n'
import { ShellV2 } from './ShellV2'

const store = configureStore({
  reducer: { auth: () => ({ token: 't', user: { id: 1, display_name: 'Test Student', phone_number: '01000000000' } }) },
})

function renderShell(path = '/dashboard') {
  return render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[path]}><ShellV2><p>page body</p></ShellV2></MemoryRouter>
    </Provider>,
  )
}

beforeEach(() => {
  flags.cart = true
  cartQuery.mockClear()
  localStorage.setItem('userType', 'STUDENT')
})

afterEach(cleanup)

describe('ShellV2', () => {
  it('links to the same destinations as the current sidebar, active one marked', () => {
    renderShell('/results')
    const nav = screen.getAllByRole('navigation')[0]
    const hrefs = within(nav).getAllByRole('link').map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual(['/dashboard', '/courses', '/results', '/orders', '/account'])
    expect(within(nav).getByRole('link', { current: 'page' })).toHaveAttribute('href', '/results')
  })

  it('shows the signed-in user from the query AuthGuard already holds', () => {
    renderShell()
    expect(screen.getByText('Test Student')).toBeInTheDocument()
    expect(screen.getByText('01000000000')).toHaveAttribute('dir', 'ltr')
  })

  it('parents get the parent menu', () => {
    localStorage.setItem('userType', 'PARENT')
    renderShell('/parent-dashboard')
    const hrefs = within(screen.getAllByRole('navigation')[0]).getAllByRole('link').map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual(['/parent-dashboard', '/account'])
  })

  it('the cart follows the cart flag with the same query and skip rule as the current header', () => {
    renderShell()
    expect(screen.getByRole('link', { name: i18n.t('header.cart') })).toHaveAttribute('href', '/cart')
    expect(cartQuery).toHaveBeenCalledWith(undefined, { skip: false })
  })

  it('no cart when the flag is off (and the query is skipped)', () => {
    flags.cart = false
    renderShell()
    expect(screen.queryByRole('link', { name: i18n.t('header.cart') })).toBeNull()
    expect(cartQuery).toHaveBeenCalledWith(undefined, { skip: true })
  })

  it('nothing that would trap a fixed watermark wraps the page, and the drawer stays under it', () => {
    const { container } = renderShell()
    let el: HTMLElement | null = screen.getByText('page body')
    while (el && el !== container) {
      expect(el.className ?? '').not.toMatch(/\b(transform|filter|backdrop-|contain-|translate-|rotate-|scale-|blur)/)
      el = el.parentElement
    }
    fireEvent.click(screen.getByRole('button', { name: i18n.t('shell.openMenu') }))
    const drawer = screen.getByRole('dialog')
    expect(drawer.className).toContain('z-20')
  })
})
