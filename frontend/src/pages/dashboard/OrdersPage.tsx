import { Link } from 'react-router-dom'
import { Receipt, Clock, CheckCircle2, XCircle, ChevronLeft } from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { useGetOrdersQuery } from '@/services/paymentsApi'
import { formatPrice } from '@/lib/format'
import type { Order, OrderStatus } from '@/types/api'
import { BRAND } from '@client/brand'
import { useTranslation } from 'react-i18next'
import { PaymentProof, ProofAccepted } from '@/components/orders/PaymentProof'
import { useUiVersion } from '@/lib/uiVersion'
import { OrdersPageV2 } from './v2/shop/OrdersPageV2'

const STATUS_STYLE: Record<OrderStatus, { icon: typeof Clock; cls: string }> = {
  PENDING: { icon: Clock, cls: 'bg-amber-500/10 text-amber-600 dark:text-amber-500' },
  PAID: { icon: CheckCircle2, cls: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-500' },
  CANCELLED: { icon: XCircle, cls: 'bg-destructive/10 text-destructive' },
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('ar-EG-u-nu-latn', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

function OrderCard({ order }: { order: Order }) {
  const { t } = useTranslation()
  const style = STATUS_STYLE[order.status] ?? STATUS_STYLE.PENDING
  const StatusIcon = style.icon

  return (
    <div className="rounded-2xl border border-border bg-card overflow-hidden">
      <div className="flex items-center justify-between gap-3 p-4 border-b border-border bg-accent/30">
        <div className="min-w-0">
          <p className="text-sm font-bold text-foreground" dir="ltr">#{order.reference}</p>
          <p className="text-xs text-muted-foreground mt-0.5"><bdi>{formatDate(order.created_at)}</bdi></p>
        </div>
        <span className={`flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full ${style.cls}`}>
          <StatusIcon className="w-3.5 h-3.5" />
          {order.status_display}
        </span>
      </div>

      <div className="p-4 space-y-2">
        {order.items.map((it) => (
          <div key={it.id} className="flex items-center justify-between gap-3 text-sm">
            {it.course_id ? (
              <Link
                to={`/courses/${it.course_id}`}
                className="text-foreground hover:text-gold transition-colors line-clamp-1 flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5 opacity-50" />
                {it.title}
              </Link>
            ) : (
              <span className="text-foreground line-clamp-1">{it.title}</span>
            )}
            <span className="text-muted-foreground tabular-nums whitespace-nowrap">{formatPrice(it.price)}</span>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between px-4 py-3 border-t border-border">
        <span className="text-xs text-muted-foreground">{order.payment_method_display}</span>
        <span className="text-sm font-black text-gold tabular-nums">{formatPrice(order.total_amount)}</span>
      </div>

      {order.status === 'PENDING' && (
        <>
          <p className="text-[11px] text-muted-foreground px-4 pb-3 leading-relaxed">
            {t('orders.pendingNote', { team: BRAND.copy.teamName })}
          </p>
          <PaymentProof order={order} />
        </>
      )}
      {order.status === 'PAID' && order.proof_status === 'ACCEPTED' && <ProofAccepted />}
    </div>
  )
}

function OrdersPageV1() {
  const { t } = useTranslation()
  const { data: orders, isLoading } = useGetOrdersQuery()
  const list = orders ?? []

  return (
    <DashboardLayout>
      <div className="flex items-center gap-2 mb-6">
        <Receipt className="w-5 h-5 text-gold" />
        <h1 className="text-xl font-bold text-foreground">{t('orders.title')}</h1>
      </div>

      {isLoading && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-pulse">
          {[1, 2].map((i) => <div key={i} className="h-48 rounded-2xl bg-accent" />)}
        </div>
      )}

      {!isLoading && list.length === 0 && (
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground border border-dashed border-border rounded-2xl">
          <Receipt className="w-12 h-12 mb-4 opacity-30" />
          <p className="font-medium">{t('orders.empty')}</p>
          <Link to="/courses" className="mt-3 text-sm text-gold hover:underline cursor-pointer">
            {t('orders.browse')}
          </Link>
        </div>
      )}

      {list.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {list.map((order) => <OrderCard key={order.id} order={order} />)}
        </div>
      )}
    </DashboardLayout>
  )
}

/** ui_v2 picks the redesigned screen (docs/design/redesign.md §6.2); otherwise the current one, unchanged. */
export default function OrdersPage() {
  return useUiVersion() === 'v2' ? <OrdersPageV2 /> : <OrdersPageV1 />
}
