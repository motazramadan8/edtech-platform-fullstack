import type { ReactNode } from "react";
import { t } from "@/i18n";
import { Overlay } from "@/components/OverlayLayer";
import { useOverlayLayer } from "@/lib/overlayLayer";
import { Z } from "@/lib/layers";

/** `group` renders a <div role="group"> instead of a <label> — use it around composite
 *  controls (e.g. Dropzone) where a wrapping label would re-trigger their inner input. */
export function Field({ label, children, group }: { label: string; children: ReactNode; group?: boolean }) {
  const caption = (
    <span style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--text-500)", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 6 }}>
      {label}
    </span>
  );
  if (group) return <div role="group" aria-label={label}>{caption}{children}</div>;
  return (
    <label style={{ display: "block" }}>
      {caption}
      {children}
    </label>
  );
}

export function Panel({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="ce-card" style={{ padding: 20, marginBottom: 16 }}>
      {(title || actions) && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14, gap: 8, flexWrap: "wrap" }}>
          {title && <h3 style={{ fontSize: 14, fontWeight: 600, color: "var(--text-100)" }}>{title}</h3>}
          {actions && <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{actions}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

/** In the v2 shell it is drawn in the overlay layer, on the redesign tokens and the shared layer order
 *  (components/OverlayLayer.tsx); with staff_ui_v2 off, in place at z-index 50, as always. */
export function Modal({ title, onClose, children, width = 640 }: { title: string; onClose: () => void; children: ReactNode; width?: number }) {
  const layer = useOverlayLayer();
  return (
    <Overlay>
      <div
        role="dialog"
        aria-modal="true"
        onClick={onClose}
        className={layer ? Z.modal : undefined}
        style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "6vh 16px", zIndex: layer ? undefined : 50, overflowY: "auto" }}
      >
        <div className="ce-card-raised" onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: width, padding: 24 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
            <h3 style={{ fontSize: 15, fontWeight: 600, color: "var(--text-100)" }}>{title}</h3>
            <button className="btn-secondary" onClick={onClose} aria-label={t("ui.close")}>✕</button>
          </div>
          {children}
        </div>
      </div>
    </Overlay>
  );
}

export function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" style={{ padding: "10px 12px", borderRadius: 10, marginBottom: 12, fontSize: 12, background: "var(--legacy-bad-tint, rgba(239,68,68,0.12))", color: "var(--legacy-bad-ink, #FCA5A5)", border: "1px solid rgba(239,68,68,0.25)" }}>
      {message}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div style={{ padding: 28, textAlign: "center", fontSize: 13, color: "var(--text-500)" }}>{children}</div>;
}
