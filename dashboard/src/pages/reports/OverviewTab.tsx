import { ChartCard, EmptyChart, Heatmap, KpiTile, TrendChart } from "@/components/charts/charts";
import { SERIES } from "@/components/charts/chartTheme";
import { ErrorBox } from "@/components/lib/ui";
import { useGetOverviewReportQuery, type KpiKey } from "@/services/analyticsApi";
import { t } from "@/i18n";
import type { Filters } from "./ReportsPage";

const KPIS: { key: KpiKey; suffix?: string; invert?: boolean }[] = [
  { key: "active_students" }, { key: "new_students" }, { key: "lectures_started" }, { key: "watch_hours" },
  { key: "exam_submissions" }, { key: "avg_grade", suffix: "%" }, { key: "pending_grading", invert: true },
  { key: "violations", invert: true },
];

export function OverviewTab({ filters }: { filters: Filters }) {
  const { data, isLoading, isError } = useGetOverviewReportQuery(filters);
  if (isLoading) return <EmptyChart>{t("analytics.loading")}</EmptyChart>;
  if (isError || !data) return <ErrorBox message={t("analytics.loadError")} />;
  const s = data.series;
  const has = (k: keyof (typeof s)[number]) => s.some((d) => d[k] !== undefined);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 12 }}>
        {KPIS.filter(({ key }) => data.kpis[key]).map(({ key, suffix, invert }) => (
          <KpiTile key={key} label={t(`analytics.kpi_${key}`)} hint={t(`analytics.kpiHint_${key}`)}
            value={data.kpis[key]!.value} suffix={suffix} invert={invert}
            change={key === "pending_grading" ? undefined : data.kpis[key]!.change_pct} />
        ))}
      </div>

      <div className="profile-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        {has("active_students") && (
          <ChartCard title={t("analytics.kpi_active_students")} hint={t("analytics.kpiHint_active_students")}>
            <TrendChart data={s} dataKey="active_students" label={t("analytics.kpi_active_students")} color={SERIES[0]} />
          </ChartCard>
        )}
        {has("lectures_started") && (
          <ChartCard title={t("analytics.kpi_lectures_started")} hint={t("analytics.kpiHint_lectures_started")}>
            <TrendChart data={s} dataKey="lectures_started" label={t("analytics.kpi_lectures_started")} color={SERIES[0]} />
          </ChartCard>
        )}
        {has("watch_minutes") && (
          <ChartCard title={t("analytics.watchMinutesPerDay")} hint={t("analytics.kpiHint_watch_hours")}>
            <TrendChart data={s} dataKey="watch_minutes" label={t("analytics.watchMinutes")} unit={` ${t("analytics.min")}`} color={SERIES[0]} />
          </ChartCard>
        )}
        {has("exam_submissions") && (
          <ChartCard title={t("analytics.kpi_exam_submissions")} hint={t("analytics.kpiHint_exam_submissions")}>
            <TrendChart data={s} dataKey="exam_submissions" label={t("analytics.kpi_exam_submissions")} color={SERIES[0]} />
          </ChartCard>
        )}
      </div>

      {data.heatmap && (
        <ChartCard title={t("analytics.whenStudentsStudy")} hint={t("analytics.whenStudentsStudyHint")}>
          <Heatmap cells={data.heatmap} />
        </ChartCard>
      )}
    </div>
  );
}
