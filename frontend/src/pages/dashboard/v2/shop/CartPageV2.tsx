import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, BookOpen, Loader2, ShoppingCart, Trash2 } from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { Button, Card, Chip, EmptyState, PageHeader, Skeleton, buttonClass } from '@/components/kit'
import { formatPrice, mediaUrl } from '@/lib/format'
import { useClearCartMutation, useGetCartQuery, useRemoveFromCartMutation } from '@/services/paymentsApi'
import type { Cart, CartItem } from '@/types/api'

/**
 * /cart in the redesign (ui_v2). The route keeps its `FlagRoute flag="cart"`; the page reads no flag itself,
 * like CartPage. The same calls (the cart, remove one course, clear the cart), the same links (each course,
 * /courses) and the same way on: the checkout button goes to /checkout. The cart rows and the order summary are
 * separate components, so the purchase parts can be gated together later (all-modules-behind-flags.md §8.1).
 */
export function CartPageV2() {
  const { t } = useTranslation()
  const { data: cart, isLoading } = useGetCartQuery()
  const [clearCart, { isLoading: clearing }] = useClearCartMutation()

  const items = cart?.items ?? []
  const isEmpty = !isLoading && items.length === 0

  return (
    <DashboardLayout>
      <div data-screen="cart-v2" className="flex flex-col gap-7">
        <PageHeader
          title={t('header.cart')}
          meta={cart && cart.item_count > 0 ? <span>{t('cart.courses', { count: cart.item_count })}</span> : undefined}
          actions={items.length > 0 ? (
            <Button variant="quiet" onClick={() => clearCart()} disabled={clearing}>{t('cart.clear')}</Button>
          ) : undefined}
        />

        {isLoading && (
          <div aria-busy="true" className="flex flex-col gap-3">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-3xl" />)}</div>
        )}

        {isEmpty && (
          <EmptyState icon={<ShoppingCart className="h-7 w-7" />} title={t('cart.empty')}
            action={<Link to="/courses" className={buttonClass('outline')}>{t('orders.browse')}</Link>} />
        )}

        {items.length > 0 && (
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {items.map((item) => <CartRowV2 key={item.id} item={item} />)}
            </ul>
            <CartSummaryV2 cart={cart} />
          </div>
        )}
      </div>
    </DashboardLayout>
  )
}

/** One course in the cart: thumbnail and title open the course; the bin removes it (the same call as CartRow). */
export function CartRowV2({ item }: { item: CartItem }) {
  const { t } = useTranslation()
  const [removeFromCart, { isLoading }] = useRemoveFromCartMutation()
  const thumb = mediaUrl(item.course.thumbnail)
  return (
    <li data-cart-item={item.course.id}>
      <Card className="flex items-center gap-4 p-3.5 pe-4">
        <Link to={`/courses/${item.course.id}`} tabIndex={-1} aria-hidden="true"
          className="h-16 w-20 flex-none overflow-hidden rounded-2xl bg-ui-tint-primary">
          {thumb ? <img src={thumb} alt="" className="h-full w-full object-cover" />
            : <span className="flex h-full w-full items-center justify-center text-ui-primary-ink"><BookOpen className="h-6 w-6" /></span>}
        </Link>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Link to={`/courses/${item.course.id}`} className="line-clamp-2 text-[15px] font-bold text-ui-ink hover:text-ui-primary-ink" dir="auto">
            {item.course.title}
          </Link>
          <span className="flex flex-wrap items-center gap-2 text-[13px] text-ui-ink-muted">
            {t('course.units', { count: item.course.module_count })}
            {item.course.english_level_name && <Chip tone="neutral">{item.course.english_level_name}</Chip>}
          </span>
        </div>
        <b className="whitespace-nowrap font-ui-display text-[17px] tabular-nums text-ui-ink">{formatPrice(item.course.price)}</b>
        <button type="button" onClick={() => removeFromCart(item.course.id)} disabled={isLoading} aria-label={t('cart.remove')}
          className="flex h-11 w-11 flex-none cursor-pointer items-center justify-center rounded-2xl text-ui-ink-muted transition-colors hover:bg-ui-bad-bg hover:text-ui-bad disabled:opacity-50">
          {isLoading ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Trash2 aria-hidden="true" className="h-4 w-4" />}
        </button>
      </Card>
    </li>
  )
}

/** The cart total and the way to the checkout (navigate('/checkout'), as CartPage). */
export function CartSummaryV2({ cart }: { cart: Cart | undefined }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  return (
    <Card data-cart-summary="" className="flex flex-col gap-3 p-6 lg:sticky lg:top-6">
      <h2 className="m-0 font-ui-display text-[19px] font-bold">{t('cart.summary')}</h2>
      <div className="flex items-center justify-between text-sm text-ui-ink-soft">
        <span>{t('cart.count')}</span>
        <span className="tabular-nums">{cart?.item_count ?? 0}</span>
      </div>
      <div className="flex items-center justify-between border-t border-ui-line pt-3">
        <span className="font-bold">{t('cart.total')}</span>
        <b className="font-ui-display text-[24px] tabular-nums text-ui-primary-ink">{formatPrice(cart?.total)}</b>
      </div>
      <Button variant="accent" className="mt-2 w-full" onClick={() => navigate('/checkout')}>
        {t('cart.checkout')}
        <ArrowLeft aria-hidden="true" className="h-4 w-4 ltr:rotate-180" />
      </Button>
      <Link to="/courses" className="text-center text-[13px] text-ui-ink-muted hover:text-ui-ink">{t('cart.continue')}</Link>
    </Card>
  )
}
