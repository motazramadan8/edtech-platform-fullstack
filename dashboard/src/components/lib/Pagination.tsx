import { PAGE_SIZE, pageWindow } from "@/lib/pagination";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { t } from "@/i18n";
import { ltrRange } from "@/components/charts/chartTheme";

/** Footer pager for server-paginated lists/tables (pass the API `count`). Renders nothing for a single page. */
export function Pager({
  page, total, onChange, pageSize = PAGE_SIZE, label = "items",
}: {
  page: number;
  total: number;
  onChange: (page: number) => void;
  pageSize?: number;
  label?: string;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (totalPages <= 1) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const btn = { padding: "5px 9px", fontSize: 11, minWidth: 30, justifyContent: "center" } as const;

  return (
    <nav
      aria-label={t("pagination.pagination")}
      style={{
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap",
        padding: "12px 20px", borderTop: "1px solid #1A2E48",
      }}
    >
      <span style={{ fontSize: 11, color: "#4A6480" }}>
        {t("pagination.showing")}{" "}{ltrRange(`${from}–${to}`)} {t("pagination.of")}{" "}{total} {label} {t("pagination.page")}{" "}{page} {t("pagination.of")}{" "}{totalPages}
      </span>
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <button className="btn-secondary" style={btn} disabled={page <= 1} onClick={() => onChange(1)} aria-label={t("pagination.firstPage")}><ChevronsLeft size={12} /></button>
        <button className="btn-secondary" style={btn} disabled={page <= 1} onClick={() => onChange(page - 1)} aria-label={t("pagination.previousPage")}><ChevronLeft size={12} /></button>
        {pageWindow(page, totalPages).map((p, i) =>
          p === null ? (
            <span key={`gap-${i}`} style={{ fontSize: 11, color: "#4A6480", padding: "0 2px" }}>…</span>
          ) : (
            <button
              key={p}
              className={p === page ? "btn-primary" : "btn-secondary"}
              style={btn}
              aria-current={p === page ? "page" : undefined}
              onClick={() => onChange(p)}
            >
              {p}
            </button>
          ),
        )}
        <button className="btn-secondary" style={btn} disabled={page >= totalPages} onClick={() => onChange(page + 1)} aria-label={t("pagination.nextPage")}><ChevronRight size={12} /></button>
        <button className="btn-secondary" style={btn} disabled={page >= totalPages} onClick={() => onChange(totalPages)} aria-label={t("pagination.lastPage")}><ChevronsRight size={12} /></button>
      </div>
    </nav>
  );
}
