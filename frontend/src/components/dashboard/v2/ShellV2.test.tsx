import { configureStore } from '@reduxjs/toolkit'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Provider } from 'react-redux'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const flags = vi.hoisted(() => ({ cart: true }))
const cartQuery = vi.hoisted(() => vi.fn(() => ({ data: { item_count: 2 } })))
vi.mock('@/lib/flags', () => ({ useFlag: (name: 'cart') => flags[name] }))
vi.mock('@/services/paymentsApi', () => ({ useGetCartQuery: cartQuery }))
vi.mock('@/lib/session', () => ({ logout: vi.fn() }))
const featureList = vi.hoisted(() => ({ value: ['exams'] as string[] | undefined, loading: false }))
vi.mock('@/services/featuresApi', () => ({ useFeaturesQuery: () => ({ data: featureList.value, isLoading: featureList.loading }) }))
vi.mock('@/services/authApi', () => ({ useMeQuery: () => ({ data: { id: 1, display_name: 'Test Student', phone_number: '01000000000' } }) }))

import i18n from '@/i18n'
import { ShellV2 } from './ShellV2'

const store = configureStore({
  reducer: { auth: () => ({ token: 't', user: { id: 1, display_name: 'Test Student', phone_number: '01000000000' } }) },
})

function Where() {
  const { pathname, search } = useLocation()
  return <output data-testid="where">{pathname + search}</output>
}

function renderShell(path = '/dashboard') {
  return render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[path]}><ShellV2><p>page body</p><Where /></ShellV2></MemoryRouter>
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

  it('no results link once the server says exams is off; kept while the list loads', () => {
    featureList.value = []
    renderShell()
    let hrefs = within(screen.getAllByRole('navigation')[0]).getAllByRole('link').map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual(['/dashboard', '/courses', '/orders', '/account'])
    cleanup()
    featureList.loading = true
    renderShell()
    hrefs = within(screen.getAllByRole('navigation')[0]).getAllByRole('link').map((a) => a.getAttribute('href'))
    expect(hrefs).toContain('/results')
    featureList.value = ['exams']
    featureList.loading = false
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

  it('search sits in the top bar and opens the courses page with the text, adding no request', () => {
    renderShell()
    const header = screen.getByRole('banner')
    const box = within(header).getByRole('searchbox', { name: i18n.t('courses.search') })
    fireEvent.change(box, { target: { value: ' fixture a ' } })
    fireEvent.submit(within(header).getByRole('search'))
    expect(screen.getByTestId('where')).toHaveTextContent('/courses?search=fixture%20a')
  })

  it('an empty search opens the courses page itself', () => {
    renderShell()
    fireEvent.submit(screen.getByRole('search'))
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/courses$/)
  })

  it('on /courses the field is the page search: it shows ?search= and edits it as you type', () => {
    renderShell('/courses?search=grammar')
    const box = screen.getByRole('searchbox')
    expect(box).toHaveValue('grammar')
    fireEvent.change(box, { target: { value: 'vocab' } })
    expect(screen.getByTestId('where')).toHaveTextContent('/courses?search=vocab')
    expect(box).toHaveValue('vocab')
    fireEvent.change(box, { target: { value: '' } })
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/courses$/)
    fireEvent.submit(screen.getByRole('search'))
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/courses$/)
  })

  it('a search from another page clears the field once it has opened /courses', () => {
    renderShell('/results')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'b' } })
    fireEvent.submit(screen.getByRole('search'))
    expect(screen.getByTestId('where')).toHaveTextContent('/courses?search=b')
    expect(screen.getByRole('searchbox')).toHaveValue('b') // now the page's own ?search=
  })

  it('parents have no courses page, so no search', () => {
    localStorage.setItem('userType', 'PARENT')
    renderShell('/parent-dashboard')
    expect(screen.queryByRole('search')).toBeNull()
  })
})
