/**
 * The staff kit, list screens (wave 4, docs/design/redesign.md §3.2): search, empty state, pager, dialog, stat tile,
 * meter and notice. Tokens only (bg-ui-*, text-ui-*), inside a `.staff-v2` surface.
 */
import { useEffect, useId, useRef, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { t } from "@/i18n";
import { PAGE_SIZE, pageWindow } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import { btnClass, FOCUS, INPUT } from "./styles";

/** A search box with its icon; the label is for screen readers (the placeholder says the same). */
export function SearchField({ value, onChange, label, placeholder, className }: {
  value: string; onChange: (v: string) => void; label: string; placeholder?: string; className?: string;
}) {
  return (
    <div className={cn("relative w-full max-w-80", className)}>
      <Search size={15} aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ui-ink-muted" />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}
        placeholder={placeholder ?? label} className={cn(INPUT, "ps-9")} />
    </div>
  );
}

/** What a list shows when it has nothing: an icon, a line, and an optional action. */
export function EmptyState({ icon, title, hint, action }: { icon?: ReactNode; title: ReactNode; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      {icon && <span aria-hidden="true" className="grid size-11 place-items-center rounded-2xl bg-ui-sunken text-ui-ink-muted">{icon}</span>}
      <p className="m-0 text-sm font-semibold text-ui-ink">{title}</p>
      {hint && <p className="m-0 max-w-md text-[13px] text-ui-ink-muted">{hint}</p>}
      {action}
    </div>
  );
}

/** Footer pager for a server-paginated list (the API `count`); nothing for a single page. */
export function PageNav({ page, total, onChange, pageSize = PAGE_SIZE }: {
  page: number; total: number; onChange: (page: number) => void; pageSize?: number;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  return (
    <nav aria-label={t("pagination.pagination")} className="flex flex-wrap items-center justify-between gap-3 pt-3 text-[13px] text-ui-ink-muted">
      <span className="tabular-nums">{t("staffList.range", { from, to, total })}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={btnClass("quiet", "icon")} disabled={page <= 1} onClick={() => onChange(page - 1)} aria-label={t("pagination.previousPage")}>
          <ChevronLeft size={15} className="flip-rtl" aria-hidden="true" />
        </button>
        {pageWindow(page, pages).map((p, i) => p === null
          ? <span key={`gap-${i}`} aria-hidden="true" className="px-1">…</span>
          : (
            <button key={p} type="button" aria-current={p === page ? "page" : undefined} onClick={() => onChange(p)}
              className={cn(btnClass(p === page ? "primary" : "quiet", "icon"), "tabular-nums")}>{p}</button>
          ))}
        <button type="button" className={btnClass("quiet", "icon")} disabled={page >= pages} onClick={() => onChange(page + 1)} aria-label={t("pagination.nextPage")}>
          <ChevronRight size={15} className="flip-rtl" aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}

/**
 * A modal dialog on the redesign tokens: labelled by its title, closes on Escape, the backdrop or its close button,
 * and moves focus into itself when it opens (and back when it closes).
 */
export function Dialog({ title, onClose, children, footer, width = 560 }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    // an autofocus field first, then the first field, else the dialog itself (never the close button)
    const first = box.current?.querySelector<HTMLElement>("[autofocus]") ?? box.current?.querySelector<HTMLElement>("input, select, textarea");
    (first ?? box.current)?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") close.current(); };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); before?.focus?.(); };
  }, []);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ui-ink/50 px-4 py-[6vh]" onClick={onClose}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: width }} className="flex w-full flex-col gap-4 rounded-2xl border border-ui-line bg-ui-card p-5 text-ui-ink shadow-ui outline-none">
        <div className="flex items-center justify-between gap-3">
          <h2 id={id} dir="auto" className="m-0 font-ui-display text-base font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label={t("staffKit.close")}
            className={cn("grid size-9 place-items-center rounded-lg text-ui-ink-soft hover:bg-ui-sunken", FOCUS)}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {children}
        {footer && <div className="flex flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

/** A headline number with its label. */
export function StatTile({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: string }) {
  return (
    <div title={hint} className="flex flex-col gap-1 rounded-2xl border border-ui-line bg-ui-card px-4 py-3.5">
      <span className="font-ui-display text-[22px] font-bold tabular-nums text-ui-ink">{value ?? "—"}</span>
      <span className="text-xs text-ui-ink-muted">{label}</span>
    </div>
  );
}

/** A 0–100 bar (role=meter). */
export function Meter({ pct, label, className }: { pct: number; label: string; className?: string }) {
  const v = Math.max(0, Math.min(100, pct));
  return (
    <div role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v)} aria-label={label}
      className={cn("h-2 overflow-hidden rounded-full bg-ui-sunken", className)}>
      <span className="block h-full rounded-full bg-ui-primary" style={{ width: `${v}%` }} />
    </div>
  );
}

const NOTICE = { good: "bg-ui-good-bg text-ui-good", warn: "bg-ui-warn-bg text-ui-warn", bad: "bg-ui-bad-bg text-ui-bad" } as const;

/** A short coloured line about the item's state (suspended, waiting, …). */
export function Notice({ tone, children }: { tone: keyof typeof NOTICE; children: ReactNode }) {
  return <div role="status" className={cn("rounded-xl px-4 py-2.5 text-[13px] leading-relaxed", NOTICE[tone])}>{children}</div>;
}
