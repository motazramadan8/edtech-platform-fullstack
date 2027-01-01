/**
 * The staff kit (docs/design/redesign.md §2.2, §3.2, plan PR 15): small presentational pieces shared by the
 * redesigned staff screens. Colours come only from the redesign tokens (bg-ui-*, text-ui-*); they resolve inside
 * a `.staff-v2` surface. Btn, Field, Card, CardTitle, Chip, Alert, Status and Muted moved here unchanged from the
 * redesigned course builder (pages/courses/v2/ui.tsx re-exports them).
 */
import { useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode,
  type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { t } from "@/i18n";
import { PAGE_SIZE, PAGE_SIZES, pageWindow } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import { Z } from "@/lib/layers";
import { btnClass, FOCUS, INPUT, type Tone } from "./styles";

export function Btn({ tone, size, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; size?: "md" | "sm" | "icon" }) {
  return <button type="button" {...rest} className={cn(btnClass(tone, size), className)} />;
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-2 text-[13px] font-semibold text-ui-ink-soft">
      {label}
      {children}
      {(error || hint) && <span className={cn("text-xs font-normal", error ? "text-ui-bad" : "text-ui-ink-muted")}>{error ?? hint}</span>}
    </label>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn("rounded-2xl border border-ui-line bg-ui-card", className)}>{children}</section>;
}

export function CardTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ui-line px-5 py-4">
      <h2 className="m-0 font-ui-display text-base font-semibold text-ui-ink">{children}</h2>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export type ChipTone = "neutral" | "primary" | "accent" | "good" | "warn" | "bad";
const CHIPS: Record<ChipTone, string> = {
  neutral: "border border-ui-line-strong text-ui-ink-soft",
  primary: "bg-ui-tint-primary text-ui-primary-ink",
  accent: "bg-ui-tint-accent text-ui-accent-ink",
  good: "bg-ui-good-bg text-ui-good",
  warn: "bg-ui-warn-bg text-ui-warn",
  bad: "bg-ui-bad-bg text-ui-bad",
};

export function Chip({ tone = "neutral", dot, wrap, children }: { tone?: ChipTone; dot?: boolean; /** let a long label wrap inside a narrow cell instead of being cut off */ wrap?: boolean; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-lg px-2.5 py-0.5 text-xs font-semibold", wrap ? "whitespace-normal text-start" : "whitespace-nowrap", CHIPS[tone])}>
      {dot && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function Alert({ message }: { message: string | null }) {
  if (!message) return null;
  return <div role="alert" className="rounded-xl bg-ui-bad-bg px-4 py-2.5 text-sm text-ui-bad">{message}</div>;
}

export function Status({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <p role="status" className="m-0 text-[13px] text-ui-good">{children}</p>;
}

export function Muted({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("m-0 text-[13px] text-ui-ink-muted", className)}>{children}</p>;
}

/* ── Form fields: the kit's input look (INPUT), for use inside <Field> ─────────────── */

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={cn(INPUT, className)} />;
}

export function Select({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...rest} className={cn(INPUT, "pe-8", className)} />;
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...rest} className={cn(INPUT, "h-auto min-h-20 py-2", className)} />;
}

/* ── Tabs: a tablist with arrow keys, Home and End (WAI-ARIA tabs); the caller draws the panel ─────────── */

export interface TabItem<T extends string> { id: T; label: ReactNode; count?: number }

export function Tabs<T extends string>({ tabs, value, onChange, label, className }: {
  tabs: TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  /** the tablist's accessible name */
  label: string;
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const base = useId();
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = tabs.findIndex((x) => x.id === value);
    // the reading direction: the nearest dir attribute (the app sets it on <html>)
    const rtl = (e.currentTarget.closest("[dir]")?.getAttribute("dir") ?? document.documentElement.dir) === "rtl";
    const step = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 } as Record<string, number>;
    let next = -1;
    if (e.key in step) next = (i + step[e.key] + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    onChange(tabs[next].id);
    refs.current[next]?.focus();
  }
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKey}
      className={cn("inline-flex max-w-full gap-1 overflow-x-auto rounded-xl bg-ui-sunken p-1 text-[13.5px]", className)}>
      {tabs.map((x, i) => {
        const on = x.id === value;
        return (
          <button key={x.id} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" id={`${base}-${x.id}`}
            aria-selected={on} tabIndex={on ? 0 : -1} onClick={() => onChange(x.id)}
            className={cn("inline-flex shrink-0 items-center gap-2 rounded-[9px] px-3.5 py-2", FOCUS,
              on ? "bg-ui-card font-semibold text-ui-ink shadow-sm" : "text-ui-ink-muted hover:text-ui-ink")}>
            {x.label}
            {x.count !== undefined && (
              <span className="rounded-md bg-ui-tint-primary px-1.5 text-xs font-semibold tabular-nums text-ui-primary-ink">{x.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ── Table: a real <table> with a caption, one header row and an empty state ───────────
   Owner's rule (27 Dec 2026): in every table a heading and its values start at the column's start edge (right in Arabic,
   left in English), numbers, amounts, dates and buttons included. So a column has no alignment of its own. */

export interface Column<R> {
  key: string;
  header: ReactNode;
  cell: (row: R) => ReactNode;
  className?: string;
}

export function Table<R>({ columns, rows, rowKey, caption, empty, onRowClick, selectedKey, stickyHeader, busy, rowLabel }: {
  columns: Column<R>[];
  rows: R[];
  rowKey: (row: R) => string | number;
  /** what the table lists (read by screen readers; visually hidden) */
  caption: string;
  /** shown in place of the rows when there are none */
  empty?: ReactNode;
  /** a row opens something: the row is then also reachable with Tab and opens with Enter or Space */
  onRowClick?: (row: R) => void;
  selectedKey?: string | number | null;
  /** the table scrolls inside its own box (up to 70% of the viewport) and the header row stays on top */
  stickyHeader?: boolean;
  /** the rows are being refreshed (a new page, search or filter): dimmed, and aria-busy */
  busy?: boolean;
  /** the accessible name of a clickable row (for example the student's name) */
  rowLabel?: (row: R) => string;
}) {
  function onRowKey(e: KeyboardEvent<HTMLTableRowElement>, r: R) {
    // only the row itself: Enter or Space on a button or link inside the row keeps its own meaning
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    onRowClick?.(r);
  }
  // relative: the visually hidden caption and headings are positioned, so without it they leave this scroll box and make
  // the whole page scroll (sideways on a phone, and past the end of the shell)
  return (
    <div aria-busy={busy || undefined}
      className={cn("relative rounded-2xl border border-ui-line bg-ui-card", stickyHeader ? "max-h-[70vh] overflow-auto" : "overflow-x-auto",
        busy && "opacity-70")}>
      <table className="w-full border-collapse text-sm text-ui-ink">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-ui-line bg-ui-sunken text-xs text-ui-ink-muted">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cn("px-3 py-2.5 text-start font-semibold xl:px-4",
                stickyHeader && cn("sticky top-0 bg-ui-sunken shadow-[inset_0_-1px_0_var(--ui-line)]", Z.tableHead), c.className)}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan={columns.length} className="px-4 py-8 text-center text-[13px] text-ui-ink-muted">{empty ?? t("staffKit.empty")}</td></tr>
          ) : rows.map((r) => {
            const key = rowKey(r);
            return (
              <tr key={key} aria-selected={onRowClick ? key === selectedKey : undefined}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={onRowClick ? (e) => onRowKey(e, r) : undefined}
                aria-label={onRowClick && rowLabel ? rowLabel(r) : undefined}
                className={cn("border-b border-ui-line last:border-b-0",
                  onRowClick && cn("cursor-pointer hover:bg-ui-sunken", FOCUS), key === selectedKey && "bg-ui-tint-primary")}>
                {columns.map((c) => (
                  <td key={c.key} className={cn("px-3 py-3 text-start tabular-nums xl:px-4", c.className)}>{c.cell(r)}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ── Inspector: the side panel for the selected item (studio, course builder) ─────────── */

export function InspectorPanel({ title, actions, onClose, children, className }: {
  title: ReactNode;
  actions?: ReactNode;
  /** a close button, when the panel can be dismissed */
  onClose?: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <aside aria-label={typeof title === "string" ? title : t("staffKit.inspector")}
      className={cn("flex min-w-0 flex-col gap-4 rounded-2xl border border-ui-line bg-ui-card p-[18px] text-ui-ink", className)}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 font-ui-display text-[15px] font-semibold">{title}</h2>
        <div className="flex items-center gap-1">
          {actions}
          {onClose && (
            <button type="button" onClick={onClose} aria-label={t("staffKit.close")}
              className={cn("grid size-9 place-items-center rounded-lg text-ui-ink-soft hover:bg-ui-sunken", FOCUS)}>
              <X size={16} />
            </button>
          )}
        </div>
      </div>
      {children}
    </aside>
  );
}

/* ── Top bar: a page's header row (back, eyebrow, title, actions) ─────────── */

export function StaffTopBar({ title, eyebrow, back, actions }: {
  title: ReactNode;
  eyebrow?: ReactNode;
  /** a back link or button, drawn first */
  back?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className={cn("sticky top-0 flex flex-wrap items-center gap-3.5 border-b border-ui-line bg-ui-card px-[18px] py-2.5 text-ui-ink", Z.header)}>
      {back}
      <div className="flex min-w-0 flex-col">
        {eyebrow && <span className="text-xs text-ui-ink-muted">{eyebrow}</span>}
        <h1 dir="auto" className="m-0 truncate font-ui-display text-[17px] font-bold">{title}</h1>
      </div>
      {actions && <div className="ms-auto flex flex-wrap items-center gap-2.5">{actions}</div>}
    </header>
  );
}

/* ── Search and pages: the toolbar search box and the footer pager of a server-paginated table ─────────── */

/** A search box: the kit input with a search icon; `label` is its accessible name and placeholder. */
export function SearchInput({ label, className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: string }) {
  return (
    <div className={cn("relative min-w-0", className)}>
      <Search size={15} aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ui-ink-muted" />
      <input type="search" aria-label={label} placeholder={label} {...rest} className={cn(INPUT, "ps-9")} />
    </div>
  );
}

/**
 * The footer pager of every v2 table (server-paginated; pass the API `count` and, when present, its clamped `page`):
 * the rows shown and the total, "page x of y", previous / numbered pages / next, and, when `onPageSizeChange` is
 * given, a rows-per-page choice. Nothing when everything fits on one page and there is no size to choose.
 * Pair it with usePage() so the page lives in the URL (`?page=`). `busy` disables it while a page loads.
 */
export function TablePager({ page, total, onChange, pageSize = PAGE_SIZE, onPageSizeChange, busy = false }: {
  page: number;
  total: number;
  onChange: (page: number) => void;
  pageSize?: number;
  onPageSizeChange?: (size: number) => void;
  busy?: boolean;
}) {
  const sizeId = useId();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const sizeChoice = !!onPageSizeChange && total > PAGE_SIZES[0];
  if (pages <= 1 && !sizeChoice) return null;
  const current = Math.min(Math.max(page, 1), pages);
  const from = (current - 1) * pageSize + 1;
  const to = Math.min(current * pageSize, total);
  return (
    <nav aria-label={t("pagination.pagination")} aria-busy={busy || undefined}
      className="flex flex-wrap items-center justify-between gap-3 px-1 py-2 text-[13px] text-ui-ink-muted">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="tabular-nums">{t("pagination.showing")} <bdi>{from}–{to}</bdi> {t("pagination.of")} {total}</span>
        {pages > 1 && <span className="tabular-nums" data-testid="pager-page-of">{t("pagination.pageOf", { page: current, pages })}</span>}
        {sizeChoice && (
          <span className="flex items-center gap-2">
            <label htmlFor={sizeId}>{t("pagination.perPage")}</label>
            <Select id={sizeId} value={pageSize} disabled={busy} className="h-8 w-auto"
              onChange={(e) => onPageSizeChange(Number(e.target.value))}>
              {PAGE_SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
            </Select>
          </span>
        )}
      </div>
      {pages > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Btn size="sm" disabled={busy || current <= 1} onClick={() => onChange(current - 1)} aria-label={t("pagination.previousPage")}>
            <ChevronRight size={14} aria-hidden="true" className="ltr:rotate-180" />
          </Btn>
          {pageWindow(current, pages).map((p, i) => p === null
            ? <span key={`gap-${i}`} aria-hidden="true" className="px-1">…</span>
            : <Btn key={p} size="sm" tone={p === current ? "primary" : "quiet"} aria-current={p === current ? "page" : undefined}
                disabled={busy && p !== current} onClick={() => p !== current && onChange(p)} className="min-w-8 tabular-nums">{p}</Btn>)}
          <Btn size="sm" disabled={busy || current >= pages} onClick={() => onChange(current + 1)} aria-label={t("pagination.nextPage")}>
            <ChevronLeft size={14} aria-hidden="true" className="ltr:rotate-180" />
          </Btn>
        </div>
      )}
    </nav>
  );
}
