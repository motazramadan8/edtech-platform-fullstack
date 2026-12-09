/**
 * Service paused (backend core.suspension; design P2 §3.3): a banner at the top of the content in both shells
 * (AppLayout v1, StaffShell v2), shown while features-state says `suspended`, never dismissible.
 *
 * - The text says the dashboard is read-only and to contact the platform vendor's support team.
 * - The WhatsApp group button shows only for a link that passes the allow-list (lib/suspension.ts); without one
 *   the banner is text only. The link opens in a new tab with rel="noopener noreferrer".
 * - A write the server refused (store/index.ts) highlights it: scrolled into view, outlined for a moment, and the
 *   refusal said in a live region.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PauseCircle } from "lucide-react";
import { t } from "@/i18n";
import { useAppSelector } from "@/store/hooks";
import { ReadOnlyContext, useSuspension, vendorName } from "@/lib/suspension";
import { cn } from "@/lib/utils";

export const HIGHLIGHT_MS = 4000;

function useHighlight(shown: boolean) {
  const highlight = useAppSelector((s) => s.suspension?.highlight ?? 0);
  const ref = useRef<HTMLElement | null>(null);
  // the refusal count whose highlight has ended: the banner is highlighted while the latest one has not
  const [ended, setEnded] = useState(0);
  const flash = shown && highlight > ended;
  useEffect(() => {
    if (!flash) return;
    ref.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    const id = window.setTimeout(() => setEnded(highlight), HIGHLIGHT_MS);
    return () => window.clearTimeout(id);
  }, [flash, highlight]);
  return { ref, flash };
}

export function SuspendedBanner({ look }: { look: "v1" | "v2" }) {
  const { suspended, supportLink } = useSuspension();
  const { ref, flash } = useHighlight(suspended);
  if (!suspended) return null;
  const vendor = vendorName();
  const live = <p role="status" aria-live="polite" className={flash ? "m-0 mt-2 font-semibold" : "sr-only"}>{flash ? t("suspension.refused") : ""}</p>;
  const link = supportLink && (
    <a href={supportLink} target="_blank" rel="noopener noreferrer" data-support-link
      className={look === "v2"
        ? "inline-flex min-h-11 flex-none items-center justify-center rounded-2xl border border-ui-line-strong bg-ui-card px-4 text-sm font-semibold text-ui-ink hover:border-ui-primary-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-primary-ink"
        : "inline-flex flex-none items-center justify-center"}
      style={look === "v1" ? { minHeight: 36, padding: "0 14px", borderRadius: 10, fontSize: 12, fontWeight: 600, color: "#EDF2FA", background: "rgba(245,158,11,0.18)", border: "1px solid rgba(245,158,11,0.45)" } : undefined}>
      {t("suspension.whatsapp", { vendor })}
      <span className="sr-only"> {t("suspension.newTab")}</span>
    </a>
  );
  const text = (
    <div className="min-w-0 flex-1">
      <p className="m-0"><strong>{t("suspension.title")}</strong> {t("suspension.body")} {t("suspension.contact", { vendor })}</p>
      {live}
    </div>
  );

  if (look === "v2") {
    return (
      <section ref={ref} aria-label={t("suspension.label")} data-suspended-banner data-link={supportLink ? "yes" : "no"} data-highlight={flash || undefined}
        className={cn("m-3 mb-0 flex flex-wrap items-center gap-3 rounded-2xl border border-ui-warn/40 bg-ui-warn-bg px-4 py-3 font-ui-body text-sm leading-relaxed text-ui-warn sm:m-4 sm:mb-0",
          flash && "outline-2 outline-offset-2 outline-ui-warn")}>
        <PauseCircle aria-hidden="true" className="h-5 w-5 flex-none" />
        {text}
        {link}
      </section>
    );
  }
  return (
    <section ref={ref} aria-label={t("suspension.label")} data-suspended-banner data-link={supportLink ? "yes" : "no"} data-highlight={flash || undefined}
      className="flex flex-wrap items-center gap-3"
      style={{ margin: "12px 24px 0", padding: "10px 14px", borderRadius: 10, fontSize: 12, lineHeight: 1.6, color: "#FCD34D",
        background: "rgba(245,158,11,0.10)", border: "1px solid rgba(245,158,11,0.35)",
        boxShadow: flash ? "0 0 0 2px rgba(245,158,11,0.85)" : undefined }}>
      <PauseCircle aria-hidden="true" style={{ width: 18, height: 18, flex: "none" }} />
      {text}
      {link}
    </section>
  );
}

/** Each shell's read-only value for its screens (useReadOnly, components/WriteAction.tsx). */
export function ReadOnlyScope({ children }: { children: ReactNode }) {
  const { suspended } = useSuspension();
  return <ReadOnlyContext.Provider value={suspended}>{children}</ReadOnlyContext.Provider>;
}
