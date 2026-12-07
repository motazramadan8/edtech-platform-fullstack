import { TopBar } from "@/components/layout/TopBar";
import { EmptyChart } from "@/components/charts/charts";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { t } from "@/i18n";
import { OverviewTab } from "./OverviewTab";
import { AtRiskTab } from "./AtRiskTab";
import { CoursesTab } from "./CoursesTab";
import { ExamsTab } from "./ExamsTab";
import { IntegrityTab } from "./IntegrityTab";
import { PERIODS, useReportsFilters } from "./useReports";
import { ReportsV2 } from "./v2/ReportsV2";

export type { Filters } from "./useReports";

/**
 * The staff_ui_v2 switch (docs/design/redesign.md §3.2, §6.2): the redesigned reports for 'v2', the current ones
 * otherwise. Until the server config answers, a loading line (AppLayout already waits for it, so this is a guard).
 */
export function ReportsPage() {
  const version = useStaffUiVersion();
  if (version === "loading") return <div aria-busy="true"><EmptyChart>{t("analytics.loading")}</EmptyChart></div>;
  if (version === "v2") return <ReportsV2 />;
  return <ReportsV1 />;
}

function ReportsV1() {
  const { tabs, tab, setTab, days, setDays, course, setCourse, courses, filters, usesCourse, usesDays } = useReportsFilters();

  return (
    <div>
      <TopBar title={t("reports.reports")} subtitle={t("analytics.subtitle")} />
      <div style={{ padding: 28 }}>
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 20 }}>
          <div role="tablist" style={{ display: "flex", gap: 4, borderBottom: "1px solid var(--border-dim)", flex: "1 1 auto", overflowX: "auto" }}>
            {tabs.map(({ key, icon: Icon }) => (
              <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
                style={{
                  display: "inline-flex", alignItems: "center", gap: 6, padding: "10px 14px", fontSize: 13, fontWeight: 600,
                  border: "none", background: "transparent", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap",
                  color: tab === key ? "var(--text-100)" : "var(--text-500)",
                  borderBottom: `2px solid ${tab === key ? "var(--gold-600)" : "transparent"}`, marginBottom: -1,
                }}>
                <Icon size={14} /> {t(`analytics.tab_${key}`)}
              </button>
            ))}
          </div>
          {usesDays && (
            <div role="group" aria-label={t("analytics.period")} style={{ display: "flex", borderRadius: 10, border: "1px solid var(--border-dim)", overflow: "hidden" }}>
              {PERIODS.map((d) => (
                <button key={d} aria-pressed={days === d} onClick={() => setDays(d)} style={{
                  padding: "7px 12px", fontSize: 12, fontWeight: 600, border: "none", cursor: "pointer", fontFamily: "inherit",
                  background: days === d ? "linear-gradient(135deg, #1A5FA0, #0E3D75)" : "transparent",
                  color: days === d ? "white" : "var(--text-500)",
                }}>{t("analytics.days", { count: d })}</button>
              ))}
            </div>
          )}
          {usesCourse && courses.length > 0 && (
            <select className="ce-input" style={{ width: "auto", maxWidth: 240 }} value={course ?? ""} aria-label={t("analytics.course")}
              onChange={(e) => setCourse(e.target.value ? Number(e.target.value) : undefined)}>
              <option value="">{t("analytics.allCourses")}</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          )}
        </div>

        {tab === "overview" && <OverviewTab filters={filters} />}
        {tab === "atRisk" && <AtRiskTab course={course} />}
        {tab === "courses" && <CoursesTab days={days} />}
        {tab === "exams" && <ExamsTab filters={filters} />}
        {tab === "integrity" && <IntegrityTab days={days} />}
      </div>
    </div>
  );
}
