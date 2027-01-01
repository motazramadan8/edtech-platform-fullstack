/**
 * The redesigned cart, checkout and orders (ui_v2). Every behaviour test runs twice, on the current screen
 * (v1) and on the redesigned one (v2), with the same assertions: the same requests with the same bodies, the
 * same validation and error texts, the same links and redirects, and the same `cart` flag effect.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Cart, Order } from '@/types/api'

const state = vi.hoisted(() => ({
  cartFlag: true,
  cart: undefined as unknown,
  orders: undefined as unknown,
  order: undefined as unknown,
  checkoutResult: undefined as unknown as { ok: boolean; value: unknown },
  uploadResult: undefined as unknown as { ok: boolean; value: unknown },
}))
const calls = vi.hoisted(() => ({
  getCart: vi.fn(), getOrders: vi.fn(), getOrder: vi.fn(), remove: vi.fn(), clear: vi.fn(), checkout: vi.fn(),
  upload: vi.fn(), flag: vi.fn(),
}))
const settle = (r: { ok: boolean; value: unknown }) => ({ unwrap: () => (r.ok ? Promise.resolve(r.value) : Promise.reject(r.value)) })

vi.mock('@/lib/flags', () => ({ useFlag: (name: string) => { calls.flag(name); return name === 'cart' ? state.cartFlag : false } }))
vi.mock('@/components/dashboard/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="layout">{children}</div>,
}))
vi.mock('@/services/paymentsApi', () => ({
  useGetCartQuery: (...a: unknown[]) => { calls.getCart(...a); return { data: state.cart, isLoading: false } },
  useGetOrdersQuery: (...a: unknown[]) => { calls.getOrders(...a); return { data: state.orders, isLoading: false } },
  useGetOrderQuery: (id: number) => { calls.getOrder(id); return { data: state.order } },
  useRemoveFromCartMutation: () => [(id: number) => { calls.remove(id); return settle({ ok: true, value: {} }) }, { isLoading: false }],
  useClearCartMutation: () => [() => { calls.clear(); return settle({ ok: true, value: {} }) }, { isLoading: false }],
  useCheckoutMutation: () => [(body: unknown) => { calls.checkout(body); return settle(state.checkoutResult) }, { isLoading: false }],
  useUploadOrderProofMutation: () => [(body: unknown) => { calls.upload(body); return settle(state.uploadResult) }, { isLoading: false }],
}))

import i18n from '@/i18n'
import { formatPrice } from '@/lib/format'
import { UiVersionContext, type UiVersion } from '@/lib/uiVersion'
import CartPage from '../../CartPage'
import CheckoutPage from '../../CheckoutPage'
import OrdersPage from '../../OrdersPage'

const NOW = '2026-01-15T09:00:00Z'
const CART: Cart = {
  id: 1, total: '500.00', item_count: 2, updated_at: NOW, items: [
    { id: 1, added_at: NOW, course: { id: 3, title: 'Course C', thumbnail: null, price: '300.00', is_free: false, english_level_name: null, module_count: 2 } },
    { id: 2, added_at: NOW, course: { id: 4, title: 'Course D', thumbnail: null, price: '200.00', is_free: false, english_level_name: 'B1', module_count: 4 } },
  ],
}
const order = (extra: Partial<Order> = {}): Order => ({
  id: 70, reference: 'ORD-70', status: 'PENDING', status_display: 'Pending', payment_method: 'INSTAPAY',
  payment_method_display: 'InstaPay', total_amount: '500.00', created_at: NOW, paid_at: null,
  items: [{ id: 1, course_id: 3, title: 'Course C', price: '300.00', thumbnail: null }, { id: 2, course_id: null, title: 'Old item', price: '200.00', thumbnail: null }],
  proof_status: 'NONE', proof_url: null, proof_uploaded_at: null, proof_rejection_reason: '', payment_reference: '',
  payment_details: { instapay: 'fixture@instapay', wallet: '01000000009', instructions: 'حوّل على 0100 000 0009' }, ...extra,
})

function Where() {
  const l = useLocation()
  return <p data-testid="where">{l.pathname}</p>
}
function renderAt(path: string, element: React.ReactNode, version: UiVersion) {
  return render(
    <UiVersionContext.Provider value={version}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={path} element={element} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </UiVersionContext.Provider>,
  )
}
const payLabel = () => i18n.t('checkout.confirm', { amount: formatPrice('500.00') })
const hrefs = () => screen.queryAllByRole('link').map((a) => a.getAttribute('href'))

beforeEach(() => {
  state.cartFlag = true
  state.cart = CART
  state.orders = [order(), order({ id: 71, reference: 'ORD-71', status: 'PAID', status_display: 'Paid', proof_status: 'ACCEPTED', payment_details: null })]
  state.order = undefined
  state.checkoutResult = { ok: true, value: order() }
  state.uploadResult = { ok: true, value: order({ proof_status: 'SUBMITTED' }) }
  Object.values(calls).forEach((c) => c.mockClear())
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:fixture')
})
afterEach(cleanup)

describe.each(['v1', 'v2'] as const)('cart (/cart), %s', (version) => {
  it('lists the cart, removes one course, clears the cart and goes to /checkout', async () => {
    renderAt('/cart', <CartPage />, version)
    expect(screen.getAllByText('Course C').length).toBeGreaterThan(0)
    expect(hrefs()).toEqual(expect.arrayContaining(['/courses/3', '/courses/4', '/courses']))
    fireEvent.click(screen.getAllByRole('button', { name: i18n.t('cart.remove') })[1])
    expect(calls.remove).toHaveBeenCalledWith(4)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('cart.clear') }))
    expect(calls.clear).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('cart.checkout') }))
    expect(screen.getByTestId('where')).toHaveTextContent('/checkout')
    expect(calls.flag).not.toHaveBeenCalled() // the route's FlagRoute gates /cart; the page reads no flag
  })

  it('an empty cart offers the courses list', () => {
    state.cart = { ...CART, items: [], item_count: 0, total: '0.00' }
    renderAt('/cart', <CartPage />, version)
    expect(screen.getByText(i18n.t('cart.empty'))).toBeInTheDocument()
    expect(hrefs()).toEqual(['/courses'])
    expect(screen.queryByRole('button', { name: i18n.t('cart.clear') })).toBeNull()
  })
})

describe.each(['v1', 'v2'] as const)('checkout (/checkout), %s', (version) => {
  it('pays with the default method: the same request body, then the confirmation with the proof upload', async () => {
    renderAt('/checkout', <CheckoutPage />, version)
    expect(calls.flag).toHaveBeenCalledWith('cart')
    expect(hrefs()).toContain('/cart')
    fireEvent.click(screen.getByRole('button', { name: payLabel() }))
    await screen.findByText(i18n.t('checkout.placed.title'))
    expect(calls.checkout).toHaveBeenCalledWith({ payment_method: 'DUMMY_CARD' })
    expect(calls.getOrder).toHaveBeenCalledWith(70)
    expect(hrefs()).toEqual(expect.arrayContaining(['/orders', '/courses']))
    expect(screen.getByRole('button', { name: i18n.t('payment.send') })).toBeDisabled()
  })

  it('a chosen method is sent; the card form is never sent', async () => {
    renderAt('/checkout', <CheckoutPage />, version)
    const radios = screen.getAllByRole('radio')
    expect(radios.map((r) => (r as HTMLInputElement).value)).toEqual(['DUMMY_CARD', 'DUMMY_WALLET', 'INSTAPAY'])
    expect(screen.getByPlaceholderText('4242 4242 4242 4242')).toBeInTheDocument()
    fireEvent.click(radios[2])
    expect(screen.queryByPlaceholderText('4242 4242 4242 4242')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: payLabel() }))
    await waitFor(() => expect(calls.checkout).toHaveBeenCalledWith({ payment_method: 'INSTAPAY' }))
  })

  it('a failed order shows the server detail, or the generic text', async () => {
    state.checkoutResult = { ok: false, value: { data: { detail: 'Fixture server error' } } }
    renderAt('/checkout', <CheckoutPage />, version)
    const pay = screen.getByRole('button', { name: payLabel() })
    fireEvent.click(pay)
    expect(await screen.findByText('Fixture server error')).toBeInTheDocument()
    state.checkoutResult = { ok: false, value: { status: 500 } }
    fireEvent.click(pay)
    expect(await screen.findByText(i18n.t('checkout.failed'))).toBeInTheDocument()
    expect(screen.queryByText(i18n.t('checkout.placed.title'))).toBeNull()
  })

  it('with the cart flag off, "back" goes to /courses', () => {
    state.cartFlag = false
    renderAt('/checkout', <CheckoutPage />, version)
    expect(hrefs()).toContain('/courses')
    expect(hrefs()).not.toContain('/cart')
  })

  it('an empty cart offers the courses list and no pay button', () => {
    state.cart = { ...CART, items: [], item_count: 0, total: '0.00' }
    renderAt('/checkout', <CheckoutPage />, version)
    expect(screen.getByText(i18n.t('checkout.noCourses'))).toBeInTheDocument()
    expect(screen.queryAllByRole('radio')).toHaveLength(0)
  })
})

describe('order dates', () => {
  const long = (locale: string) => new Date(NOW).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' })
  afterEach(() => { void i18n.changeLanguage('ar') })

  it('v2 shows them in the interface language (owner decision, §5)', async () => {
    await i18n.changeLanguage('en')
    renderAt('/orders', <OrdersPage />, 'v2')
    expect(screen.getAllByText(long('en-GB')).length).toBeGreaterThan(0)
    expect(screen.queryByText(long('ar-EG-u-nu-latn'))).toBeNull()
    cleanup()
    await i18n.changeLanguage('ar')
    renderAt('/orders', <OrdersPage />, 'v2')
    expect(screen.getAllByText(long('ar-EG-u-nu-latn')).length).toBeGreaterThan(0)
  })

  it('v1 keeps its fixed Arabic date in either language', async () => {
    await i18n.changeLanguage('en')
    renderAt('/orders', <OrdersPage />, 'v1')
    expect(screen.getAllByText(long('ar-EG-u-nu-latn')).length).toBeGreaterThan(0)
  })
})

describe.each(['v1', 'v2'] as const)('orders and the payment proof (/orders), %s', (version) => {
  it('lists every order with its items, links and states', () => {
    renderAt('/orders', <OrdersPage />, version)
    expect(calls.getOrders).toHaveBeenCalled()
    expect(screen.getByText('#ORD-70')).toBeInTheDocument()
    expect(screen.getByText('#ORD-71')).toBeInTheDocument()
    expect(hrefs()).toEqual(['/courses/3', '/courses/3']) // the item without a course has no link
    expect(screen.getAllByText('Old item')).toHaveLength(2)
    expect(screen.getByText(i18n.t('payment.accepted'))).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: i18n.t('payment.send') })).toHaveLength(1) // only the unpaid order
    expect(screen.getByText('fixture@instapay')).toBeInTheDocument()
    expect(screen.getByText('0100 000 0009', { selector: 'bdo[dir="ltr"]' }).parentElement).toHaveTextContent('حوّل على 0100 000 0009')
  })

  it('validates the file exactly as today and uploads with the same fields', async () => {
    state.orders = [order()]
    const { container } = renderAt('/orders', <OrdersPage />, version)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(input.accept).toBe('image/jpeg,image/png,image/webp,application/pdf')
    const send = screen.getByRole('button', { name: i18n.t('payment.send') })

    fireEvent.change(input, { target: { files: [new File(['x'], 'a.gif', { type: 'image/gif' })] } })
    expect(screen.getByRole('alert')).toHaveTextContent(i18n.t('payment.badType'))
    const big = new File(['x'], 'b.png', { type: 'image/png' })
    Object.defineProperty(big, 'size', { value: 8 * 1024 * 1024 + 1 })
    fireEvent.change(input, { target: { files: [big] } })
    expect(screen.getByRole('alert')).toHaveTextContent(i18n.t('payment.tooBig', { mb: 8 }))
    expect(send).toBeDisabled()

    const ok = new File(['x'], 'proof.pdf', { type: 'application/pdf' })
    fireEvent.change(input, { target: { files: [ok] } })
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.change(screen.getByLabelText(i18n.t('payment.reference')), { target: { value: '  REF-1  ' } })
    fireEvent.click(send)
    await waitFor(() => expect(calls.upload).toHaveBeenCalledWith({ id: 70, proof: ok, payment_reference: 'REF-1' }))
  })

  it('an empty reference is not sent; a server field error is shown as is', async () => {
    state.orders = [order()]
    state.uploadResult = { ok: false, value: { data: { proof: ['Fixture field error'] } } }
    const { container } = renderAt('/orders', <OrdersPage />, version)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    const ok = new File(['x'], 'p.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [ok] } })
    fireEvent.click(screen.getByRole('button', { name: i18n.t('payment.send') }))
    await waitFor(() => expect(calls.upload).toHaveBeenCalledWith({ id: 70, proof: ok, payment_reference: undefined }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Fixture field error')
  })

  it('a submitted proof is under review and can be replaced; a rejected one shows the reason and the form', () => {
    state.orders = [
      order({ proof_status: 'SUBMITTED', proof_url: '/media/proof.png' }),
      order({ id: 72, reference: 'ORD-72', proof_status: 'REJECTED', proof_rejection_reason: 'Fixture blurry' }),
    ]
    renderAt('/orders', <OrdersPage />, version)
    expect(screen.getByText(i18n.t('payment.underReview'))).toBeInTheDocument()
    expect(screen.getByRole('link', { name: i18n.t('payment.viewProof') })).toHaveAttribute('href', '/media/proof.png')
    expect(screen.getByText('Fixture blurry')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: i18n.t('payment.send') })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('payment.replace') }))
    expect(screen.getAllByRole('button', { name: i18n.t('payment.send') })).toHaveLength(2)
    expect(screen.getByRole('button', { name: i18n.t('payment.cancel') })).toBeInTheDocument()
  })

  it('no orders: the courses link', () => {
    state.orders = []
    renderAt('/orders', <OrdersPage />, version)
    expect(screen.getByText(i18n.t('orders.empty'))).toBeInTheDocument()
    expect(hrefs()).toEqual(['/courses'])
  })
})

describe('ui_v2 picks the screen', () => {
  it.each([
    ['/cart', <CartPage />, 'cart-v2'],
    ['/checkout', <CheckoutPage />, 'checkout-v2'],
    ['/orders', <OrdersPage />, 'orders-v2'],
  ] as const)('%s', (path, element, id) => {
    const { container, unmount } = renderAt(path, element, 'v2')
    expect(container.querySelector(`[data-screen="${id}"]`)).not.toBeNull()
    unmount()
    const v1 = renderAt(path, element, 'v1')
    expect(v1.container.querySelector('[data-screen]')).toBeNull()
    expect(within(v1.container).getByTestId('layout')).toBeInTheDocument()
  })
})
