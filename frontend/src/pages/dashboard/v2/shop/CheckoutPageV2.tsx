import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, Clock, CreditCard, Loader2, ShieldCheck, ShoppingCart, Smartphone, Wallet } from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { Button, Card, EmptyState, IconBox, PageHeader, Skeleton, buttonClass } from '@/components/kit'
import { useFlag } from '@/lib/flags'
import { formatPrice } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useCheckoutMutation, useGetCartQuery, useGetOrderQuery } from '@/services/paymentsApi'
import type { Cart, Order } from '@/types/api'
import { BRAND } from '@client/brand'
import { PaymentProofV2 } from './PaymentProofV2'

// The same three methods, in the same order, with the same default (DUMMY_CARD) as CheckoutPage.
const PAYMENT_METHODS = [
  { code: 'DUMMY_CARD', icon: CreditCard },
  { code: 'DUMMY_WALLET', icon: Wallet },
  { code: 'INSTAPAY', icon: Smartphone },
] as const

/**
 * /checkout in the redesign (ui_v2). Behaviour is CheckoutPage's, line for line: the same `cart` flag read
 * inside the page (it only picks where "back" goes: the cart, or /courses), the same cart call, the same
 * checkout request (`{ payment_method }` only: the card form is cosmetic and never sent), the same error text,
 * and after the order the same confirmation with the payment proof upload, the order refreshed by
 * `getOrder(id)`, and the links to /orders and /courses. No redirect is added or removed.
 */
export function CheckoutPageV2() {
  const { t } = useTranslation()
  const { data: cart, isLoading } = useGetCartQuery()
  const cartOn = useFlag('cart')
  const [checkout, { isLoading: placing }] = useCheckoutMutation()

  const [method, setMethod] = useState<string>('DUMMY_CARD')
  const [placedOrder, setPlacedOrder] = useState<Order | null>(null)
  const [error, setError] = useState<string | null>(null)

  const items = cart?.items ?? []

  async function handlePay() {
    setError(null)
    try {
      const order = await checkout({ payment_method: method }).unwrap()
      setPlacedOrder(order)
    } catch (e) {
      const detail = (e as { data?: { detail?: string } })?.data?.detail
      setError(detail || t('checkout.failed'))
    }
  }

  if (placedOrder) {
    return (
      <DashboardLayout>
        <OrderPlacedV2 order={placedOrder} />
      </DashboardLayout>
    )
  }

  return (
    <DashboardLayout>
      <div data-screen="checkout-v2" className="flex flex-col gap-7">
        <PageHeader
          title={t('cart.checkout')}
          back={cartOn ? '/cart' : '/courses'}
          crumbs={[{ label: cartOn ? t('checkout.cart') : t('nav.courses'), to: cartOn ? '/cart' : '/courses' }, { label: t('cart.checkout') }]}
        />

        {isLoading && (
          <div aria-busy="true" className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            <Skeleton className="h-72 rounded-3xl" /><Skeleton className="h-72 rounded-3xl" />
          </div>
        )}

        {!isLoading && items.length === 0 && (
          <EmptyState icon={<ShoppingCart className="h-7 w-7" />} title={t('checkout.noCourses')}
            action={<Link to="/courses" className={buttonClass('outline')}>{t('orders.browse')}</Link>} />
        )}

        {!isLoading && items.length > 0 && (
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            <section aria-labelledby="checkout-method" className="flex flex-col gap-4">
              <h2 id="checkout-method" className="m-0 font-ui-display text-[19px] font-bold text-ui-ink">{t('checkout.method')}</h2>
              <PaymentMethodsV2 method={method} onChange={setMethod} />
              {method === 'DUMMY_CARD' && <DummyCardFormV2 />}
            </section>
            <CheckoutSummaryV2 cart={cart} error={error} placing={placing} onPay={handlePay} />
          </div>
        )}
      </div>
    </DashboardLayout>
  )
}

/** The payment methods as a radio group (native radios, so the keyboard works as before). */
export function PaymentMethodsV2({ method, onChange }: { method: string; onChange: (code: string) => void }) {
  const { t } = useTranslation()
  return (
    <div role="radiogroup" aria-labelledby="checkout-method" className="flex flex-col gap-3">
      {PAYMENT_METHODS.map(({ code, icon: Icon }) => {
        const active = method === code
        return (
          <label key={code} data-method={code}
            className={cn('flex cursor-pointer items-center gap-3.5 rounded-[22px] bg-ui-card shadow-ui-card p-4 transition-shadow has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ui-primary-ink',
              active ? 'outline-[2.5px] outline -outline-offset-[2.5px] outline-ui-primary' : 'hover:shadow-ui')}>
            <input type="radio" name="payment" value={code} checked={active} onChange={() => onChange(code)} className="sr-only" />
            <IconBox tone={active ? 'primary' : 'neutral'}><Icon className="h-5 w-5" /></IconBox>
            <span className="flex flex-1 flex-col">
              <span className="text-[15px] font-bold text-ui-ink">{t(`checkout.methods.${code}.label`)}</span>
              <span className="text-[13px] text-ui-ink-muted">{t(`checkout.methods.${code}.hint`)}</span>
            </span>
            <span aria-hidden="true" className={cn('flex h-5 w-5 items-center justify-center rounded-full border-2', active ? 'border-ui-primary-ink' : 'border-ui-line-strong')}>
              {active && <span className="h-2.5 w-2.5 rounded-full bg-ui-primary-ink" />}
            </span>
          </label>
        )
      })}
    </div>
  )
}

// The demo card form: cosmetic, never sent to the server (as in CheckoutPage).
function DummyCardFormV2() {
  const { t } = useTranslation()
  const [number, setNumber] = useState('')
  const [name, setName] = useState('')
  const [expiry, setExpiry] = useState('')
  const [cvv, setCvv] = useState('')
  const inputCls = 'h-12 w-full rounded-2xl border border-ui-line-strong bg-ui-card px-4 text-sm text-ui-ink outline-none placeholder:text-ui-ink-muted focus-visible:outline-2 focus-visible:outline-ui-primary-ink'
  const label = 'mb-1 block text-[13px] font-medium text-ui-ink-soft'
  return (
    <Card className="flex flex-col gap-3 p-5">
      <label>
        <span className={label}>{t('checkout.card.number')}</span>
        <input value={number} inputMode="numeric" dir="ltr" placeholder="4242 4242 4242 4242" className={cn(inputCls, 'text-left tabular-nums')}
          onChange={(e) => setNumber(e.target.value.replace(/\D/g, '').slice(0, 16).replace(/(.{4})/g, '$1 ').trim())} />
      </label>
      <label>
        <span className={label}>{t('checkout.card.name')}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="AHMED MOHAMED" className={inputCls} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className={label}>{t('checkout.card.expiry')}</span>
          <input value={expiry} dir="ltr" placeholder="MM/YY" className={cn(inputCls, 'text-left tabular-nums')}
            onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 4); setExpiry(v.length > 2 ? `${v.slice(0, 2)}/${v.slice(2)}` : v) }} />
        </label>
        <label>
          <span className={label}>CVV</span>
          <input value={cvv} dir="ltr" placeholder="123" className={cn(inputCls, 'text-left tabular-nums')}
            onChange={(e) => setCvv(e.target.value.replace(/\D/g, '').slice(0, 3))} />
        </label>
      </div>
      <p className="m-0 flex items-center gap-1.5 text-xs text-ui-ink-muted">
        <ShieldCheck aria-hidden="true" className="h-4 w-4 text-ui-primary-ink" />{t('checkout.sandbox')}
      </p>
    </Card>
  )
}

/** The order summary and the pay button (the purchase part). */
export function CheckoutSummaryV2({ cart, error, placing, onPay }: {
  cart: Cart | undefined; error: string | null; placing: boolean; onPay: () => void
}) {
  const { t } = useTranslation()
  return (
    <Card data-checkout-summary="" className="flex flex-col gap-3 p-6 lg:sticky lg:top-6">
      <h2 className="m-0 font-ui-display text-[19px] font-bold">{t('cart.summary')}</h2>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {(cart?.items ?? []).map((it) => (
          <li key={it.id} className="flex items-center justify-between gap-3 text-sm">
            <span className="line-clamp-1 text-ui-ink" dir="auto">{it.course.title}</span>
            <span className="whitespace-nowrap tabular-nums text-ui-ink-soft">{formatPrice(it.course.price)}</span>
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-between border-t border-ui-line pt-3">
        <span className="font-bold">{t('cart.total')}</span>
        <b className="font-ui-display text-[24px] tabular-nums text-ui-primary-ink">{formatPrice(cart?.total)}</b>
      </div>
      {error && <p role="alert" className="m-0 rounded-xl bg-ui-bad-bg px-3 py-2 text-[13px] text-ui-bad">{error}</p>}
      <Button variant="accent" className="mt-2 w-full" onClick={onPay} disabled={placing}>
        {placing ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
          : <><ShieldCheck aria-hidden="true" className="h-4 w-4" />{t('checkout.confirm', { amount: formatPrice(cart?.total) })}</>}
      </Button>
      <p className="m-0 text-center text-xs leading-relaxed text-ui-ink-muted">{t('checkout.terms')}</p>
    </Card>
  )
}

/** After the order: the same confirmation as OrderPlaced, refreshed by getOrder(id) after the proof upload. */
function OrderPlacedV2({ order: placed }: { order: Order }) {
  const { t } = useTranslation()
  const { data: live } = useGetOrderQuery(placed.id)
  const order = live ?? placed
  return (
    <div data-screen="order-placed-v2" className="mx-auto flex w-full max-w-xl flex-col items-center gap-6 py-6 text-center">
      <IconBox tone="good" size="lg"><CheckCircle2 className="h-9 w-9" /></IconBox>
      <div className="flex flex-col gap-2">
        <h1 className="m-0 font-ui-display text-[26px] font-bold text-ui-ink">{t('checkout.placed.title')}</h1>
        <p className="m-0 text-[15px] leading-relaxed text-ui-ink-soft">
          {t('checkout.placed.orderNo')} <b className="tabular-nums text-ui-ink" dir="ltr">#{order.reference}</b>.
          {t('checkout.placed.body', { team: BRAND.copy.teamName })}
        </p>
      </div>
      <Card className="w-full overflow-hidden text-start">
        <div className="flex flex-col gap-3 p-5">
          <span className="flex items-center gap-2 text-sm font-bold text-ui-warn"><Clock aria-hidden="true" className="h-4 w-4" />{order.status_display}</span>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {order.items.map((it) => (
              <li key={it.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="line-clamp-1 text-ui-ink" dir="auto">{it.title}</span>
                <span className="whitespace-nowrap tabular-nums text-ui-ink-soft">{formatPrice(it.price)}</span>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between border-t border-ui-line pt-3">
            <span className="font-bold">{t('cart.total')}</span>
            <b className="tabular-nums text-ui-primary-ink">{formatPrice(order.total_amount)}</b>
          </div>
        </div>
        {order.status === 'PENDING' && <PaymentProofV2 order={order} />}
      </Card>
      <div className="flex flex-col justify-center gap-3 sm:flex-row">
        <Link to="/orders" className={buttonClass('primary')}>{t('orders.title')}</Link>
        <Link to="/courses" className={buttonClass('outline')}>{t('cart.continue')}</Link>
      </div>
    </div>
  )
}
