import { useState } from "react";
import { FileText, Maximize2, ShieldX } from "lucide-react";
import { ErrorBox, Modal } from "@/components/lib/ui";
import { apiErrorMessage } from "@/services/academicApi";
import { useRejectProofMutation } from "@/services/ordersApi";
import type { Order } from "@/types";
import { t } from "@/i18n";
import { formatDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { WriteAction } from "@/components/WriteAction";

const STATUS: Record<Order["proof_status"], { cls: string; label: () => string }> = {
  NONE: { cls: "badge-dim", label: () => t("orders.noProof") },
  SUBMITTED: { cls: "badge-amber", label: () => t("orders.proofSubmitted") },
  REJECTED: { cls: "badge-red", label: () => t("orders.proofRejected") },
  ACCEPTED: { cls: "badge-green", label: () => t("orders.proofAccepted") },
};

/** The student's payment proof on an order: preview, details and the reject action
 *  (approving uses the order's existing "Approve & grant license" button). */
export function ProofPanel({ order, canDecide }: { order: Order; canDecide: boolean }) {
  const [zoom, setZoom] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [reject, { isLoading }] = useRejectProofMutation();
  if (order.status === "CANCELLED" && order.proof_status === "NONE") return null;
  const st = STATUS[order.proof_status] ?? STATUS.NONE;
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
    <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border-dim)", display: "flex", gap: 14, alignItems: "flex-start", flexWrap: "wrap" }}>
      {order.proof_url && (order.proof_is_pdf ? (
        <a href={order.proof_url} target="_blank" rel="noreferrer" className="btn-secondary" style={{ textDecoration: "none", fontSize: 12 }}>
          <FileText size={14} /> {t("orders.openPdf")}
        </a>
      ) : (
        <button type="button" onClick={() => setZoom(true)} aria-label={t("orders.enlarge")}
          style={{ position: "relative", padding: 0, border: "1px solid var(--border-medium)", borderRadius: 10, overflow: "hidden", cursor: "zoom-in", background: "none" }}>
          <img src={order.proof_url} alt={t("orders.paymentProof")} style={{ width: 96, height: 96, objectFit: "cover", display: "block" }} />
          <span style={{ position: "absolute", insetInlineEnd: 4, bottom: 4, background: "rgba(0,0,0,0.6)", borderRadius: 6, padding: 3, display: "flex", color: "white" }}>
            <Maximize2 size={11} />
          </span>
        </button>
      ))}

      <div style={{ flex: 1, minWidth: 200, display: "grid", gap: 4, fontSize: 12 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontWeight: 600, color: "var(--text-300)" }}>{t("orders.paymentProof")}</span>
          <span className={`badge ${st.cls}`}>{st.label()}</span>
        </div>
        {order.payment_reference && (
          <div><span style={{ color: "var(--text-500)" }}>{t("orders.transactionNo")}: </span>
            <span style={{ color: "var(--text-100)", fontFamily: "monospace" }} dir="ltr">{order.payment_reference}</span></div>
        )}
        {order.proof_note && (
          <div><span style={{ color: "var(--text-500)" }}>{t("orders.studentNote")}: </span><bdi style={{ color: "var(--text-100)" }}>{order.proof_note}</bdi></div>
        )}
        {when && <div style={{ color: "var(--text-500)" }}>{t("orders.uploaded")}: {when}</div>}
        {order.proof_rejection_reason && order.proof_status === "REJECTED" && (
          <div style={{ color: "#FCA5A5" }}>{t("orders.lastRejection")}: <bdi>{order.proof_rejection_reason}</bdi></div>
        )}
        {order.reviewed_by_name && order.proof_status !== "SUBMITTED" && (
          <div style={{ color: "var(--text-500)" }}>{t("orders.reviewedBy", { name: order.reviewed_by_name })}</div>
        )}
      </div>

      {canDecide && !order.user_erased && order.status === "PENDING" && order.proof_status === "SUBMITTED" && (
        <WriteAction><button className="btn-danger" style={{ fontSize: 12, alignSelf: "center" }} onClick={() => { setRejecting(true); setError(null); }}>
          <ShieldX size={14} /> {t("orders.rejectProof")}
        </button></WriteAction>
      )}

      {zoom && order.proof_url && (
        <Modal title={`${t("orders.paymentProof")} — #${order.reference}`} onClose={() => setZoom(false)} width={860}>
          <img src={order.proof_url} alt={t("orders.paymentProof")} style={{ width: "100%", maxHeight: "75vh", objectFit: "contain", borderRadius: 10, background: "var(--navy-950)" }} />
        </Modal>
      )}

      {rejecting && (
        <Modal title={t("orders.rejectProofTitle")} onClose={() => setRejecting(false)} width={480}>
          <p style={{ fontSize: 12, color: "var(--text-300)", marginBottom: 10 }}>{t("orders.rejectProofBody")}</p>
          <textarea className="ce-input" rows={3} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)}
            placeholder={t("orders.rejectReasonPlaceholder", { paid: formatMoney(150), total: formatMoney(300) })} aria-label={t("orders.rejectReason")} dir="auto" />
          <div style={{ marginTop: 10 }}><ErrorBox message={error} /></div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
            <button className="btn-secondary" onClick={() => setRejecting(false)}>{t("orders.cancelAction")}</button>
            <WriteAction><button className="btn-danger" disabled={isLoading || !reason.trim()} onClick={submit}>
              <ShieldX size={14} /> {t("orders.rejectProof")}
            </button></WriteAction>
          </div>
        </Modal>
      )}
    </div>
  );
}
