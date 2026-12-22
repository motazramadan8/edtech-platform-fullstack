import { useNavigate } from 'react-router-dom'
import { ShoppingCart, Lock, Zap, Check, Loader2 } from 'lucide-react'
import { useAddToCartMutation } from '@/services/paymentsApi'
import { useFlag } from '@/lib/flags'
import { useFeature } from '@/lib/features'
import { formatPrice } from '@/lib/format'
import { accessText } from '@/lib/accessText'
import type { Course } from '@/types/api'
import { useTranslation } from 'react-i18next'

interface Props {
  course: Course
}

/** Purchase call-to-action shown on a locked (unpurchased, paid) course. Nothing while the online_sales module is
 *  off: there is no way to buy, the course page itself stays (all-modules-behind-flags.md §8.1 row 3). */
export function PurchasePanel({ course }: Props) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [addToCart, { isLoading }] = useAddToCartMutation()
  const cartOn = useFlag('cart')
  const salesOn = useFeature('online_sales')

  async function handleAdd() {
    if (course.in_cart) {
      navigate('/cart')
      return
    }
    try {
      await addToCart(course.id).unwrap()
    } catch {
      /* already in cart or owned — ignore, UI reflects state on refetch */
    }
  }

  async function handleBuyNow() {
    try {
      if (!course.in_cart) await addToCart(course.id).unwrap()
    } catch {
      /* ignore */
    }
    navigate('/checkout')
  }

  if (!salesOn) return null

  return (
    <div className="rounded-2xl border border-gold/40 bg-gradient-to-br from-card to-gold/5 p-6 shadow-sm">
      <div className="flex items-center gap-2 text-gold mb-1">
        <Lock className="w-4 h-4" />
        <span className="text-xs font-bold uppercase tracking-wider">{t('purchase.paid')}</span>
      </div>

      <div className="flex items-baseline gap-2 mb-1">
        <span className="text-3xl font-black text-foreground tabular-nums">
          {formatPrice(course.price)}
        </span>
      </div>
      <p className="text-sm text-muted-foreground mb-5">
        {accessText(t, course.access_limit)}
      </p>

      <div className="flex flex-col gap-2.5">
        {cartOn && (
          <button
            onClick={handleAdd}
            disabled={isLoading}
            className="flex items-center justify-center gap-2 h-12 rounded-xl bg-chosen-blue text-concrete-white font-bold text-sm hover:bg-atlantic transition-colors disabled:opacity-60 cursor-pointer"
          >
            {isLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : course.in_cart ? (
              <>
                <Check className="w-4 h-4 text-gold" />
                {t('purchase.inCart')}
              </>
            ) : (
              <>
                <ShoppingCart className="w-4 h-4" />
                {t('purchase.addToCart')}
              </>
            )}
          </button>
        )}

        <button
          onClick={handleBuyNow}
          disabled={isLoading}
          className="flex items-center justify-center gap-2 h-12 rounded-xl bg-gold text-chosen-blue font-bold text-sm hover:brightness-95 transition disabled:opacity-60 cursor-pointer"
        >
          <Zap className="w-4 h-4" />
          {t('purchase.buyNow')}
        </button>
      </div>

      <p className="text-[11px] text-muted-foreground text-center mt-4 leading-relaxed">
        {t('purchase.afterOrder')}
      </p>
    </div>
  )
}
