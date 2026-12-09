/**
 * The staff home header search (Supervisor §23a, the StaffHome board's "طالب، كورس، طلب…" box), v2 only: drawn by
 * StaffHomeV2 and nowhere else, so the current staff home (staff_ui_v2 off) is unchanged.
 *
 * One call, GET /api/dashboard/search/ (services/searchApi.ts), sent SEARCH_ENTRY_MS after the last key and only
 * once the trimmed text has SEARCH_MIN_CHARS characters. The server decides what the viewer may see: a section is
 * drawn only when its key is in the answer (absent = no access, so no group at all; present and empty = no
 * matches). Each row is a link to the item's own `path`, exactly as the server sent it.
 *
 * ARIA 1.2 combobox with a listbox popup: the focus stays in the input, ArrowUp / ArrowDown move the active option
 * (aria-activedescendant), Enter opens it, Escape closes the popup. Colours only through the ui-v2 tokens.
 */
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { BookOpen, GraduationCap, Loader2, Receipt, Search } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Z } from "@/lib/layers";
import {
  SEARCH_MIN_CHARS, useDashboardSearchQuery,
  type CourseSearchItem, type DashboardSearchResult, type OrderSearchItem, type StudentSearchItem,
} from "@/services/searchApi";
import { INPUT } from "@/components/kit/styles";
import { Chip, type ChipTone } from "@/components/kit/ui";
import { orderStatusLabel } from "@/pages/orders/useOrdersList";

/** Wait this long after the last key before searching. */
export const SEARCH_ENTRY_MS = 250;

type SectionKey = "students" | "courses" | "orders";
const SECTIONS: { key: SectionKey; icon: typeof Search; label: () => string }[] = [
  { key: "students", icon: GraduationCap, label: () => t("staffSearch.students") },
  { key: "courses", icon: BookOpen, label: () => t("staffSearch.courses") },
  { key: "orders", icon: Receipt, label: () => t("staffSearch.orders") },
];

type AnyItem = StudentSearchItem | CourseSearchItem | OrderSearchItem;
interface Option { section: SectionKey; item: AnyItem; id: string }

const ORDER_TONE: Record<string, ChipTone> = { PENDING: "warn", PAID: "good", CANCELLED: "bad" };

/** The secondary line: the server's subtitle, or (courses) worded here from the course's own fields. */
function secondLine(section: SectionKey, item: AnyItem): string | null {
  if (item.subtitle) return item.subtitle;
  if (section === "courses") {
    const c = item as CourseSearchItem;
    return [c.is_active ? t("staffSearch.courseActive") : t("staffSearch.courseHidden"),
      t("staffHomeV2.studentsCount", { count: c.enrollment_count })].join(" · ");
  }
  return null;
}

/** Only an in-app path ("/…", never "//host…") is ever linked to (review of #132: the server builds them, keep it so). */
function isInternalPath(path: unknown): path is string {
  return typeof path === "string" && path.startsWith("/") && !path.startsWith("//");
}

export function HeaderSearch() {
  const navigate = useNavigate();
  const base = useId();
  const listId = `${base}-list`;
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  // the active option belongs to one result set: a new term starts with none active
  const [nav, setNav] = useState({ term: "", index: -1 });

  const typed = text.trim();
  useEffect(() => {
    const id = window.setTimeout(() => setTerm(typed), SEARCH_ENTRY_MS);
    return () => window.clearTimeout(id);
  }, [typed]);

  const ready = term.length >= SEARCH_MIN_CHARS;
  const { currentData, isFetching, isError } = useDashboardSearchQuery(term, { skip: !ready });
  const data: DashboardSearchResult | undefined = ready && term === typed ? currentData : undefined;

  const sections = data ? SECTIONS.filter((s) => data[s.key]) : [];
  const rowsOf = (key: SectionKey) => (data![key]!.items as AnyItem[]).filter((item) => isInternalPath(item.path));
  const options: Option[] = sections.flatMap((s) =>
    rowsOf(s.key).map((item) => ({ section: s.key, item, id: `${base}-${s.key}-${item.id}` })));
  const active = nav.term === term && nav.index < options.length ? nav.index : -1;
  const activeId = active >= 0 ? options[active].id : undefined;

  const longEnough = typed.length >= SEARCH_MIN_CHARS;
  const loading = longEnough && !data && (typed !== term || isFetching);
  const failed = longEnough && !data && !loading && isError;
  const expanded = open && longEnough;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  const close = () => { setOpen(false); setNav({ term, index: -1 }); };
  const go = (o: Option) => { close(); navigate(o.item.path); };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!expanded) { setOpen(true); return; }
      if (!options.length) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      const next = active < 0 ? (step === 1 ? 0 : options.length - 1) : (active + step + options.length) % options.length;
      setNav({ term, index: next });
    } else if (e.key === "Enter") {
      if (expanded && active >= 0) { e.preventDefault(); go(options[active]); }
    } else if (e.key === "Escape") {
      if (expanded) { e.preventDefault(); close(); }
    }
  };

  const total = sections.reduce((n, s) => n + data![s.key]!.items.length, 0);
  const matches = sections.reduce((n, s) => n + data![s.key]!.count, 0);

  return (
    <div
      className="relative w-full min-w-0 sm:w-72"
      data-header-search
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) close(); }}
    >
      <Search size={15} aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ui-ink-muted" />
      <input
        type="search"
        role="combobox"
        aria-label={t("staffSearch.label")}
        placeholder={t("staffSearch.placeholder")}
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded ? activeId : undefined}
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(e) => { setText(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        className={cn(INPUT, "ps-9 [&::-webkit-search-cancel-button]:hidden")}
      />
      <span role="status" aria-live="polite" className="sr-only">
        {expanded && data ? (total ? t("staffSearch.results", { count: matches }) : t("staffSearch.empty")) : ""}
      </span>
      <div
        id={listId}
        role="listbox"
        aria-label={t("staffSearch.label")}
        aria-busy={loading || undefined}
        hidden={!expanded}
        // keep focus in the box: a mousedown on a row, a header or the scrollbar must not blur and close the popup
        // before the click lands (review of #132; Safari does not focus links on mousedown)
        onMouseDown={(e) => e.preventDefault()}
        data-search-popup
        className={cn(
          "absolute inset-x-0 top-full mt-2 max-h-[min(70vh,32rem)] overflow-y-auto rounded-2xl border border-ui-line",
          "bg-ui-card p-1.5 text-start shadow-ui sm:inset-x-auto sm:start-0 sm:w-[26rem]", Z.popover,
        )}
      >
        {loading && (
          <div data-search-state="loading" className="flex items-center gap-2 px-3 py-3 text-[13px] text-ui-ink-muted">
            <Loader2 size={15} aria-hidden="true" className="animate-spin" /> {t("staffSearch.loading")}
          </div>
        )}
        {failed && <div data-search-state="error" className="px-3 py-3 text-[13px] text-ui-bad">{t("staffSearch.error")}</div>}
        {data && total === 0 && (
          <div data-search-state="empty" className="px-3 py-3 text-[13px] text-ui-ink-muted">{t("staffSearch.empty")}</div>
        )}
        {data && total > 0 && sections.map((s) => {
          const section = data[s.key]!;
          const head = `${base}-${s.key}-head`;
          return (
            <div key={s.key} role="group" aria-labelledby={head} data-search-section={s.key} className="py-1">
              <div id={head} className="flex items-center justify-between gap-3 px-3 pb-1 pt-1.5 text-xs font-semibold text-ui-ink-muted">
                <span className="flex items-center gap-1.5"><s.icon size={13} aria-hidden="true" /> {s.label()}</span>
                <span data-search-count className="font-normal tabular-nums">{t("staffSearch.results", { count: section.count })}</span>
              </div>
              {rowsOf(s.key).map((item) => {
                const index = options.findIndex((x) => x.section === s.key && x.item === item);
                const o = options[index];
                const isActive = index === active;
                const sub = secondLine(s.key, item);
                const status = s.key === "orders" ? (item as OrderSearchItem) : null;
                return (
                  <Link
                    key={o.id}
                    id={o.id}
                    to={item.path}
                    role="option"
                    aria-selected={isActive}
                    tabIndex={-1}
                    data-search-item={s.key}
                    onClick={close}
                    onMouseMove={() => { if (!isActive) setNav({ term, index }); }}
                    className={cn(
                      "flex items-center gap-3 rounded-xl px-3 py-2 text-ui-ink no-underline",
                      isActive ? "bg-ui-sunken" : "hover:bg-ui-sunken",
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium"><bdi>{item.title}</bdi></span>
                      {sub && <span className="block truncate text-xs text-ui-ink-muted"><bdi>{sub}</bdi></span>}
                    </span>
                    {status && <Chip tone={ORDER_TONE[status.status] ?? "neutral"}>{orderStatusLabel(status)}</Chip>}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
