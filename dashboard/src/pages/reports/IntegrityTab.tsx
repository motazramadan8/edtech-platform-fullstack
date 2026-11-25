import { useState } from "react";
import { Link } from "react-router-dom";
import { Search } from "lucide-react";
import { ChartCard, EmptyChart, KpiTile, StackedDaily } from "@/components/charts/charts";
import { SERIES, fmt } from "@/components/charts/chartTheme";
import { Pager } from "@/components/lib/Pagination";
import { ErrorBox } from "@/components/lib/ui";
import { formatDate } from "@/lib/academic";
import { usePage } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import { useGetIntegrityReportQuery } from "@/services/analyticsApi";
import { t } from "@/i18n";

export function IntegrityTab({ days }: { days: number }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = usePage(`${days}|${search}`);
  const { canArea } = usePermissions();
  const { data, isLoading, isError } = useGetIntegrityReportQuery({ days, page, search: search.trim() || undefined });
  if (isLoading) return <EmptyChart>{t("analytics.loading")}</EmptyChart>;
  if (isError || !data) return <ErrorBox message={t("analytics.loadError")} />;
  const labels = Object.fromEntries(data.types.map((k) => [k, t(`analytics.v_${k}`)]));

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: 12 }}>
        {data.types.map((k) => <KpiTile key={k} label={labels[k]} value={data.by_type[k] ?? 0} />)}
      </div>

      <ChartCard title={t("analytics.violationsPerDay")} hint={t("analytics.violationsHint")}>
        <StackedDaily data={data.daily} keys={data.types} labels={labels} />
      </ChartCard>

      <div className="ce-card" style={{ overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderBottom: "1px solid var(--border-dim)", flexWrap: "wrap" }}>
          <h3 style={{ fontSize: 13, fontWeight: 600, color: "var(--text-100)", flex: 1 }}>{t("analytics.topOffenders")}</h3>
          <div style={{ position: "relative", width: 260 }}>
            <Search size={13} style={{ position: "absolute", insetInlineStart: 12, top: "50%", transform: "translateY(-50%)", color: "var(--text-500)" }} />
            <input className="ce-input" style={{ paddingInlineStart: 34 }} value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder={t("analytics.searchStudent")} aria-label={t("analytics.searchStudent")} />
          </div>
        </div>
        {!data.results.length ? <EmptyChart>{t("analytics.noViolations")}</EmptyChart> : data.results.map((r) => (
          <div key={r.user_id} className="ce-row" style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <div style={{ minWidth: 180, flex: "1 1 180px" }}>
              {canArea("studentProfile")
                ? <Link to={`/students/${r.user_id}/profile`} style={{ fontSize: 13, fontWeight: 600, color: "var(--blue-400)", textDecoration: "none" }}><bdi>{r.name}</bdi></Link>
                : <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-100)" }}><bdi>{r.name}</bdi></span>}
              {r.phone && <div style={{ fontSize: 11, color: "var(--text-500)", fontFamily: "monospace" }} dir="ltr">{r.phone}</div>}
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", flex: "2 1 300px" }}>
              {data.types.filter((k) => r.by_type[k]).map((k) => (
                <span key={k} className="badge badge-dim" style={{ fontSize: 10 }}>
                  <span aria-hidden style={{ width: 8, height: 8, borderRadius: 2, background: SERIES[data.types.indexOf(k) % SERIES.length] }} />
                  {labels[k]} ×{r.by_type[k]}
                </span>
              ))}
            </div>
            <div style={{ fontSize: 12, color: "#FCA5A5", fontWeight: 700, minWidth: 40 }}>{fmt(r.total)}</div>
            <div style={{ fontSize: 11, color: "var(--text-500)", minWidth: 130 }}>{t("analytics.lastAt")}: {formatDate(r.last_at)}</div>
          </div>
        ))}
        <Pager page={data.page ?? page} total={data.count} onChange={setPage} label={t("analytics.studentsLabel")} />
      </div>
    </div>
  );
}
