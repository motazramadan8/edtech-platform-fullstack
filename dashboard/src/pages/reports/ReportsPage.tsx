import { Clock, Eye, TrendingDown } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { useGetAvgExamTimeQuery, useGetIdleReportQuery, useGetWatchTimeReportQuery } from "@/services/reportsApi";
import { formatDuration } from "@/lib/utils";
import { Pager } from "@/components/lib/Pagination";
import { usePage } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import { t } from "@/i18n";

function ReportSection({ icon: Icon, title, sub, iconColor, children }: {
  icon: React.ElementType; title: string; sub?: string;
  iconColor: string; children: React.ReactNode;
}) {
  return (
    <div className="ce-card" style={{ overflow: "hidden", marginBottom: 16 }}>
      <div style={{
        display: "flex", alignItems: "center", gap: 12,
        padding: "16px 20px", borderBottom: "1px solid #1A2E48",
      }}>
        <div style={{
          width: 34, height: 34, borderRadius: 10,
          background: `${iconColor}18`, border: `1px solid ${iconColor}30`,
          display: "flex", alignItems: "center", justifyContent: "center",
          color: iconColor, flexShrink: 0,
        }}>
          <Icon size={16} />
        </div>
        <div>
          <div style={{ fontSize: 14, fontWeight: 600, color: "#EDF2FA" }}>{title}</div>
          {sub && <div style={{ fontSize: 11, color: "#4A6480", marginTop: 1 }}>{sub}</div>}
        </div>
      </div>
      {children}
    </div>
  );
}

function TableHeader({ cols }: { cols: string[] }) {
  return (
    <div style={{
      display: "grid", gridTemplateColumns: cols.map(() => "1fr").join(" "),
      padding: "10px 20px", borderBottom: "1px solid #1A2E48",
      fontSize: 10, fontWeight: 700, color: "#2E5080",
      textTransform: "uppercase", letterSpacing: 0.8,
    }}>
      {cols.map((c) => <div key={c}>{c}</div>)}
    </div>
  );
}

export function ReportsPage() {
  const [examPage, setExamPage] = usePage();
  const [idlePage, setIdlePage] = usePage();
  const [watchPage, setWatchPage] = usePage();
  const { can } = usePermissions();
  const show = {
    exam: can("courses.view_assessment"),
    idle: can("tracking.view_behaviorsession"),
    watch: can("tracking.view_behaviorevent"),
  };
  const { data: examTime } = useGetAvgExamTimeQuery({ page: examPage }, { skip: !show.exam });
  const { data: idle } = useGetIdleReportQuery({ page: idlePage }, { skip: !show.idle });
  const { data: watchTime } = useGetWatchTimeReportQuery({ page: watchPage }, { skip: !show.watch });

  const emptyState = (label: string) => (
    <div style={{ textAlign: "center", padding: "32px 20px", color: "#4A6480", fontSize: 13 }}>
      {t("reports.no")}{" "}{label} {t("reports.dataRecordedYet")}
    </div>
  );

  return (
    <div>
      <TopBar title={t("reports.reports")} subtitle={t("reports.internalAnalyticsAndUsageStatistics")} />
      <div style={{ padding: "28px" }}>

        {/* Exam time */}
        {show.exam && <ReportSection icon={Clock} title={t("reports.averageExamTime")} sub={t("reports.timeSpentPerAssessment")} iconColor="#3A8FE0">
          {!examTime?.results?.length ? emptyState("exam") : (
            <>
              <TableHeader cols={["Assessment", "Avg Time", "Submissions"]} />
              {examTime.results.map((r) => (
                <div key={r.assessment_id} className="ce-row" style={{ display: "grid", gridTemplateColumns: "1fr auto auto", gap: 20 }}>
                  <div style={{ fontSize: 13, color: "#EDF2FA" }}>{r.title}</div>
                  <div style={{ fontSize: 13, fontFamily: "monospace", color: "#3A8FE0" }}>{formatDuration(r.avg_time)}</div>
                  <div style={{ fontSize: 13, color: "#4A6480" }}>{r.count}</div>
                </div>
              ))}
              <Pager page={examTime.page ?? examPage} total={examTime.count} onChange={setExamPage} label={t("reports.assessments")} />
            </>
          )}
        </ReportSection>}

        {/* Idle report */}
        {show.idle && <ReportSection icon={TrendingDown} title={t("reports.studentIdleTime")} sub={t("reports.sortedByHighestIdleFlags")} iconColor="#F59E0B">
          {!idle?.results?.length ? emptyState("idle") : (
            <>
              <TableHeader cols={["Student Phone", "Total Idle", "Sessions", "Risk"]} />
              {idle.results.map((r) => {
                const risk = r.total_idle > 600 ? "high" : r.total_idle > 300 ? "medium" : "low";
                return (
                  <div key={r.user} className="ce-row" style={{ display: "grid", gridTemplateColumns: "1fr auto auto auto", gap: 20, alignItems: "center" }}>
                    <div style={{ fontSize: 13, fontFamily: "monospace", color: "#EDF2FA" }}>{r.phone}</div>
                    <div style={{ fontSize: 13, fontFamily: "monospace", color: risk === "high" ? "#FCA5A5" : risk === "medium" ? "#FCD34D" : "#34D399" }}>
                      {formatDuration(r.total_idle)}
                    </div>
                    <div style={{ fontSize: 13, color: "#4A6480" }}>{r.sessions}</div>
                    <span className={`badge ${risk === "high" ? "badge-red" : risk === "medium" ? "badge-amber" : "badge-green"}`}>
                      {risk}
                    </span>
                  </div>
                );
              })}
              <Pager page={idle.page ?? idlePage} total={idle.count} onChange={setIdlePage} label={t("reports.students")} />
            </>
          )}
        </ReportSection>}

        {/* Watch time */}
        {show.watch && <ReportSection icon={Eye} title={t("reports.videoWatchTime")} sub={t("reports.totalContentConsumedPerStudent")} iconColor="#10B981">
          {!watchTime?.results?.length ? emptyState("watch") : (
            <>
              <TableHeader cols={["Student Phone", "Total Watch Time"]} />
              {watchTime.results.map((r) => (
                <div key={r.user} className="ce-row" style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 20 }}>
                  <div style={{ fontSize: 13, fontFamily: "monospace", color: "#EDF2FA" }}>{r.phone}</div>
                  <div style={{ fontSize: 13, fontFamily: "monospace", color: "#34D399" }}>{formatDuration(r.total_watch)}</div>
                </div>
              ))}
              <Pager page={watchTime.page ?? watchPage} total={watchTime.count} onChange={setWatchPage} label={t("reports.students")} />
            </>
          )}
        </ReportSection>}
      </div>
    </div>
  );
}
