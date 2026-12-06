import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CreditCard, Wallet, Smartphone, ShieldCheck, Loader2,
  CheckCircle2, Clock, ArrowRight, ShoppingCart,
} from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { useGetCartQuery, useCheckoutMutation, useGetOrderQuery } from '@/services/paymentsApi'
import { formatPrice } from '@/lib/format'
import type { Order } from '@/types/api'
import { BRAND } from '@client/brand'
import { useTranslation } from 'react-i18next'
import { PaymentProof } from '@/components/orders/PaymentProof'
import { useFlag } from '@/lib/flags'
import { useUiVersion } from '@/lib/uiVersion'
import { CheckoutPageV2 } from './v2/shop/CheckoutPageV2'

const PAYMENT_METHODS = [
  { code: 'DUMMY_CARD', icon: CreditCard },
  { code: 'DUMMY_WALLET', icon: Wallet },
  { code: 'INSTAPAY', icon: Smartphone },
] as const

// ── Dummy card form (cosmetic — never sent to the server) ────────────────────

function DummyCardForm() {
  const [number, setNumber] = useState('')
  const [name, setName] = useState('')
  const [expiry, setExpiry] = useState('')
  const { t } = useTranslation()
  const [cvv, setCvv] = useState('')

  const inputCls =
    'w-full h-11 rounded-xl border border-border bg-background px-4 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-gold/40 transition-shadow'

  return (
    <div className="mt-4 space-y-3 border-t border-border pt-4">
      <div>
        <label className="text-xs font-medium text-muted-foreground mb-1 block">{t('checkout.card.number')}</label>
        <input
          value={number}
          onChange={(e) =>
            setNumber(
              e.target.value.replace(/\D/g, '').slice(0, 16).replace(/(.{4})/g, '$1 ').trim(),
            )
          }
          inputMode="numeric"
          dir="ltr"
          placeholder="4242 4242 4242 4242"
          className={`${inputCls} text-left tabular-nums`}
        />
      </div>
      <div>
        <label className="text-xs font-medium text-muted-foreground mb-1 block">{t('checkout.card.name')}</label>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="AHMED MOHAMED"
          className={inputCls}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-medium text-muted-foreground mb-1 block">{t('checkout.card.expiry')}</label>
          <input
            value={expiry}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, '').slice(0, 4)
              setExpiry(v.length > 2 ? `${v.slice(0, 2)}/${v.slice(2)}` : v)
            }}
            dir="ltr"
            placeholder="MM/YY"
            className={`${inputCls} text-left tabular-nums`}
          />
        </div>
        <div>
          <label className="text-xs font-medium text-muted-foreground mb-1 block">CVV</label>
          <input
            value={cvv}
            onChange={(e) => setCvv(e.target.value.replace(/\D/g, '').slice(0, 3))}
            dir="ltr"
            placeholder="123"
            className={`${inputCls} text-left tabular-nums`}
          />
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
        <ShieldCheck className="w-3.5 h-3.5 text-astral" />
        {t('checkout.sandbox')}
      </p>
    </div>
  )
}

// ── Confirmation view (after placing the order) ──────────────────────────────

function OrderPlaced({ order: placed }: { order: Order }) {
  const { t } = useTranslation()
  const { data: live } = useGetOrderQuery(placed.id) // refreshes after the proof upload
  const order = live ?? placed
  return (
    <div className="max-w-lg mx-auto text-center py-10">
      <div className="w-16 h-16 rounded-full bg-emerald-500/10 flex items-center justify-center mx-auto mb-5">
        <CheckCircle2 className="w-9 h-9 text-emerald-500" />
      </div>
      <h1 className="text-xl font-bold text-foreground mb-2">{t('checkout.placed.title')}</h1>
      <p className="text-sm text-muted-foreground leading-relaxed mb-6">
        {t('checkout.placed.orderNo')} <span className="font-bold text-foreground tabular-nums" dir="ltr">#{order.reference}</span>.
        {t('checkout.placed.body', { team: BRAND.copy.teamName })}
      </p>

      <div className="rounded-2xl border border-border bg-card p-5 text-start mb-6">
        <div className="flex items-center gap-2 text-amber-600 dark:text-amber-500 mb-3">
          <Clock className="w-4 h-4" />
          <span className="text-sm font-bold">{order.status_display}</span>
        </div>
        <div className="space-y-2">
          {order.items.map((it) => (
            <div key={it.id} className="flex items-center justify-between text-sm">
              <span className="text-foreground line-clamp-1">{it.title}</span>
              <span className="text-muted-foreground tabular-nums whitespace-nowrap">{formatPrice(it.price)}</span>
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between border-t border-border pt-3 mt-3">
          <span className="font-bold text-foreground">{t('cart.total')}</span>
          <span className="font-black text-gold tabular-nums">{formatPrice(order.total_amount)}</span>
        </div>
        {order.status === 'PENDING' && <div className="-mx-5 -mb-5 mt-4"><PaymentProof order={order} /></div>}
      </div>

      <div className="flex flex-col sm:flex-row gap-3 justify-center">
        <Link
          to="/orders"
          className="h-11 px-6 rounded-xl bg-chosen-blue text-concrete-white font-bold text-sm hover:bg-atlantic transition flex items-center justify-center gap-2"
        >
          {t('orders.title')}
        </Link>
        <Link
          to="/courses"
          className="h-11 px-6 rounded-xl border border-border text-foreground font-medium text-sm hover:bg-accent transition flex items-center justify-center gap-2"
        >
          {t('cart.continue')}
        </Link>
      </div>
    </div>
  )
}

// ── Page ─────────────────────────────────────────────────────────────────────

function CheckoutPageV1() {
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
        <OrderPlaced order={placedOrder} />
      </DashboardLayout>
    )
  }

  return (
    <DashboardLayout>
      <nav className="flex items-center gap-2 text-sm text-muted-foreground mb-5">
        <Link to={cartOn ? '/cart' : '/courses'} className="hover:text-gold transition-colors flex items-center gap-1">
          <ArrowRight className="w-4 h-4 ltr:rotate-180" />
          {cartOn ? t('checkout.cart') : t('nav.courses')}
        </Link>
        <span className="opacity-40">/</span>
        <span className="text-foreground font-medium">{t('cart.checkout')}</span>
      </nav>

      {isLoading && (
        <div className="grid lg:grid-cols-3 gap-6 animate-pulse">
          <div className="lg:col-span-2 h-72 rounded-2xl bg-accent" />
          <div className="h-72 rounded-2xl bg-accent" />
        </div>
      )}

      {!isLoading && items.length === 0 && (
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground border border-dashed border-border rounded-2xl">
          <ShoppingCart className="w-12 h-12 mb-4 opacity-30" />
          <p className="font-medium">{t('checkout.noCourses')}</p>
          <Link to="/courses" className="mt-3 text-sm text-gold hover:underline cursor-pointer">
            {t('orders.browse')}
          </Link>
        </div>
      )}

      {!isLoading && items.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Payment methods */}
          <div className="lg:col-span-2">
            <h2 className="font-bold text-foreground mb-4">{t('checkout.method')}</h2>
            <div className="space-y-3">
              {PAYMENT_METHODS.map(({ code, icon: Icon }) => {
                const label = t(`checkout.methods.${code}.label`)
                const hint = t(`checkout.methods.${code}.hint`)
                const active = method === code
                return (
                  <label
                    key={code}
                    className={`flex items-center gap-3 p-4 rounded-2xl border cursor-pointer transition-all ${
                      active
                        ? 'border-gold bg-gold/5 ring-1 ring-gold/40'
                        : 'border-border bg-card hover:border-gold/40'
                    }`}
                  >
                    <input
                      type="radio"
                      name="payment"
                      value={code}
                      checked={active}
                      onChange={() => setMethod(code)}
                      className="sr-only"
                    />
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${
                        active ? 'bg-gold text-chosen-blue' : 'bg-accent text-muted-foreground'
                      }`}
                    >
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="flex-1">
                      <p className="font-bold text-sm text-foreground">{label}</p>
                      <p className="text-xs text-muted-foreground">{hint}</p>
                    </div>
                    <span
                      className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                        active ? 'border-gold' : 'border-border'
                      }`}
                    >
                      {active && <span className="w-2.5 h-2.5 rounded-full bg-gold" />}
                    </span>
                  </label>
                )
              })}
            </div>

            {method === 'DUMMY_CARD' && <DummyCardForm />}
          </div>

          {/* Summary + pay */}
          <div className="lg:sticky lg:top-6 h-fit rounded-2xl border border-border bg-card p-6">
            <h2 className="font-bold text-foreground mb-4">{t('cart.summary')}</h2>
            <div className="space-y-2 mb-3">
              {items.map((it) => (
                <div key={it.id} className="flex items-center justify-between text-sm">
                  <span className="text-foreground line-clamp-1">{it.course.title}</span>
                  <span className="text-muted-foreground tabular-nums whitespace-nowrap">
                    {formatPrice(it.course.price)}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-border pt-3">
              <span className="font-bold text-foreground">{t('cart.total')}</span>
              <span className="text-xl font-black text-gold tabular-nums">{formatPrice(cart?.total)}</span>
            </div>

            {error && (
              <p className="mt-3 text-xs text-destructive bg-destructive/10 rounded-lg px-3 py-2">{error}</p>
            )}

            <button
              onClick={handlePay}
              disabled={placing}
              className="mt-5 w-full h-12 rounded-xl bg-gold text-chosen-blue font-bold text-sm hover:brightness-95 transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {placing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  {t('checkout.confirm', { amount: formatPrice(cart?.total) })}
                </>
              )}
            </button>
            <p className="text-[11px] text-muted-foreground text-center mt-3 leading-relaxed">
              {t('checkout.terms')}
            </p>
          </div>
        </div>
      )}
    </DashboardLayout>
  )
}

/** ui_v2 picks the redesigned screen (docs/design/redesign.md §6.2); otherwise the current one, unchanged. */
export default function CheckoutPage() {
  return useUiVersion() === 'v2' ? <CheckoutPageV2 /> : <CheckoutPageV1 />
}
