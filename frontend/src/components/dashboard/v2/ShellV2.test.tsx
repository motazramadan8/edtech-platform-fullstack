import { configureStore } from '@reduxjs/toolkit'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Provider } from 'react-redux'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const flags = vi.hoisted(() => ({ cart: true }))
const features = vi.hoisted(() => ({ list: ['exams', 'online_sales'] as string[] }))
const cartQuery = vi.hoisted(() => vi.fn(() => ({ data: { item_count: 2 } })))
vi.mock('@/lib/flags', () => ({ useFlag: (name: 'cart') => flags[name] }))
vi.mock('@/services/featuresApi', () => ({ useFeaturesQuery: () => ({ data: features.list, isLoading: false }) }))
vi.mock('@/services/paymentsApi', () => ({ useGetCartQuery: cartQuery }))
vi.mock('@/lib/session', () => ({ logout: vi.fn() }))
// the Khatwa signature in the nav foot reads the client config (its own tests: SupportedByKhatwa.test.tsx)
vi.mock('@/services/configApi', () => ({ useClientConfigQuery: () => ({ data: { flags: {} } }) }))
const me = vi.hoisted(() => ({ grade_label: '' }))
vi.mock('@/services/authApi', () => ({ useMeQuery: () => ({ data: { id: 1, display_name: 'Test Student', phone_number: '01000000000', grade_label: me.grade_label } }) }))

import i18n from '@/i18n'
import { BRAND } from '@client/brand'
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
  features.list = ['exams', 'online_sales']
  cartQuery.mockClear()
  localStorage.setItem('userType', 'STUDENT')
})

afterEach(cleanup)

describe('ShellV2', () => {
  it('ends the nav with the "Powered by khatwa" signature, after sign out', () => {
    renderShell('/dashboard')
    const nav = screen.getAllByRole('navigation')[0]
    const sig = nav.querySelector('[data-khatwa-supported]')
    expect(sig).not.toBeNull()
    expect(sig?.textContent).toBe(i18n.t('khatwa.supportedBy'))
    expect(within(nav as HTMLElement).getByRole('img', { name: 'khatwa' })).toBeTruthy()
    expect(nav.lastElementChild?.lastElementChild).toBe(sig)
  })

  it('links to the same destinations as the current sidebar plus the exams entry, active one marked', () => {
    renderShell('/results')
    const nav = screen.getAllByRole('navigation')[0]
    const hrefs = within(nav).getAllByRole('link').map((a) => a.getAttribute('href'))
    // the exams entry opens the existing /results page at its exam list (no exams list page exists)
    expect(hrefs).toEqual(['/dashboard', '/courses', '/results#results-all', '/results', '/orders', '/account'])
    expect(within(nav).getByRole('link', { current: 'page' })).toHaveAttribute('href', '/results')
  })

  it("the nav shows the client's whole square icon mark, not a crop of the wide logo (finding #11)", () => {
    renderShell()
    const mark = screen.getAllByRole('navigation')[0].querySelector('img[data-brand-mark]') as HTMLImageElement
    expect(mark.getAttribute('src')).toBe(BRAND.assets.iconmark)
    expect(mark).toHaveClass('object-contain')
    expect(mark.getAttribute('style')).toBeNull()
  })

  it('the exams entry is the active one on /results#results-all', () => {
    renderShell('/results#results-all')
    const nav = screen.getAllByRole('navigation')[0]
    expect(within(nav).getAllByRole('link', { current: 'page' }).map((a) => a.getAttribute('href'))).toEqual(['/results#results-all'])
  })

  it('identity card: avatar, name and grade when the account has one (no phone then)', () => {
    me.grade_label = 'Fixture grade'
    renderShell()
    const card = document.querySelector('[data-identity]') as HTMLElement
    expect(within(card).getByText('Test Student')).toBeInTheDocument()
    expect(within(card).getByText('Fixture grade')).toBeInTheDocument()
    expect(within(card).queryByText('01000000000')).toBeNull()
    expect(card.querySelector('[aria-hidden="true"]')).toHaveTextContent('T')
    me.grade_label = ''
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

  it('online_sales off (flags PR 6): no Orders item and no cart icon even with the cart flag on; no cart call', () => {
    features.list = ['exams']
    renderShell('/results')
    const hrefs = within(screen.getAllByRole('navigation')[0]).getAllByRole('link').map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual(['/dashboard', '/courses', '/results#results-all', '/results', '/account'])
    expect(screen.queryByRole('link', { name: i18n.t('header.cart') })).toBeNull()
    expect(cartQuery).toHaveBeenCalledWith(undefined, { skip: true })
  })

  it('exams off (flags PR 5): no exams entry; Results stays (the page is core, its exam part is hidden)', () => {
    features.list = ['online_sales']
    renderShell('/results')
    const hrefs = within(screen.getAllByRole('navigation')[0]).getAllByRole('link').map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual(['/dashboard', '/courses', '/results', '/orders', '/account'])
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
