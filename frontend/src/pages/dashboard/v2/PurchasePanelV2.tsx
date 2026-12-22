import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Check, Loader2, Lock, ShoppingCart, Zap } from 'lucide-react'
import { Button, Card, Chip } from '@/components/kit'
import { useFlag } from '@/lib/flags'
import { useFeature } from '@/lib/features'
import { formatPrice } from '@/lib/format'
import { useAddToCartMutation } from '@/services/paymentsApi'
import { accessText } from '@/lib/accessText'
import type { Course } from '@/types/api'

/**
 * The purchase call-to-action of a locked course, redesigned. Behaviour is the current PurchasePanel's, line for
 * line: the same `cart` flag check (add-to-cart only when it is on), the same add-to-cart call, "in cart" goes
 * to /cart, and "buy now" adds the course unless it is already in the cart, then goes to /checkout. Nothing while
 * the online_sales module is off, as the current panel.
 */
export function PurchasePanelV2({ course }: { course: Course }) {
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
    <Card variant="active" className="flex flex-col gap-4 p-6" data-purchase-panel="">
      <span><Chip tone="accent"><Lock aria-hidden="true" className="h-3.5 w-3.5" />{t('purchase.paid')}</Chip></span>
      <div className="flex flex-col gap-1">
        <b className="font-ui-display text-[30px] leading-tight tabular-nums text-ui-ink">{formatPrice(course.price)}</b>
        <p className="m-0 text-sm text-ui-ink-soft">{accessText(t, course.access_limit)}</p>
      </div>
      <div className="flex flex-col gap-2.5">
        <Button variant="accent" onClick={handleBuyNow} disabled={isLoading} className="w-full">
          <Zap aria-hidden="true" className="h-4 w-4" />
          {t('purchase.buyNow')}
        </Button>
        {cartOn && (
          <Button variant="outline" onClick={handleAdd} disabled={isLoading} className="w-full">
            {isLoading ? (
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            ) : course.in_cart ? (
              <><Check aria-hidden="true" className="h-4 w-4" />{t('purchase.inCart')}</>
            ) : (
              <><ShoppingCart aria-hidden="true" className="h-4 w-4" />{t('purchase.addToCart')}</>
            )}
          </Button>
        )}
      </div>
      <p className="m-0 text-center text-xs leading-relaxed text-ui-ink-muted">{t('purchase.afterOrder')}</p>
    </Card>
  )
}
