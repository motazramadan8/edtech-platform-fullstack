/**
 * The redesigned reports (docs/design/redesign.md §3.2), shown for staff_ui_v2 = 'v2' only (ReportsPage picks it).
 * Presentation only, with the current page's rules: the same tabs for the same permissions, the same period and
 * course filters on the same tabs, and each tab's same request (useReports, shared). What a report shows is what
 * its endpoint returns, as today.
 */
import { StaffSurface } from "@/components/StaffSurface";
import { FOCUS } from "@/components/kit/styles";
import { Select, StaffTopBar, Tabs } from "@/components/kit/ui";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { PERIODS, useReportsFilters } from "../useReports";
import { AtRiskV2, CoursesV2, ExamsV2, IntegrityV2, OverviewV2 } from "./ReportTabsV2";

export function ReportsV2() {
  const { tabs, tab, setTab, days, setDays, course, setCourse, courses, filters, usesCourse, usesDays } = useReportsFilters();

  return (
    <StaffSurface className="flex flex-col">
      <div data-screen="reports-v2" data-tab={tab} className="contents">
        <StaffTopBar title={t("reports.reports")} eyebrow={t("analytics.subtitle")} />

        <div className="flex flex-col gap-5 p-6">
          <div className="flex flex-wrap items-center gap-3">
            <Tabs label={t("reports.reports")} value={tab} onChange={setTab}
              tabs={tabs.map(({ key, icon: Icon }) => ({
                id: key, label: <><Icon size={15} aria-hidden="true" />{t(`analytics.tab_${key}`)}</>,
              }))} />
            <div className="ms-auto flex flex-wrap items-center gap-2">
              {usesDays && (
                <div role="group" aria-label={t("analytics.period")} className="inline-flex rounded-xl bg-ui-sunken p-1">
                  {PERIODS.map((d) => (
                    <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}
                      className={cn("rounded-[9px] px-3 py-1.5 text-[13px] tabular-nums", FOCUS,
                        days === d ? "bg-ui-card font-semibold text-ui-ink shadow-sm" : "text-ui-ink-muted hover:text-ui-ink")}>
                      {t("analytics.days", { count: d })}
                    </button>
                  ))}
                </div>
              )}
              {usesCourse && courses.length > 0 && (
                <Select className="w-auto max-w-60" value={course ?? ""} aria-label={t("analytics.course")}
                  onChange={(e) => setCourse(e.target.value ? Number(e.target.value) : undefined)}>
                  <option value="">{t("analytics.allCourses")}</option>
                  {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </Select>
              )}
            </div>
          </div>

          {tab === "overview" && <OverviewV2 filters={filters} />}
          {tab === "atRisk" && <AtRiskV2 course={course} />}
          {tab === "courses" && <CoursesV2 days={days} />}
          {tab === "exams" && <ExamsV2 filters={filters} />}
          {tab === "integrity" && <IntegrityV2 days={days} />}
        </div>
      </div>
    </StaffSurface>
  );
}
