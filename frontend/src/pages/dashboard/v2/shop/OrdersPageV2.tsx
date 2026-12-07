import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, ChevronLeft, Clock, Receipt, XCircle } from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { Card, Chip, EmptyState, PageHeader, Skeleton, buttonClass, type Tone } from '@/components/kit'
import { formatPrice, uiLocale } from '@/lib/format'
import { useGetOrdersQuery } from '@/services/paymentsApi'
import type { Order, OrderStatus } from '@/types/api'
import { BRAND } from '@client/brand'
import { PaymentProofV2, ProofAcceptedV2 } from './PaymentProofV2'

const STATUS: Record<OrderStatus, { icon: typeof Clock; tone: Tone }> = {
  PENDING: { icon: Clock, tone: 'warn' },
  PAID: { icon: CheckCircle2, tone: 'good' },
  CANCELLED: { icon: XCircle, tone: 'bad' },
}

/**
 * /orders in the redesign (ui_v2). The same single call (the orders list) and the same content as OrdersPage:
 * per order its items (each linking to its course when it has one), method and total; an unpaid order shows the
 * team note and the payment-proof upload, a paid order with an accepted proof says so. There is no order
 * detail route: the list is the whole screen, as today.
 */
export function OrdersPageV2() {
  const { t } = useTranslation()
  const { data: orders, isLoading } = useGetOrdersQuery()
  const list = orders ?? []

  return (
    <DashboardLayout>
      <div data-screen="orders-v2" className="flex flex-col gap-7">
        <PageHeader title={t('orders.title')} />

        {isLoading && (
          <div aria-busy="true" className="grid grid-cols-1 gap-4 xl:grid-cols-2">{[1, 2].map((i) => <Skeleton key={i} className="h-48 rounded-3xl" />)}</div>
        )}

        {!isLoading && list.length === 0 && (
          <EmptyState icon={<Receipt className="h-7 w-7" />} title={t('orders.empty')}
            action={<Link to="/courses" className={buttonClass('outline')}>{t('orders.browse')}</Link>} />
        )}

        {list.length > 0 && (
          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
            {list.map((order) => <OrderCardV2 key={order.id} order={order} />)}
          </div>
        )}
      </div>
    </DashboardLayout>
  )
}

export function OrderCardV2({ order }: { order: Order }) {
  const { t } = useTranslation()
  const status = STATUS[order.status] ?? STATUS.PENDING
  // The order date in the interface language (owner decision, redesign §5); the current OrdersPage keeps 'ar-EG'.
  const date = new Date(order.created_at).toLocaleDateString(uiLocale(), { year: 'numeric', month: 'long', day: 'numeric' })
  return (
    <Card data-order={order.id} className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-ui-line p-5">
        <div className="min-w-0">
          <p className="m-0 text-[15px] font-bold text-ui-ink" dir="ltr">#{order.reference}</p>
          <p className="m-0 mt-0.5 text-[13px] text-ui-ink-muted">{date}</p>
        </div>
        <Chip tone={status.tone}><status.icon aria-hidden="true" className="h-3.5 w-3.5" />{order.status_display}</Chip>
      </div>

      <ul className="m-0 flex list-none flex-col gap-2 p-5">
        {order.items.map((it) => (
          <li key={it.id} className="flex items-center justify-between gap-3 text-sm">
            {it.course_id ? (
              <Link to={`/courses/${it.course_id}`} className="flex min-w-0 items-center gap-1 text-ui-ink hover:text-ui-primary-ink">
                <ChevronLeft aria-hidden="true" className="h-3.5 w-3.5 flex-none text-ui-ink-muted ltr:rotate-180" />
                <span className="line-clamp-1" dir="auto">{it.title}</span>
              </Link>
            ) : (
              <span className="line-clamp-1 text-ui-ink" dir="auto">{it.title}</span>
            )}
            <span className="whitespace-nowrap tabular-nums text-ui-ink-soft">{formatPrice(it.price)}</span>
          </li>
        ))}
      </ul>

      <div className="flex items-center justify-between border-t border-ui-line px-5 py-3.5">
        <span className="text-[13px] text-ui-ink-muted">{order.payment_method_display}</span>
        <b className="font-ui-display text-[17px] tabular-nums text-ui-primary-ink">{formatPrice(order.total_amount)}</b>
      </div>

      {order.status === 'PENDING' && (
        <>
          <p className="m-0 px-5 pb-4 text-xs leading-relaxed text-ui-ink-muted">{t('orders.pendingNote', { team: BRAND.copy.teamName })}</p>
          <PaymentProofV2 order={order} />
        </>
      )}
      {order.status === 'PAID' && order.proof_status === 'ACCEPTED' && <ProofAcceptedV2 />}
    </Card>
  )
}
