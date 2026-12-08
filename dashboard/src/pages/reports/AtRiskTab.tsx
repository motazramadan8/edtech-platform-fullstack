import { Link } from "react-router-dom";
import { Search } from "lucide-react";
import { EmptyChart } from "@/components/charts/charts";
import { fmt } from "@/components/charts/chartTheme";
import { Pager } from "@/components/lib/Pagination";
import { ErrorBox } from "@/components/lib/ui";
import { useFeatureState, useModuleState } from "@/lib/features";
import { usePermissions } from "@/lib/permissions";
import { formatDate, pctBadge } from "@/lib/academic";
import type { RiskReason } from "@/services/analyticsApi";
import { useAtRiskReport } from "./useReports";
import { t } from "@/i18n";

const REASONS: { key: RiskReason; cls: string }[] = [
  { key: "inactive", cls: "badge-amber" },
  { key: "low_grade", cls: "badge-red" },
  { key: "low_completion", cls: "badge-gold" },
  { key: "violations", cls: "badge-red" },
];
// the grade column only while the exams module is on, the violations column only while student_tracking is on
const cols = (exams: boolean, tracking: boolean) =>
  `minmax(180px, 1.6fr) minmax(170px, 1.4fr) 110px ${exams ? "90px " : ""}100px${tracking ? " 80px" : ""}`;

export function AtRiskTab({ course }: { course?: number }) {
  const { reason, setReason, search, setSearch, page, setPage, data, isLoading, isError, isFetching } = useAtRiskReport(course);
  const { canArea } = usePermissions();
  const exams = useFeatureState("exams") !== "off";
  const tracking = useModuleState("student_tracking") !== "off";
  const COLS = cols(exams, tracking);
  if (isError) return <ErrorBox message={t("analytics.loadError")} />;
  const th = data?.thresholds;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {/* reason summary = filters */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 12 }}>
        {REASONS.filter(({ key }) => !data || key in data.summary).map(({ key, cls }) => (
          <button key={key} className="ce-card" aria-pressed={reason === key} onClick={() => setReason(reason === key ? "" : key)}
            style={{
              padding: "14px 16px", textAlign: "start", cursor: "pointer", fontFamily: "inherit",
              borderColor: reason === key ? "var(--gold-600)" : undefined,
            }}>
            <span className={`badge ${cls}`}>{t(`analytics.reason_${key}`)}</span>
            <div style={{ fontFamily: "'Marion', Georgia, serif", fontSize: 24, fontWeight: 700, color: "var(--text-100)", marginTop: 8 }}>
              {data ? fmt(data.summary[key]) : "—"}
            </div>
            <div style={{ fontSize: 11, color: "var(--text-500)", marginTop: 2, lineHeight: 1.5 }}>
              {th ? t(`analytics.reasonRule_${key}`, {
                days: th.inactive_days, grade: th.low_grade, completion: th.low_completion,
                grace: th.completion_grace_days, violations: th.violations,
              }) : ""}
            </div>
          </button>
        ))}
      </div>

      <div className="ce-card" style={{ overflow: "hidden", opacity: isFetching && !isLoading ? 0.7 : 1 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderBottom: "1px solid var(--border-dim)", flexWrap: "wrap" }}>
          <div style={{ position: "relative", flex: 1, maxWidth: 320 }}>
            <Search size={13} style={{ position: "absolute", insetInlineStart: 12, top: "50%", transform: "translateY(-50%)", color: "var(--text-500)" }} />
            <input className="ce-input" style={{ paddingInlineStart: 34 }} value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder={t("analytics.searchStudent")} aria-label={t("analytics.searchStudent")} />
          </div>
          <span style={{ fontSize: 12, color: "var(--text-500)", marginInlineStart: "auto" }}>
            {data ? t("analytics.studentsNeedFollowUp", { count: data.count }) : ""}
          </span>
        </div>
        <div style={{ overflowX: "auto" }}>
          <div style={{ minWidth: 820 }}>
            <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 12, padding: "10px 16px", borderBottom: "1px solid var(--border-dim)",
              fontSize: 10, fontWeight: 700, color: "var(--border-bright)", textTransform: "uppercase", letterSpacing: 0.8 }}>
              <div>{t("analytics.student")}</div><div>{t("analytics.why")}</div><div>{t("analytics.lastActive")}</div>
              {exams && <div>{t("analytics.avgGrade")}</div>}<div>{t("analytics.completion")}</div>{tracking && <div>{t("analytics.violationsShort")}</div>}
            </div>
            {isLoading ? <EmptyChart>{t("analytics.loading")}</EmptyChart>
              : !data?.results.length ? <EmptyChart>{t("analytics.nobodyAtRisk")}</EmptyChart>
                : data.results.map((r) => (
                  <div key={r.user_id} className="ce-row" style={{ display: "grid", gridTemplateColumns: COLS, gap: 12, alignItems: "center" }}>
                    <div style={{ minWidth: 0 }}>
                      {canArea("studentProfile") ? (
                        <Link to={`/students/${r.user_id}/profile`} style={{ fontSize: 13, fontWeight: 600, color: "var(--blue-400)", textDecoration: "none" }}><bdi>{r.name}</bdi></Link>
                      ) : <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-100)" }}><bdi>{r.name}</bdi></span>}
                      {r.phone && <div style={{ fontSize: 11, color: "var(--text-500)", fontFamily: "monospace" }} dir="ltr">{r.phone}</div>}
                    </div>
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                      {r.reasons.map((k) => {
                        const cls = REASONS.find((x) => x.key === k)?.cls ?? "badge-dim";
                        return <span key={k} className={`badge ${cls}`} style={{ fontSize: 10 }}>{t(`analytics.reason_${k}`)}</span>;
                      })}
                      {(r.download_attempts ?? 0) > 0 && <span className="badge badge-red" style={{ fontSize: 10 }}>IDM ×{r.download_attempts}</span>}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-300)" }}>
                      {!r.last_active ? t("analytics.never") : r.days_inactive ? t("analytics.daysAgo", { count: r.days_inactive }) : t("analytics.today")}
                      {r.last_active && <div style={{ fontSize: 10, color: "var(--text-500)" }}>{formatDate(r.last_active, false)}</div>}
                    </div>
                    {exams && <div>{pctBadge(r.avg_grade ?? null)}<div style={{ fontSize: 10, color: "var(--text-500)", marginTop: 2 }}>{t("analytics.examsCount", { count: r.exams ?? 0 })}</div></div>}
                    <div style={{ fontSize: 12, color: "var(--text-100)" }}>{r.completion_pct === null ? "—" : `${fmt(r.completion_pct, 1)}%`}</div>
                    {tracking && <div style={{ fontSize: 12, color: r.violations ? "#FCA5A5" : "var(--text-500)" }}>{r.violations || "—"}</div>}
                  </div>
                ))}
          </div>
        </div>
        {data && <Pager page={data.page ?? page} total={data.count} onChange={setPage} label={t("analytics.studentsLabel")} />}
      </div>
    </div>
  );
}
