import { useState } from "react";
import { Link } from "react-router-dom";
import { BarList, Bars, ChartCard, EmptyChart, KpiTile } from "@/components/charts/charts";
import { fmt } from "@/components/charts/chartTheme";
import { ErrorBox } from "@/components/lib/ui";
import { pctBadge } from "@/lib/academic";
import { usePermissions } from "@/lib/permissions";
import { useGetExamsReportQuery } from "@/services/analyticsApi";
import { t } from "@/i18n";
import type { Filters } from "./ReportsPage";

const Q_TYPE: Record<string, string> = { MCQ: "MCQ", MULTI_SELECT: "Multi", TRUE_FALSE: "T/F", SHORT_ANSWER: "Short" };

export function ExamsTab({ filters }: { filters: Filters }) {
  const [assessment, setAssessment] = useState<number | undefined>(undefined);
  const { data, isLoading, isError } = useGetExamsReportQuery({ ...filters, assessment });
  const { canArea } = usePermissions();
  if (isLoading) return <EmptyChart>{t("analytics.loading")}</EmptyChart>;
  if (isError || !data) return <ErrorBox message={t("analytics.loadError")} />;
  const scope = assessment ? data.results.find((r) => r.assessment_id === assessment)?.title : t("analytics.allExams");

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 12 }}>
        <KpiTile label={t("analytics.kpi_exam_submissions")} value={data.totals.attempts} />
        <KpiTile label={t("analytics.studentsTested")} value={data.totals.students} />
        <KpiTile label={t("analytics.kpi_avg_grade")} value={data.totals.avg_grade} suffix="%" />
        <KpiTile label={t("analytics.kpi_pending_grading")} value={data.totals.pending} />
      </div>

      <div className="profile-grid" style={{ display: "grid", gridTemplateColumns: "1.2fr 1fr", gap: 16 }}>
        <ChartCard title={t("analytics.gradeDistribution")} hint={t("analytics.gradeDistributionHint", { scope, pass: data.pass_mark })}
          actions={assessment ? <button className="btn-secondary" style={{ padding: "4px 10px", fontSize: 11 }} onClick={() => setAssessment(undefined)}>{t("analytics.showAll")}</button> : undefined}>
          <Bars data={data.distribution} x="range" y="count" label={t("analytics.attemptsLabel")} height={220}
            refLine={{ x: `${data.pass_mark}–${data.pass_mark + 9}`, label: t("analytics.passMark") }} />
        </ChartCard>
        <ChartCard title={t("analytics.hardestQuestions")} hint={t("analytics.hardestQuestionsHint")}>
          <BarList empty={t("analytics.notEnoughAnswers")} rows={data.hardest_questions.map((q) => ({
            key: q.question_id, label: q.text, value: q.score_pct,
            sub: [Q_TYPE[q.type] ?? q.type, q.topic, t("analytics.answersCount", { count: q.answered })].filter(Boolean).join(" · "),
          }))} />
        </ChartCard>
      </div>

      <ChartCard title={t("analytics.examResults")} hint={t("analytics.examResultsHint")}>
        {!data.results.length ? <EmptyChart>{t("analytics.noExams")}</EmptyChart> : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, minWidth: 720 }}>
              <thead>
                <tr>
                  {["exam", "attemptsLabel", "studentsTested", "avgGrade", "passRate", "avgTime", "pendingCol"].map((h) => (
                    <th key={h} style={{ textAlign: "start", padding: "8px 10px", fontSize: 10, color: "var(--text-500)", textTransform: "uppercase", borderBottom: "1px solid var(--border-dim)", whiteSpace: "nowrap" }}>{t(`analytics.${h}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.results.map((r) => (
                  <tr key={r.assessment_id} onClick={() => setAssessment(r.assessment_id)} style={{
                    borderBottom: "1px solid var(--border-dim)", cursor: "pointer", color: "var(--text-300)",
                    background: assessment === r.assessment_id ? "var(--navy-700)" : undefined,
                  }}>
                    <td style={{ padding: 10, color: "var(--text-100)", fontWeight: 600 }}><bdi>{r.title}</bdi> <span className="badge badge-dim" style={{ fontSize: 9 }}>{r.type}</span></td>
                    <td style={{ padding: 10 }}>{fmt(r.attempts)}</td>
                    <td style={{ padding: 10 }}>{fmt(r.students)}</td>
                    <td style={{ padding: 10 }}>{pctBadge(r.avg_grade)}</td>
                    <td style={{ padding: 10 }}>{r.pass_rate === null ? "—" : `${fmt(r.pass_rate, 1)}%`}</td>
                    <td style={{ padding: 10 }}>{fmt(r.avg_minutes, 1)} {t("analytics.min")}</td>
                    <td style={{ padding: 10 }}>
                      {r.pending > 0 && canArea("examReview")
                        ? <Link to="/exams/review" onClick={(e) => e.stopPropagation()} className="badge badge-amber" style={{ textDecoration: "none" }}>{r.pending}</Link>
                        : r.pending || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ChartCard>
    </div>
  );
}
