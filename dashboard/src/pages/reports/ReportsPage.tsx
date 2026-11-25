import { useState } from "react";
import { AlertTriangle, BarChart3, BookOpen, ClipboardCheck, ShieldAlert } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { usePermissions } from "@/lib/permissions";
import { useGetCoursesQuery } from "@/services/coursesApi";
import { t } from "@/i18n";
import { OverviewTab } from "./OverviewTab";
import { AtRiskTab } from "./AtRiskTab";
import { CoursesTab } from "./CoursesTab";
import { ExamsTab } from "./ExamsTab";
import { IntegrityTab } from "./IntegrityTab";

const STUDENT_VIEW = ["students.view_generalsecondarystudent", "students.view_igstudent", "students.view_adultlearner"];
type Tab = "overview" | "atRisk" | "courses" | "exams" | "integrity";
export interface Filters { days: number; course?: number }

export function ReportsPage() {
  const { canAny } = usePermissions();
  const tabs = ([
    { key: "overview", icon: BarChart3, show: true },
    { key: "atRisk", icon: AlertTriangle, show: canAny(...STUDENT_VIEW, "courses.view_assessmentattempt") },
    { key: "courses", icon: BookOpen, show: canAny("courses.view_course") },
    { key: "exams", icon: ClipboardCheck, show: canAny("courses.view_assessmentattempt") },
    { key: "integrity", icon: ShieldAlert, show: canAny("tracking.view_behaviorevent") },
  ] as const).filter((x) => x.show);
  const [tab, setTab] = useState<Tab>("overview");
  const [days, setDays] = useState(30);
  const [course, setCourse] = useState<number | undefined>(undefined);
  const { data: courses = [] } = useGetCoursesQuery(undefined, { skip: !canAny("courses.view_course") });
  const filters: Filters = { days, course };
  const usesCourse = tab === "overview" || tab === "exams" || tab === "atRisk";
  const usesDays = tab !== "atRisk";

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
              {[7, 30, 90, 365].map((d) => (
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
