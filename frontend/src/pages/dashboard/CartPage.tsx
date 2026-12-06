import { Link, useNavigate } from 'react-router-dom'
import { ShoppingCart, Trash2, BookOpen, ArrowLeft, Loader2 } from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import {
  useGetCartQuery,
  useRemoveFromCartMutation,
  useClearCartMutation,
} from '@/services/paymentsApi'
import { mediaUrl, formatPrice } from '@/lib/format'
import type { CartItem } from '@/types/api'
import { useTranslation } from 'react-i18next'
import { useUiVersion } from '@/lib/uiVersion'
import { CartPageV2 } from './v2/shop/CartPageV2'

function CartRow({ item }: { item: CartItem }) {
  const [removeFromCart, { isLoading }] = useRemoveFromCartMutation()
  const { t } = useTranslation()
  const thumb = mediaUrl(item.course.thumbnail)

  return (
    <div className="flex items-center gap-4 p-4 rounded-2xl border border-border bg-card">
      <Link
        to={`/courses/${item.course.id}`}
        className="w-20 h-16 rounded-xl overflow-hidden flex-shrink-0 bg-accent"
      >
        {thumb ? (
          <img src={thumb} alt={item.course.title} className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-atlantic to-chosen-blue">
            <BookOpen className="w-6 h-6 text-white/30" />
          </div>
        )}
      </Link>

      <div className="flex-1 min-w-0">
        <Link
          to={`/courses/${item.course.id}`}
          className="font-bold text-sm text-foreground hover:text-gold transition-colors line-clamp-2"
        >
          {item.course.title}
        </Link>
        <p className="text-xs text-muted-foreground mt-0.5">
          {t('course.units', { count: item.course.module_count })}
          {item.course.english_level_name ? ` • ${item.course.english_level_name}` : ''}
        </p>
      </div>

      <div className="text-sm font-black text-foreground tabular-nums whitespace-nowrap">
        {formatPrice(item.course.price)}
      </div>

      <button
        onClick={() => removeFromCart(item.course.id)}
        disabled={isLoading}
        aria-label={t('cart.remove')}
        className="w-9 h-9 rounded-xl flex items-center justify-center text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors cursor-pointer disabled:opacity-50"
      >
        {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
      </button>
    </div>
  )
}

function CartPageV1() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { data: cart, isLoading } = useGetCartQuery()
  const [clearCart, { isLoading: clearing }] = useClearCartMutation()

  const items = cart?.items ?? []
  const isEmpty = !isLoading && items.length === 0

  return (
    <DashboardLayout>
      <div className="flex items-center justify-between gap-4 mb-6">
        <div className="flex items-center gap-2">
          <ShoppingCart className="w-5 h-5 text-gold" />
          <h1 className="text-xl font-bold text-foreground">{t('header.cart')}</h1>
          {cart && cart.item_count > 0 && (
            <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-full">
              {t('cart.courses', { count: cart.item_count })}
            </span>
          )}
        </div>
        {items.length > 0 && (
          <button
            onClick={() => clearCart()}
            disabled={clearing}
            className="text-xs text-muted-foreground hover:text-destructive transition-colors cursor-pointer disabled:opacity-50"
          >
            {t('cart.clear')}
          </button>
        )}
      </div>

      {isLoading && (
        <div className="space-y-3 animate-pulse">
          {[1, 2, 3].map(i => <div key={i} className="h-24 rounded-2xl bg-accent" />)}
        </div>
      )}

      {isEmpty && (
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground border border-dashed border-border rounded-2xl">
          <ShoppingCart className="w-12 h-12 mb-4 opacity-30" />
          <p className="font-medium">{t('cart.empty')}</p>
          <Link to="/courses" className="mt-3 text-sm text-gold hover:underline cursor-pointer">
            {t('orders.browse')}
          </Link>
        </div>
      )}

      {items.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Items */}
          <div className="lg:col-span-2 flex flex-col gap-3">
            {items.map(item => <CartRow key={item.id} item={item} />)}
          </div>

          {/* Summary */}
          <div className="lg:sticky lg:top-6 h-fit rounded-2xl border border-border bg-card p-6">
            <h2 className="font-bold text-foreground mb-4">{t('cart.summary')}</h2>
            <div className="flex items-center justify-between text-sm text-muted-foreground mb-2">
              <span>{t('cart.count')}</span>
              <span className="tabular-nums">{cart?.item_count ?? 0}</span>
            </div>
            <div className="flex items-center justify-between border-t border-border pt-3 mt-3">
              <span className="font-bold text-foreground">{t('cart.total')}</span>
              <span className="text-xl font-black text-gold tabular-nums">
                {formatPrice(cart?.total)}
              </span>
            </div>

            <button
              onClick={() => navigate('/checkout')}
              className="mt-5 w-full h-12 rounded-xl bg-gold text-chosen-blue font-bold text-sm hover:brightness-95 transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {t('cart.checkout')}
              <ArrowLeft className="w-4 h-4 ltr:rotate-180" />
            </button>
            <Link
              to="/courses"
              className="mt-2 block text-center text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              {t('cart.continue')}
            </Link>
          </div>
        </div>
      )}
    </DashboardLayout>
  )
}

/** ui_v2 picks the redesigned screen (docs/design/redesign.md §6.2); otherwise the current one, unchanged. */
export default function CartPage() {
  return useUiVersion() === 'v2' ? <CartPageV2 /> : <CartPageV1 />
}
