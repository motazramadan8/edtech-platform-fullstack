import {
  Receipt, CheckCircle2, Clock, XCircle, Wallet, CreditCard,
  BadgeCheck, Ban, Loader2,
} from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { paymentMethodLabel } from "@/lib/displayLabels";
import { ProofPanel } from "./ProofPanel";
import type { Order, OrderStatus } from "@/types";
import { useOrderDecision } from "./useOrderDecision";
import { buyerName, FILTERS, fmtDate, orderStatusLabel, useOrdersList } from "./useOrdersList";
import { formatMoney } from "@/lib/money";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { OrdersV2 } from "./v2/OrdersV2";
import { Empty, ErrorBox } from "@/components/lib/ui";
import { Pager } from "@/components/lib/Pagination";
import { usePermissions } from "@/lib/permissions";
import { t } from "@/i18n";
import { WriteAction } from "@/components/WriteAction";

const STATUS_META: Record<OrderStatus, { icon: typeof Clock; color: string; bg: string }> = {
  PENDING: { icon: Clock, color: "#E0A82E", bg: "rgba(224,168,46,0.12)" },
  PAID: { icon: CheckCircle2, color: "#3FB77E", bg: "rgba(63,183,126,0.12)" },
  CANCELLED: { icon: XCircle, color: "#E06A6A", bg: "rgba(224,106,106,0.12)" },
};

function StatCard({ label, value, icon: Icon, accent }: {
  label: string; value: string; icon: typeof Receipt; accent: string;
}) {
  return (
    <div style={{
      flex: 1, minWidth: 160, padding: 16, borderRadius: 12,
      background: "#0F1E34", border: "1px solid #1A2E48",
      display: "flex", alignItems: "center", gap: 12,
    }}>
      <div style={{
        width: 38, height: 38, borderRadius: 10, flexShrink: 0,
        background: `${accent}1f`, color: accent,
        display: "flex", alignItems: "center", justifyContent: "center",
      }}>
        <Icon size={18} />
      </div>
      <div>
        <div style={{ fontSize: 18, fontWeight: 700, color: "#EDF2FA", lineHeight: 1.1 }}>{value}</div>
        <div style={{ fontSize: 11, color: "#4A6480", marginTop: 2 }}>{label}</div>
      </div>
    </div>
  );
}

function PaymentIcon({ method }: { method: string }) {
  if (method.includes("WALLET")) return <Wallet size={13} />;
  return <CreditCard size={13} />;
}

function OrderRow({ order }: { order: Order }) {
  const { approve, cancel, approving, cancelling, error } = useOrderDecision(order.id);
  const meta = STATUS_META[order.status] ?? STATUS_META.PENDING;
  const StatusIcon = meta.icon;
  const canDecide = usePermissions().can("payments.change_order");

  return (
    <div style={{
      padding: 16, borderRadius: 12, background: "#0F1E34",
      border: "1px solid #1A2E48", marginBottom: 10,
    }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
        {/* Left: reference + customer */}
        <div style={{ minWidth: 180 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: "#EDF2FA", fontFamily: "monospace" }}>
              #{order.reference}
            </span>
            <span style={{
              display: "inline-flex", alignItems: "center", gap: 4,
              fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 20,
              color: meta.color, background: meta.bg,
            }}>
              <StatusIcon size={11} /> {orderStatusLabel(order)}
            </span>
          </div>
          <div style={{ fontSize: 12, color: "#7A90B5", marginTop: 4 }}>
            {buyerName(order)}
          </div>
          <div style={{ fontSize: 11, color: "#4A6480", direction: "ltr" }}>{order.user_phone}</div>
        </div>

        {/* Middle: items */}
        <div style={{ flex: 1, minWidth: 200 }}>
          {order.items.map((it) => (
            <div key={it.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 12, color: "#C9D6EA", padding: "2px 0" }}>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.title}</span>
              <span style={{ color: "#7A90B5", whiteSpace: "nowrap" }}>{formatMoney(it.price)}</span>
            </div>
          ))}
        </div>

        {/* Right: total + meta */}
        <div style={{ textAlign: "end", minWidth: 120 }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: "#C99020" }}>{formatMoney(order.total_amount)}</div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 5, fontSize: 11, color: "#4A6480", marginTop: 3 }}>
            <PaymentIcon method={order.payment_method} />
            {paymentMethodLabel(order)}
          </div>
          <div style={{ fontSize: 11, color: "#4A6480", marginTop: 2 }}>{fmtDate(order.created_at)}</div>
        </div>
      </div>

      <ProofPanel order={order} canDecide={canDecide} />

      {/* Actions */}
      {order.status === "PENDING" && canDecide && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 14, paddingTop: 12, borderTop: "1px solid #1A2E48" }}>
          {order.user_erased ? <p style={{ width: "100%", margin: 0, fontSize: 12, color: "#C9D6EA" }}>{t("ordersV2.accountErased")}</p> : (
            <WriteAction><button
              className="btn-primary"
              disabled={approving || cancelling}
              onClick={approve}
            >
              {approving ? <Loader2 size={14} className="spin" /> : <BadgeCheck size={14} />}
              {t("orders.approveGrantLicense")}
            </button></WriteAction>
          )}
          <WriteAction><button
            disabled={approving || cancelling}
            onClick={cancel}
            style={{
              display: "inline-flex", alignItems: "center", gap: 6,
              fontSize: 12, fontWeight: 600, padding: "8px 14px", borderRadius: 9,
              background: "transparent", border: "1px solid #1A2E48", color: "#8299B8",
              cursor: "pointer",
            }}
          >
            <Ban size={14} /> {t("orders.cancel")}
          </button></WriteAction>
          {error && !order.user_erased && <div style={{ width: "100%" }}><ErrorBox message={error} /></div>}
        </div>
      )}
    </div>
  );
}

/**
 * The staff_ui_v2 switch (docs/design/redesign.md §3.2, §6.2): the redesigned orders screen for 'v2', the current
 * one otherwise. Until the server config answers, a loading line (AppLayout already waits for it, so this is a guard).
 */
export function OrdersPage() {
  const version = useStaffUiVersion();
  if (version === "loading") {
    return <div aria-busy="true"><Empty>{t("orders.loadingOrders")}</Empty></div>;
  }
  if (version === "v2") return <OrdersV2 />;
  return <OrdersV1 />;
}

function OrdersV1() {
  const { summary, filter, setFilter, page, setPage, pageSize, data, isLoading, countOf } = useOrdersList();

  const shown = data?.results ?? [];
  const pendingCount = summary?.by_status.PENDING ?? 0;
  const paidCount = summary?.by_status.PAID ?? 0;
  const revenue = summary?.revenue ?? 0;

  return (
    <div>
      <TopBar title={t("orders.ordersSales")} subtitle={t("orders.reviewCheckoutRequestsAndGrant")} />
      <div style={{ padding: "28px" }}>

        {/* Stats */}
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 22 }}>
          <StatCard label={t("orders.pendingRequests")} value={String(pendingCount)} icon={Clock} accent="#E0A82E" />
          <StatCard label={t("orders.approvedOrders")} value={String(paidCount)} icon={CheckCircle2} accent="#3FB77E" />
          <StatCard label={t("orders.totalRevenue")} value={formatMoney(revenue)} icon={Wallet} accent="#C99020" />
        </div>

        {/* Filters */}
        <div style={{ display: "flex", gap: 6, marginBottom: 18, flexWrap: "wrap" }}>
          {FILTERS.map((f) => {
            const active = filter === f.value;
            const count = countOf(f.value);
            return (
              <button
                key={f.value}
                onClick={() => setFilter(f.value)}
                style={{
                  fontSize: 12, fontWeight: 600, padding: "6px 14px", borderRadius: 8, cursor: "pointer",
                  background: active ? "#1A5FA0" : "transparent",
                  border: `1px solid ${active ? "#1A5FA0" : "#1A2E48"}`,
                  color: active ? "#EDF2FA" : "#7A90B5",
                }}
              >
                {f.label} <span style={{ opacity: 0.6 }}>({count})</span>
              </button>
            );
          })}
        </div>

        {/* List */}
        {isLoading ? (
          <div style={{ color: "#4A6480", fontSize: 13, padding: "40px 0", textAlign: "center" }}>{t("orders.loadingOrders")}</div>
        ) : shown.length === 0 ? (
          <div style={{
            display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
            padding: "60px 0", color: "#4A6480", border: "1px dashed #1A2E48", borderRadius: 12,
          }}>
            <Receipt size={36} style={{ opacity: 0.4, marginBottom: 12 }} />
            <p style={{ fontSize: 13 }}>{t("orders.noOrdersInThisView")}</p>
          </div>
        ) : (
          <>
            {shown.map((order) => <OrderRow key={order.id} order={order} />)}
            {data && (
              <div className="ce-card" style={{ overflow: "hidden" }}>
                <Pager page={data.page ?? page} total={data.count} onChange={setPage} pageSize={pageSize} label={t("orders.orders")} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
