import { BarList, Bars, ChartCard, EmptyChart } from "@/components/charts/charts";
import { fmt } from "@/components/charts/chartTheme";
import { ErrorBox } from "@/components/lib/ui";
import { pctBadge } from "@/lib/academic";
import { useFeatureState, useModuleState } from "@/lib/features";
import { biggestDrop, useCoursesReport, useLectureFunnel } from "./useReports";
import { t } from "@/i18n";

export function CoursesTab({ days }: { days: number }) {
  const { data, isLoading, isError, current, setSelected } = useCoursesReport(days);
  const exams = useFeatureState("exams") !== "off";   // the exam columns only while that module is on
  const tracking = useModuleState("student_tracking") !== "off";   // watch hours only while student_tracking is on
  if (isLoading) return <EmptyChart>{t("analytics.loading")}</EmptyChart>;
  if (isError || !data) return <ErrorBox message={t("analytics.loadError")} />;
  const rows = data.results;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="profile-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <ChartCard title={t("analytics.avgCompletionByCourse")} hint={t("analytics.avgCompletionHint")}>
          <BarList empty={t("analytics.noCourses")} rows={rows.map((r) => ({
            key: r.course_id, label: r.title, value: r.avg_completion,
            sub: t("analytics.enrolledFinished", { enrolled: r.enrolled, finished: r.finished }),
          }))} />
        </ChartCard>
        <ChartCard title={t("analytics.activeLearnersByCourse")} hint={t("analytics.activeLearnersHint", { days })}>
          <BarList empty={t("analytics.noCourses")} unit="" max={Math.max(1, ...rows.map((r) => r.enrolled || r.active_learners))}
            rows={rows.map((r) => ({
              key: r.course_id, label: r.title, value: r.active_learners,
              sub: t("analytics.ofEnrolled", { count: r.enrolled }),
            }))} />
        </ChartCard>
      </div>

      <ChartCard title={t("analytics.courseTable")} hint={t("analytics.courseTableHint", { days })}>
        {!rows.length ? <EmptyChart>{t("analytics.noCourses")}</EmptyChart> : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, minWidth: 760 }}>
              <thead>
                <tr>
                  {["course", "lecturesCol", "enrolled", "activeLearners", "avgCompletion", "lecturesStarted", ...(tracking ? ["watchHours"] : []), ...(exams ? ["examSubmissions", "avgGrade"] : [])].map((h) => (
                    <th key={h} style={{ textAlign: "start", padding: "8px 10px", fontSize: 10, color: "var(--text-500)", textTransform: "uppercase", borderBottom: "1px solid var(--border-dim)", whiteSpace: "nowrap" }}>{t(`analytics.${h}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.course_id} onClick={() => setSelected(r.course_id)} style={{
                    borderBottom: "1px solid var(--border-dim)", cursor: "pointer", color: "var(--text-300)",
                    background: current === r.course_id ? "var(--navy-700)" : undefined,
                  }}>
                    <td style={{ padding: 10, color: "var(--text-100)", fontWeight: 600 }}><bdi>{r.title}</bdi>{!r.is_active && <span className="badge badge-dim" style={{ marginInlineStart: 6, fontSize: 9 }}>{t("analytics.inactive")}</span>}</td>
                    <td style={{ padding: 10 }}>{r.lectures}</td>
                    <td style={{ padding: 10 }}>{fmt(r.enrolled)}</td>
                    <td style={{ padding: 10 }}>{fmt(r.active_learners)}</td>
                    <td style={{ padding: 10 }}>{r.avg_completion === null ? "—" : `${fmt(r.avg_completion, 1)}%`}</td>
                    <td style={{ padding: 10 }}>{fmt(r.lectures_started)}</td>
                    {tracking && <td style={{ padding: 10 }}>{fmt(r.watch_hours ?? 0, 1)}</td>}
                    {exams && <td style={{ padding: 10 }}>{fmt(r.exam_submissions ?? 0)}</td>}
                    {exams && <td style={{ padding: 10 }}>{pctBadge(r.avg_grade ?? null)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ChartCard>

      {current !== null && <LectureFunnel course={current} days={days} />}
    </div>
  );
}

function LectureFunnel({ course, days }: { course: number; days: number }) {
  const { data, isLoading } = useLectureFunnel(course, days);
  const tracking = useModuleState("student_tracking") !== "off";   // video completions and watch time only while student_tracking is on
  if (isLoading || !data) return <ChartCard title={t("analytics.lectureDropOff")}><EmptyChart>{t("analytics.loading")}</EmptyChart></ChartCard>;
  const rows = data.results.map((r) => ({ ...r, label: `#${r.position}`, reach: r.reach_pct ?? 0 }));
  const drop = biggestDrop(rows);
  return (
    <ChartCard title={t("analytics.lectureDropOffFor", { title: data.title })}
      hint={t("analytics.lectureDropOffHint", { enrolled: data.enrolled })}>
      {drop && (
        <p style={{ fontSize: 12, color: "#FCD34D", marginBottom: 10 }}>
          {t("analytics.biggestDrop", { from: drop.from, to: drop.to, count: drop.diff })}
        </p>
      )}
      <Bars data={rows} x="label" y="reach" label={t("analytics.reachPct")} unit="%" height={220}
        tooltipTitle={(r) => `#${r.position} · ${r.title}`} />
      <div style={{ overflowX: "auto", marginTop: 14 }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, minWidth: 640 }}>
          <thead>
            <tr>
              {["#", t("analytics.lecture"), t("analytics.studentsOpened"), t("analytics.reachPct"), ...(tracking ? [t("analytics.videoCompleted"), t("analytics.avgWatch")] : [])].map((h) => (
                <th key={h} style={{ textAlign: "start", padding: "6px 10px", fontSize: 10, color: "var(--text-500)", textTransform: "uppercase", borderBottom: "1px solid var(--border-dim)" }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.results.map((r) => (
              <tr key={r.lecture_id} style={{ borderBottom: "1px solid var(--border-dim)", color: "var(--text-300)" }}>
                <td style={{ padding: 8 }}>{r.position}</td>
                <td style={{ padding: 8, color: "var(--text-100)" }}><bdi>{r.title}</bdi>{r.module && <div style={{ fontSize: 10, color: "var(--text-500)" }}><bdi>{r.module}</bdi></div>}</td>
                <td style={{ padding: 8 }}>{fmt(r.students)}</td>
                <td style={{ padding: 8 }}>{r.reach_pct === null ? "—" : `${fmt(r.reach_pct, 1)}%`}</td>
                {tracking && <td style={{ padding: 8 }}>{fmt(r.completed_video ?? 0)}</td>}
                {tracking && <td style={{ padding: 8 }}>{r.avg_watch_minutes == null ? "—" : `${fmt(r.avg_watch_minutes, 1)} ${t("analytics.min")}`}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ChartCard>
  );
}
