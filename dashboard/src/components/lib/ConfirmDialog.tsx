import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, HelpCircle, Loader2 } from "lucide-react";
import { ConfirmContext, type ConfirmOptions } from "@/lib/confirm";
import { t } from "@/i18n";
import { Z } from "@/lib/layers";
import { LAYER_GONE_EVENT } from "@/lib/overlayLayer";

interface Pending extends ConfirmOptions {
  resolve: (ok: boolean) => void;
  id: number;
}

let nextId = 0;

/** The buttons' words when a request names none, in the current language. */
const DEFAULT_LABELS = () => ({ confirmLabel: t("confirmDialog.confirm"), cancelLabel: t("confirmDialog.cancel") });

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);

  const confirm = useCallback(
    (options: ConfirmOptions) => new Promise<boolean>((resolve) => setPending({ ...DEFAULT_LABELS(), ...options, resolve, id: ++nextId })),
    [],
  );

  // asked from the v2 shell and the shell went away (its overlay layer with it): the request is answered "no"
  useEffect(() => {
    const onGone = (e: Event) => {
      const gone = (e as CustomEvent<HTMLElement>).detail;
      setPending((p) => {
        if (!p || p.layer !== gone) return p;
        p.resolve(false);
        return null;
      });
    };
    window.addEventListener(LAYER_GONE_EVENT, onGone);
    return () => window.removeEventListener(LAYER_GONE_EVENT, onGone);
  }, []);

  function close(ok: boolean) {
    pending?.resolve(ok);
    setPending(null);
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {/* asked from the v2 shell: in its overlay layer (theme and layer order); otherwise here, as always */}
      {pending && (pending.layer
        ? createPortal(<ConfirmModal key={pending.id} options={pending} onClose={close} />, pending.layer)
        : <ConfirmModal key={pending.id} options={pending} onClose={close} />)}
    </ConfirmContext.Provider>
  );
}

function ConfirmModal({ options, onClose }: { options: ConfirmOptions; onClose: (ok: boolean) => void }) {
  const { title, message, confirmLabel = t("confirmDialog.confirm"), cancelLabel = t("confirmDialog.cancel"), tone = "primary", details, blockedReason, layer } = options;
  const [extra, setExtra] = useState<ReactNode>(null);
  const [loading, setLoading] = useState(!!details);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let alive = true;
    details?.()
      .then((node) => alive && setExtra(node))
      .catch(() => alive && setExtra(null))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [details]);

  useEffect(() => {
    // Danger actions focus Cancel so Enter never destroys anything by accident.
    (tone === "danger" || blockedReason ? cancelRef : confirmRef).current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tone, blockedReason, onClose]);

  const Icon = tone === "danger" || blockedReason ? AlertTriangle : HelpCircle;
  const iconColor = tone === "danger" || blockedReason ? "var(--legacy-bad-ink, #FCA5A5)" : "var(--blue-400)";

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      onClick={() => onClose(false)}
      className={layer ? Z.confirm : undefined}
      style={{ position: "fixed", inset: 0, zIndex: layer ? undefined : 100, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(3px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
    >
      <div className="ce-card-raised" onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: 460, padding: 22 }}>
        <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
          <div style={{ width: 36, height: 36, borderRadius: 10, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: tone === "danger" || blockedReason ? "rgba(239,68,68,0.12)" : "rgba(26,95,160,0.18)" }}>
            <Icon size={18} style={{ color: iconColor }} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 id="confirm-title" style={{ fontSize: 15, fontWeight: 600, color: "var(--text-100)", marginBottom: 6 }}>{title}</h3>
            {message && <div style={{ fontSize: 13, color: "var(--text-300)", lineHeight: 1.6 }}>{message}</div>}
            {blockedReason && <div style={{ fontSize: 13, color: "var(--legacy-bad-ink, #FCA5A5)", lineHeight: 1.6, marginTop: 8 }}>{blockedReason}</div>}
            {loading && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-500)", marginTop: 10 }}>
                <Loader2 size={13} className="animate-spin" /> {t("confirmDialog.checkingWhereThisIsUsed")}
              </div>
            )}
            {extra && <div style={{ marginTop: 10 }}>{extra}</div>}
          </div>
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 20 }}>
          <button ref={cancelRef} className="btn-secondary" onClick={() => onClose(false)}>
            {blockedReason ? t("confirmDialog.close") : cancelLabel}
          </button>
          {!blockedReason && (
            <button ref={confirmRef} className={tone === "danger" ? "btn-danger" : "btn-primary"} disabled={loading} onClick={() => onClose(true)}>
              {confirmLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** "Used in" list for confirm dialogs. */
export function UsageList({ label, items, empty }: { label: string; items: string[]; empty?: string }) {
  if (!items.length) return empty ? <p style={{ fontSize: 12, color: "var(--text-500)" }}>{empty}</p> : null;
  return (
    <div style={{ borderRadius: 10, border: "1px solid var(--border-dim)", background: "rgba(255,255,255,0.02)", padding: "10px 12px" }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: "var(--text-500)", textTransform: "uppercase", letterSpacing: 0.6, marginBottom: 6 }}>{label}</div>
      <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 13, color: "var(--text-100)", lineHeight: 1.7, maxHeight: 160, overflowY: "auto" }}>
        {items.map((item, i) => <li key={i}>{item}</li>)}
      </ul>
    </div>
  );
}
