/**
 * The redesigned staff orders screen (docs/design/redesign.md §3.2), shown for staff_ui_v2 = 'v2' only (OrdersPage
 * picks it). Presentation only, with the current page's rules and requests:
 * - the same summary and list calls, filters and review-queue default (useOrdersList, shared);
 * - approve, cancel and reject-proof only with `payments.change_order`, approve / cancel only while the order is
 *   pending, reject only for a pending order whose proof is waiting, through the same mutations (cancel asks for
 *   confirmation first: owner decision, redesign §10);
 * - a waiting order of a deleted student account: cancel only, with a note that says why;
 * - the proof block hidden for a cancelled order with no proof, as ProofPanel does.
 * Self-contained: no online-sales gating here (docs/design/all-modules-behind-flags.md §8.1 is a later change).
 */
import { useEffect, useRef, useState } from "react";
import { paymentMethodLabel } from "@/lib/displayLabels";
import {
  BadgeCheck, Ban, CheckCircle2, Clock, CreditCard, FileText, ImageOff, Loader2, Maximize2, ShieldX,
  Wallet, XCircle,
} from "lucide-react";
import { StaffSurface } from "@/components/StaffSurface";
import { Dialog } from "@/components/kit/list";
import { btnClass } from "@/components/kit/styles";
import {
  Alert, Btn, Card, Chip, Field, InspectorPanel, Muted, StaffTopBar, Table, TablePager, Tabs, Textarea, type ChipTone, type Column,
} from "@/components/kit/ui";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/dates";
import { useConfirm } from "@/lib/confirm";
import { formatMoney } from "@/lib/money";
import { usePermissions } from "@/lib/permissions";
import { apiErrorMessage } from "@/services/academicApi";
import { useRejectProofMutation } from "@/services/ordersApi";
import type { Order, OrderStatus } from "@/types";
import { useOrderDecision } from "../useOrderDecision";
import { buyerName, FILTERS, fmtDate, orderStatusLabel, useOrdersList } from "../useOrdersList";
import { WriteAction } from "@/components/WriteAction";

const STATUS_TONE: Record<OrderStatus, { tone: ChipTone; icon: typeof Clock }> = {
  PENDING: { tone: "warn", icon: Clock },
  PAID: { tone: "good", icon: CheckCircle2 },
  CANCELLED: { tone: "bad", icon: XCircle },
};

const PROOF: Record<Order["proof_status"], { tone: ChipTone; label: () => string }> = {
  NONE: { tone: "neutral", label: () => t("orders.noProof") },
  SUBMITTED: { tone: "warn", label: () => t("orders.proofSubmitted") },
  REJECTED: { tone: "bad", label: () => t("orders.proofRejected") },
  ACCEPTED: { tone: "good", label: () => t("orders.proofAccepted") },
};

function StatusChip({ order }: { order: Order }) {
  const meta = STATUS_TONE[order.status] ?? STATUS_TONE.PENDING;
  const Icon = meta.icon;
  return <Chip tone={meta.tone}><Icon size={12} aria-hidden="true" /> {orderStatusLabel(order)}</Chip>;
}

export function OrdersV2() {
  const { summary, filter, setFilter, page, setPage, pageSize, setPageSize, data, isLoading, isFetching, countOf } = useOrdersList();
  const canDecide = usePermissions().can("payments.change_order");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const rows = data?.results ?? [];
  const selected = rows.find((o) => o.id === selectedId) ?? null;

  const columns: Column<Order>[] = [
    {
      key: "order", header: t("ordersV2.order"),
      cell: (o) => (
        <span className="flex flex-col items-start gap-1">
          <button type="button" aria-label={`${t("ordersV2.details")} #${o.reference}`} aria-pressed={o.id === selectedId} data-order-ref={o.id}
            onClick={(e) => { e.stopPropagation(); setSelectedId(o.id); }}
            className="rounded font-mono text-[13px] font-semibold text-ui-ink hover:text-ui-primary-ink hover:underline focus-visible:outline-2 focus-visible:outline-ui-primary" dir="ltr">
            #{o.reference}
          </button>
          <StatusChip order={o} />
        </span>
      ),
    },
    {
      key: "student", header: t("ordersV2.student"),
      cell: (o) => (
        <span className="flex flex-col">
          <bdi className="font-medium">{buyerName(o)}</bdi>
          <span className="whitespace-nowrap text-xs text-ui-ink-muted" dir="ltr">{o.user_phone}</span>
        </span>
      ),
    },
    {
      key: "items", header: t("ordersV2.items"),
      cell: (o) => (
        <span className="flex max-w-[260px] flex-col">
          <bdi className="max-xl:line-clamp-3 xl:truncate">{o.items[0]?.title ?? "—"}</bdi>
          {o.items.length > 1 && <span className="text-xs text-ui-ink-muted">{t("ordersV2.moreItems", { count: o.items.length - 1 })}</span>}
        </span>
      ),
    },
    { key: "total", header: t("ordersV2.total"), cell: (o) => <span className="font-semibold">{formatMoney(o.total_amount)}</span> },
    {
      key: "proof", header: t("ordersV2.proof"), className: "min-w-[8.5rem]",
      cell: (o) => (o.status === "CANCELLED" && o.proof_status === "NONE" ? <span className="text-ui-ink-muted">—</span>
        : <Chip wrap tone={(PROOF[o.proof_status] ?? PROOF.NONE).tone}>{(PROOF[o.proof_status] ?? PROOF.NONE).label()}</Chip>),
    },
    { key: "date", header: t("ordersV2.date"), cell: (o) => <span className="whitespace-nowrap text-ui-ink-soft">{fmtDate(o.created_at)}</span> },
  ];

  return (
    <StaffSurface className="flex flex-col">
      <div data-screen="orders-v2" className="contents">
        <StaffTopBar title={t("orders.ordersSales")} eyebrow={t("orders.reviewCheckoutRequestsAndGrant")} />

        <div className="flex flex-col gap-5 p-6">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat icon={Clock} tone="warn" label={t("orders.pendingRequests")} value={String(summary?.by_status.PENDING ?? 0)} />
            <Stat icon={CheckCircle2} tone="good" label={t("orders.approvedOrders")} value={String(summary?.by_status.PAID ?? 0)} />
            <Stat icon={Wallet} tone="accent" label={t("orders.totalRevenue")} value={formatMoney(summary?.revenue ?? 0)} />
          </div>

          <Tabs label={t("ordersV2.table")} value={filter} onChange={(f) => { setFilter(f); setSelectedId(null); }}
            tabs={FILTERS.map((f) => ({ id: f.value, label: f.label, count: countOf(f.value) }))} />

          <div className={cn("grid grid-cols-1 items-start gap-5", selected && "xl:grid-cols-[minmax(0,1fr)_380px]")}>
            <div className="flex min-w-0 flex-col gap-3">
              {!selected && rows.length > 0 && <Muted>{t("ordersV2.pickOne")}</Muted>}
              {isLoading ? (
                <div aria-busy="true" className="rounded-2xl border border-ui-line bg-ui-card px-4 py-10 text-center text-[13px] text-ui-ink-muted">
                  {t("orders.loadingOrders")}
                </div>
              ) : (
                <Table stickyHeader caption={t("ordersV2.table")} columns={columns} rows={rows} rowKey={(o) => o.id}
                  empty={t("orders.noOrdersInThisView")} onRowClick={(o) => setSelectedId(o.id)} selectedKey={selected?.id ?? null} />
              )}
              {data && <TablePager page={data.page ?? page} total={data.count} onChange={setPage} busy={isFetching}
                pageSize={pageSize} onPageSizeChange={setPageSize} />}
            </div>

            {selected ? (
              <OrderInspector key={selected.id} order={selected} canDecide={canDecide} onClose={() => {
                const id = selected.id;
                setSelectedId(null);
                // back to the order's own button, so keyboard focus is not lost
                requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-order-ref="${id}"]`)?.focus());
              }} />
            ) : null}
          </div>
        </div>
      </div>
    </StaffSurface>
  );
}

function Stat({ icon: Icon, tone, label, value }: { icon: typeof Clock; tone: "warn" | "good" | "accent"; label: string; value: string }) {
  const box = { warn: "bg-ui-warn-bg text-ui-warn", good: "bg-ui-good-bg text-ui-good", accent: "bg-ui-tint-accent text-ui-accent-ink" }[tone];
  return (
    <Card className="flex items-center gap-3 p-4">
      <span aria-hidden="true" className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${box}`}><Icon size={18} /></span>
      <span className="flex flex-col">
        <b className="font-ui-display text-lg tabular-nums text-ui-ink">{value}</b>
        <span className="text-xs text-ui-ink-muted">{label}</span>
      </span>
    </Card>
  );
}

function OrderInspector({ order, canDecide, onClose }: { order: Order; canDecide: boolean; onClose: () => void }) {
  // Opened by a click or the keyboard: bring the panel into view and move focus to it (it sits below the table on
  // narrow screens).
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: "nearest" });
    box.current?.focus({ preventScroll: true });
  }, []);
  const { approve, cancel, approving, cancelling, error } = useOrderDecision(order.id);
  const confirm = useConfirm();
  // Cancelling asks first (owner decision, redesign §10), then sends the same request; approving does not ask.
  async function onCancel() {
    if (await confirm({
      title: t("ordersV2.cancelTitle", { reference: order.reference }),
      message: t("ordersV2.cancelBody"),
      confirmLabel: t("ordersV2.cancelConfirm"),
      cancelLabel: t("ordersV2.cancelKeep"),
      tone: "danger",
    })) cancel();
  }
  const showProof = !(order.status === "CANCELLED" && order.proof_status === "NONE");
  return (
    <InspectorPanel title={<span dir="ltr" className="font-mono">#{order.reference}</span>} onClose={onClose} className="xl:sticky xl:top-20">
      <div ref={box} tabIndex={-1} data-inspector={order.id} className="flex flex-col gap-4 outline-none">
        <div className="flex flex-wrap items-center gap-2"><StatusChip order={order} /></div>
        <div className="flex flex-col">
          <bdi className="font-semibold">{buyerName(order)}</bdi>
          <span className="text-xs text-ui-ink-muted" dir="ltr">{order.user_phone}</span>
        </div>
        <ul className="m-0 flex list-none flex-col gap-1.5 rounded-xl bg-ui-sunken p-3 text-[13px]">
          {order.items.map((it) => (
            <li key={it.id} className="flex justify-between gap-3">
              <bdi className="min-w-0 truncate">{it.title}</bdi>
              <span className="whitespace-nowrap text-ui-ink-soft">{formatMoney(it.price)}</span>
            </li>
          ))}
          <li className="mt-1 flex justify-between gap-3 border-t border-ui-line pt-2 font-semibold">
            <span>{t("ordersV2.total")}</span><span>{formatMoney(order.total_amount)}</span>
          </li>
        </ul>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ui-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            {order.payment_method.includes("WALLET") ? <Wallet size={13} /> : <CreditCard size={13} />}{paymentMethodLabel(order)}
          </span>
          <span>{fmtDate(order.created_at)}</span>
        </div>

        {showProof && <ProofV2 order={order} canDecide={canDecide} />}

        {order.status === "PENDING" && canDecide && (
          <div className="flex flex-wrap gap-2 border-t border-ui-line pt-4">
            {order.user_erased ? <p className="m-0 w-full text-[13px] text-ui-ink-soft">{t("ordersV2.accountErased")}</p> : (
              <WriteAction><Btn tone="primary" disabled={approving || cancelling} onClick={approve}>
                {approving ? <Loader2 size={15} className="animate-spin" /> : <BadgeCheck size={15} />}{t("orders.approveGrantLicense")}
              </Btn></WriteAction>
            )}
            <WriteAction><Btn disabled={approving || cancelling} onClick={onCancel}><Ban size={15} /> {t("orders.cancel")}</Btn></WriteAction>
            {error && !order.user_erased && <div className="w-full"><Alert message={error} /></div>}
          </div>
        )}
      </div>
    </InspectorPanel>
  );
}

/** The payment proof: preview, details and the reject form, with the same request and checks as ProofPanel. */
function ProofV2({ order, canDecide }: { order: Order; canDecide: boolean }) {
  const [zoom, setZoom] = useState(false);
  // the image could not be loaded (file missing on the server, link expired): the "no image" state instead of an
  // empty box. Kept per URL, so a new link (a re-upload, a refreshed signed URL) is tried again.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const broken = !!order.proof_url && brokenUrl === order.proof_url;
  const onImageError = () => setBrokenUrl(order.proof_url);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [reject, { isLoading }] = useRejectProofMutation();
  const st = PROOF[order.proof_status] ?? PROOF.NONE;
  const when = order.proof_uploaded_at
    ? formatDate(order.proof_uploaded_at, { time: true }) : null;

  async function submit() {
    setError(null);
    try {
      await reject({ id: order.id, reason: reason.trim() }).unwrap();
      setRejecting(false); setReason("");
    } catch (err) {
      setError(apiErrorMessage(err, t("studentActions.failed")));
    }
  }

  return (
    <section aria-label={t("orders.paymentProof")} className="flex flex-col gap-3 border-t border-ui-line pt-4 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-ui-ink-soft">{t("orders.paymentProof")}</span>
        <Chip tone={st.tone}>{st.label()}</Chip>
      </div>
      {order.proof_url && order.proof_is_pdf ? (
        <a href={order.proof_url} target="_blank" rel="noreferrer" className={btnClass("quiet", "sm")}>
          <FileText size={14} /> {t("orders.openPdf")}
        </a>
      ) : order.proof_url && !broken ? (
        <button type="button" onClick={() => setZoom(true)} aria-label={t("orders.enlarge")} data-proof-thumb
          className="group relative w-fit cursor-zoom-in overflow-hidden rounded-xl border border-ui-line-strong bg-ui-sunken p-0">
          <img src={order.proof_url} alt={t("orders.paymentProof")} className="block h-36 w-36 object-cover"
            onError={onImageError} />
          <span className="absolute bottom-1.5 end-1.5 flex rounded-md bg-ui-card p-1 text-ui-ink"><Maximize2 size={12} /></span>
        </button>
      ) : order.proof_status !== "NONE" && <NoProofImage erased={order.user_erased} />}
      <dl className="m-0 grid gap-1.5">
        {order.payment_reference && (
          <div className="flex gap-1.5"><dt className="text-ui-ink-muted">{t("orders.transactionNo")}:</dt><dd className="m-0 font-mono" dir="ltr">{order.payment_reference}</dd></div>
        )}
        {order.proof_note && (
          <div className="flex gap-1.5"><dt className="text-ui-ink-muted">{t("orders.studentNote")}:</dt><dd className="m-0"><bdi>{order.proof_note}</bdi></dd></div>
        )}
        {when && <div className="text-ui-ink-muted">{t("orders.uploaded")}: {when}</div>}
        {order.proof_rejection_reason && order.proof_status === "REJECTED" && (
          <div className="text-ui-bad">{t("orders.lastRejection")}: <bdi>{order.proof_rejection_reason}</bdi></div>
        )}
        {order.reviewed_by_name && order.proof_status !== "SUBMITTED" && (
          <div className="text-ui-ink-muted">{t("orders.reviewedBy", { name: order.reviewed_by_name })}</div>
        )}
      </dl>

      {!order.user_erased && canDecide && order.status === "PENDING" && order.proof_status === "SUBMITTED" && !rejecting && (
        <WriteAction><Btn tone="danger" size="sm" className="w-fit" onClick={() => { setRejecting(true); setError(null); }}>
          <ShieldX size={14} /> {t("orders.rejectProof")}
        </Btn></WriteAction>
      )}

      {rejecting && (
        <div className="flex flex-col gap-3 rounded-xl border border-ui-line-strong p-3" data-reject-form>
          <b className="text-ui-ink">{t("orders.rejectProofTitle")}</b>
          <Muted>{t("orders.rejectProofBody")}</Muted>
          <Field label={t("orders.rejectReason")}>
            <Textarea rows={3} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)}
              placeholder={t("orders.rejectReasonPlaceholder", { paid: formatMoney(150), total: formatMoney(300) })} dir="auto" />
          </Field>
          <Alert message={error} />
          <div className="flex justify-end gap-2">
            <Btn size="sm" onClick={() => setRejecting(false)}>{t("orders.cancelAction")}</Btn>
            <WriteAction><Btn size="sm" tone="danger" disabled={isLoading || !reason.trim()} onClick={submit}>
              <ShieldX size={14} /> {t("orders.rejectProof")}
            </Btn></WriteAction>
          </div>
        </div>
      )}

      {zoom && order.proof_url && (
        <Dialog title={`${t("orders.paymentProof")} — #${order.reference}`} onClose={() => setZoom(false)} width={860}>
          {broken ? <NoProofImage /> : (
            <img src={order.proof_url} alt={t("orders.paymentProof")} data-proof-full onError={onImageError}
              className="block max-h-[75vh] w-full rounded-xl bg-ui-sunken object-contain" />
          )}
        </Dialog>
      )}
    </section>
  );
}

/** A proof was sent but there is no image to show: no file on the order, or the file could not be loaded. */
function NoProofImage({ erased = false }: { erased?: boolean }) {
  return (
    <div role="img" aria-label={t("ordersV2.proofNoImage")} data-proof-missing
      className="flex w-full max-w-xs items-center gap-3 rounded-xl border border-dashed border-ui-line-strong bg-ui-sunken p-3">
      <ImageOff size={20} aria-hidden="true" className="shrink-0 text-ui-ink-muted" />
      <span className="flex flex-col">
        <b className="text-ui-ink">{t("ordersV2.proofNoImage")}</b>
        <span className="text-xs text-ui-ink-muted">{erased ? t("ordersV2.proofErased") : t("ordersV2.proofNoImageHint")}</span>
      </span>
    </div>
  );
}
