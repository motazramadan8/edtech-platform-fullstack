import { BRAND } from "@client/brand";
import { useState } from "react";
import {
  Receipt, CheckCircle2, Clock, XCircle, Wallet, CreditCard,
  BadgeCheck, Ban, Loader2,
} from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import {
  useGetOrdersQuery, useGetOrdersSummaryQuery, useApproveOrderMutation, useCancelOrderMutation,
} from "@/services/ordersApi";
import { ProofPanel } from "./ProofPanel";
import type { Order, OrderStatus } from "@/types";
import { Pager } from "@/components/lib/Pagination";
import { usePage } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import { t } from "@/i18n";

type Filter = OrderStatus | "ALL" | "PROOF";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "PROOF", label: t("orders.proofToReview") },
  { value: "ALL", label: t("orders.all") },
  { value: "PENDING", label: t("orders.pending") },
  { value: "PAID", label: t("orders.approved") },
  { value: "CANCELLED", label: t("orders.cancelled") },
];

const STATUS_META: Record<OrderStatus, { icon: typeof Clock; color: string; bg: string }> = {
  PENDING: { icon: Clock, color: "#E0A82E", bg: "rgba(224,168,46,0.12)" },
  PAID: { icon: CheckCircle2, color: "#3FB77E", bg: "rgba(63,183,126,0.12)" },
  CANCELLED: { icon: XCircle, color: "#E06A6A", bg: "rgba(224,106,106,0.12)" },
};

function money(v: string | number) {
  const n = Number(v || 0);
  return `${new Intl.NumberFormat("en-EG", { maximumFractionDigits: n % 1 === 0 ? 0 : 2 }).format(n)} ${BRAND.currency.code}`;
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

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
  const [approve, { isLoading: approving }] = useApproveOrderMutation();
  const [cancel, { isLoading: cancelling }] = useCancelOrderMutation();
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
              <StatusIcon size={11} /> {order.status_display}
            </span>
          </div>
          <div style={{ fontSize: 12, color: "#7A90B5", marginTop: 4 }}>
            {order.user_name || "—"}
          </div>
          <div style={{ fontSize: 11, color: "#4A6480", direction: "ltr" }}>{order.user_phone}</div>
        </div>

        {/* Middle: items */}
        <div style={{ flex: 1, minWidth: 200 }}>
          {order.items.map((it) => (
            <div key={it.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 12, color: "#C9D6EA", padding: "2px 0" }}>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.title}</span>
              <span style={{ color: "#7A90B5", whiteSpace: "nowrap" }}>{money(it.price)}</span>
            </div>
          ))}
        </div>

        {/* Right: total + meta */}
        <div style={{ textAlign: "end", minWidth: 120 }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: "#C99020" }}>{money(order.total_amount)}</div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 5, fontSize: 11, color: "#4A6480", marginTop: 3 }}>
            <PaymentIcon method={order.payment_method} />
            {order.payment_method_display}
          </div>
          <div style={{ fontSize: 11, color: "#4A6480", marginTop: 2 }}>{fmtDate(order.created_at)}</div>
        </div>
      </div>

      <ProofPanel order={order} canDecide={canDecide} />

      {/* Actions */}
      {order.status === "PENDING" && canDecide && (
        <div style={{ display: "flex", gap: 8, marginTop: 14, paddingTop: 12, borderTop: "1px solid #1A2E48" }}>
          <button
            className="btn-primary"
            disabled={approving || cancelling}
            onClick={() => approve(order.id)}
          >
            {approving ? <Loader2 size={14} className="spin" /> : <BadgeCheck size={14} />}
            {t("orders.approveGrantLicense")}
          </button>
          <button
            disabled={approving || cancelling}
            onClick={() => cancel(order.id)}
            style={{
              display: "inline-flex", alignItems: "center", gap: 6,
              fontSize: 12, fontWeight: 600, padding: "8px 14px", borderRadius: 9,
              background: "transparent", border: "1px solid #1A2E48", color: "#8299B8",
              cursor: "pointer",
            }}
          >
            <Ban size={14} /> {t("orders.cancel")}
          </button>
        </div>
      )}
    </div>
  );
}

export function OrdersPage() {
  const { data: summary } = useGetOrdersSummaryQuery();
  // Open on the review queue when proofs are waiting (the most common job on this page).
  const [picked, setFilter] = useState<Filter | null>(null);
  const filter: Filter = picked ?? ((summary?.proofs_to_review ?? 0) > 0 ? "PROOF" : "ALL");
  const [page, setPage] = usePage(filter);
  const { data, isLoading } = useGetOrdersQuery(filter === "PROOF"
    ? { status: "PENDING", proof: "SUBMITTED", page }
    : { status: filter === "ALL" ? undefined : filter, page });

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
          <StatCard label={t("orders.totalRevenue")} value={money(revenue)} icon={Wallet} accent="#C99020" />
        </div>

        {/* Filters */}
        <div style={{ display: "flex", gap: 6, marginBottom: 18, flexWrap: "wrap" }}>
          {FILTERS.map((f) => {
            const active = filter === f.value;
            const count = f.value === "ALL" ? (summary?.total ?? 0)
              : f.value === "PROOF" ? (summary?.proofs_to_review ?? 0) : (summary?.by_status[f.value] ?? 0);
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
                <Pager page={data.page ?? page} total={data.count} onChange={setPage} label={t("orders.orders")} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
