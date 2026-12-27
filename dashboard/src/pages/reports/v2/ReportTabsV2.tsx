/**
 * The redesigned report tabs. Each one shows the same parts as the current tab (OverviewTab, AtRiskTab, CoursesTab,
 * ExamsTab, IntegrityTab) from the same request, under the same area checks for its links; only the look changes
 * (kit tables, token-coloured charts).
 */
import { useState } from "react";
import { PAGE_SIZE } from "@/lib/pagination";
import { Link } from "react-router-dom";
import { Alert, Btn, Card, Chip, SearchInput, Table, TablePager, type ChipTone, type Column } from "@/components/kit/ui";
import { FOCUS } from "@/components/kit/styles";
import {
  BarListV2, BarsV2, ChartCardV2, EmptyChartV2, HeatmapV2, KpiTileV2, PctChip, StackedDailyV2, Swatch, TrendChartV2,
} from "@/components/charts/ChartsV2";
import { fmtV2, ltrRange } from "@/components/charts/chartTheme";
import { t } from "@/i18n";
import { formatDate } from "@/lib/academic";
import { useFeatureState, useModuleState } from "@/lib/features";
import { usePermissions } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import {
  useGetOverviewReportQuery,
  type AtRiskRow, type CourseRow, type ExamRow, type KpiKey, type LectureFunnelRow, type OffenderRow, type RiskReason,
} from "@/services/analyticsApi";
import {
  biggestDrop, useAtRiskReport, useCoursesReport, useExamsReport, useIntegrityReport, useLectureFunnel, type Filters,
} from "../useReports";

const Loading = () => <EmptyChartV2>{t("analytics.loading")}</EmptyChartV2>;
const LoadError = () => <Alert message={t("analytics.loadError")} />;

/** A student's name: a link to the profile when the staff member may open it, as on the current tabs. */
function StudentCell({ id, name, phone, profileLinks }: { id: number; name: string | null; phone: string | null; profileLinks: boolean }) {
  return (
    <span className="flex min-w-0 flex-col">
      {profileLinks
        ? <Link to={`/students/${id}/profile`} className={cn("font-semibold text-ui-primary-ink hover:underline", FOCUS)}><bdi>{name}</bdi></Link>
        : <span className="font-semibold"><bdi>{name}</bdi></span>}
      {phone && <span className="font-mono text-xs text-ui-ink-muted" dir="ltr">{phone}</span>}
    </span>
  );
}

/** A row's own button for tables whose rows pick something (the kit table rows are not focusable). */
function PickButton({ label, picked, onPick, children }: { label: string; picked: boolean; onPick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} aria-pressed={picked} onClick={(e) => { e.stopPropagation(); onPick(); }}
      className={cn("rounded text-start font-semibold text-ui-ink hover:text-ui-primary-ink hover:underline", FOCUS)}>
      {children}
    </button>
  );
}

/* ── Overview ─────────────────────────────────────────────────────────── */
const KPIS: { key: KpiKey; suffix?: string; invert?: boolean }[] = [
  { key: "active_students" }, { key: "new_students" }, { key: "lectures_started" }, { key: "watch_hours" },
  { key: "exam_submissions" }, { key: "avg_grade", suffix: "%" }, { key: "pending_grading", invert: true },
  { key: "violations", invert: true },
];

export function OverviewV2({ filters }: { filters: Filters }) {
  const { data, isLoading, isError } = useGetOverviewReportQuery(filters);
  if (isLoading) return <Loading />;
  if (isError || !data) return <LoadError />;
  const s = data.series;
  const has = (k: keyof (typeof s)[number]) => s.some((d) => d[k] !== undefined);

  return (
    <div data-report="overview" className="grid gap-4">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
        {KPIS.filter(({ key }) => data.kpis[key]).map(({ key, suffix, invert }) => (
          <KpiTileV2 key={key} label={t(`analytics.kpi_${key}`)} hint={t(`analytics.kpiHint_${key}`)}
            value={data.kpis[key]!.value} suffix={suffix} invert={invert}
            change={key === "pending_grading" ? undefined : data.kpis[key]!.change_pct} />
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {has("active_students") && (
          <ChartCardV2 title={t("analytics.kpi_active_students")} hint={t("analytics.kpiHint_active_students")}>
            <TrendChartV2 data={s} dataKey="active_students" label={t("analytics.kpi_active_students")} />
          </ChartCardV2>
        )}
        {has("lectures_started") && (
          <ChartCardV2 title={t("analytics.kpi_lectures_started")} hint={t("analytics.kpiHint_lectures_started")}>
            <TrendChartV2 data={s} dataKey="lectures_started" label={t("analytics.kpi_lectures_started")} />
          </ChartCardV2>
        )}
        {has("watch_minutes") && (
          <ChartCardV2 title={t("analytics.watchMinutesPerDay")} hint={t("analytics.kpiHint_watch_hours")}>
            <TrendChartV2 data={s} dataKey="watch_minutes" label={t("analytics.watchMinutes")} unit={` ${t("analytics.min")}`} />
          </ChartCardV2>
        )}
        {has("exam_submissions") && (
          <ChartCardV2 title={t("analytics.kpi_exam_submissions")} hint={t("analytics.kpiHint_exam_submissions")}>
            <TrendChartV2 data={s} dataKey="exam_submissions" label={t("analytics.kpi_exam_submissions")} />
          </ChartCardV2>
        )}
      </div>

      {data.heatmap && (
        <ChartCardV2 title={t("analytics.whenStudentsStudy")} hint={t("analytics.whenStudentsStudyHint")}>
          <HeatmapV2 cells={data.heatmap} />
        </ChartCardV2>
      )}
    </div>
  );
}

/* ── At risk ──────────────────────────────────────────────────────────── */
const REASONS: { key: RiskReason; tone: ChipTone }[] = [
  { key: "inactive", tone: "warn" },
  { key: "low_grade", tone: "bad" },
  { key: "low_completion", tone: "accent" },
  { key: "violations", tone: "bad" },
];

export function AtRiskV2({ course }: { course?: number }) {
  const { reason, setReason, search, setSearch, page, setPage, data, isLoading, isError, isFetching } = useAtRiskReport(course);
  const { canArea } = usePermissions();
  const exams = useFeatureState("exams") !== "off";   // the grade column only while that module is on
  const tracking = useModuleState("student_tracking") !== "off";   // the violations column only while student_tracking is on
  if (isError) return <LoadError />;
  const th = data?.thresholds;
  const profileLinks = canArea("studentProfile");

  const columns: Column<AtRiskRow>[] = [
    { key: "student", header: t("analytics.student"), cell: (r) => <StudentCell id={r.user_id} name={r.name} phone={r.phone} profileLinks={profileLinks} /> },
    {
      key: "why", header: t("analytics.why"),
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          {r.reasons.map((k) => <Chip key={k} tone={REASONS.find((x) => x.key === k)?.tone ?? "neutral"}>{t(`analytics.reason_${k}`)}</Chip>)}
          {(r.download_attempts ?? 0) > 0 && <Chip tone="bad">IDM ×{r.download_attempts}</Chip>}
        </span>
      ),
    },
    {
      key: "last", header: t("analytics.lastActive"),
      cell: (r) => (
        <span className="flex flex-col text-[13px] text-ui-ink-soft">
          {!r.last_active ? t("analytics.never") : r.days_inactive ? t("analytics.daysAgo", { count: r.days_inactive }) : t("analytics.today")}
          {r.last_active && <span className="text-[11px] text-ui-ink-muted">{formatDate(r.last_active, false)}</span>}
        </span>
      ),
    },
    ...(exams ? [{
      key: "grade", header: t("analytics.avgGrade"),
      cell: (r: AtRiskRow) => <span className="flex flex-col items-start gap-0.5"><PctChip pct={r.avg_grade ?? null} /><span className="text-[11px] text-ui-ink-muted">{t("analytics.examsCount", { count: r.exams ?? 0 })}</span></span>,
    }] : []),
    { key: "completion", header: t("analytics.completion"), align: "end", cell: (r) => (r.completion_pct === null ? "—" : `${fmtV2(r.completion_pct, 1)}%`) },
    ...(tracking ? [{ key: "violations", header: t("analytics.violationsShort"), align: "end", cell: (r) => <span className={r.violations ? "font-semibold text-ui-bad" : "text-ui-ink-muted"}>{r.violations || "—"}</span> }] satisfies Column<AtRiskRow>[] : []),
  ];

  return (
    <div data-report="atRisk" className="grid gap-4">
      {/* reason summary = filters */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3">
        {REASONS.filter(({ key }) => !data || key in data.summary).map(({ key, tone }) => (
          <button key={key} type="button" aria-pressed={reason === key} onClick={() => setReason(reason === key ? "" : key)}
            className={cn("rounded-2xl border bg-ui-card p-4 text-start", FOCUS,
              reason === key ? "border-ui-primary ring-1 ring-ui-primary" : "border-ui-line hover:border-ui-line-strong")}>
            <Chip tone={tone}>{t(`analytics.reason_${key}`)}</Chip>
            <div className="mt-2 font-ui-display text-2xl font-bold tabular-nums text-ui-ink">{data ? fmtV2(data.summary[key]) : "—"}</div>
            <div className="mt-0.5 text-[11px] leading-relaxed text-ui-ink-muted">
              {th ? t(`analytics.reasonRule_${key}`, {
                days: th.inactive_days, grade: th.low_grade, completion: th.low_completion,
                grace: th.completion_grace_days, violations: th.violations,
              }) : ""}
            </div>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput label={t("analytics.searchStudent")} className="w-full sm:w-80" value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className="ms-auto text-[13px] text-ui-ink-muted">{data ? t("analytics.studentsNeedFollowUp", { count: data.count }) : ""}</span>
      </div>
      {isLoading ? <Card><Loading /></Card> : (
        <Table stickyHeader busy={isFetching} caption={t("analytics.tab_atRisk")} columns={columns} rows={data?.results ?? []}
          rowKey={(r) => r.user_id} empty={t("analytics.nobodyAtRisk")} />
      )}
      {data && <TablePager page={data.page ?? page} total={data.count} onChange={setPage} />}
    </div>
  );
}

/* ── Courses ──────────────────────────────────────────────────────────── */
export function CoursesV2({ days }: { days: number }) {
  // One request for every course: the charts and the drop-off default cover them all; only the table is paged.
  const { data, isLoading, isError, current, setSelected, page, setPage } = useCoursesReport(days);
  const exams = useFeatureState("exams") !== "off";   // the exam columns only while that module is on
  const tracking = useModuleState("student_tracking") !== "off";   // watch hours only while student_tracking is on
  if (isLoading) return <Loading />;
  if (isError || !data) return <LoadError />;
  const rows = data.results;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const tablePage = Math.min(page, pages);
  const tableRows = rows.slice((tablePage - 1) * PAGE_SIZE, tablePage * PAGE_SIZE);

  const columns: Column<CourseRow>[] = [
    {
      key: "course", header: t("analytics.course"),
      cell: (r) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <PickButton label={t("analytics.lectureDropOffFor", { title: r.title })} picked={current === r.course_id} onPick={() => setSelected(r.course_id)}>
            <bdi>{r.title}</bdi>
          </PickButton>
          {!r.is_active && <Chip>{t("analytics.inactive")}</Chip>}
        </span>
      ),
    },
    { key: "lectures", header: t("analytics.lecturesCol"), align: "end", cell: (r) => r.lectures },
    { key: "enrolled", header: t("analytics.enrolled"), align: "end", cell: (r) => fmtV2(r.enrolled) },
    { key: "active", header: t("analytics.activeLearners"), align: "end", cell: (r) => fmtV2(r.active_learners) },
    { key: "completion", header: t("analytics.avgCompletion"), align: "end", cell: (r) => (r.avg_completion === null ? "—" : `${fmtV2(r.avg_completion, 1)}%`) },
    { key: "started", header: t("analytics.lecturesStarted"), align: "end", cell: (r) => fmtV2(r.lectures_started) },
    ...(tracking ? [{ key: "watch", header: t("analytics.watchHours"), align: "end", cell: (r) => fmtV2(r.watch_hours ?? 0, 1) }] satisfies Column<CourseRow>[] : []),
    ...(exams ? [
      { key: "exams", header: t("analytics.examSubmissions"), align: "end", cell: (r) => fmtV2(r.exam_submissions ?? 0) },
      { key: "grade", header: t("analytics.avgGrade"), align: "end", cell: (r) => <PctChip pct={r.avg_grade ?? null} /> },
    ] satisfies Column<CourseRow>[] : []),
  ];

  return (
    <div data-report="courses" className="grid gap-4">
      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCardV2 title={t("analytics.avgCompletionByCourse")} hint={t("analytics.avgCompletionHint")}>
          <BarListV2 empty={t("analytics.noCourses")} rows={rows.map((r) => ({
            key: r.course_id, label: r.title, value: r.avg_completion,
            sub: t("analytics.enrolledFinished", { enrolled: r.enrolled, finished: r.finished }),
          }))} />
        </ChartCardV2>
        <ChartCardV2 title={t("analytics.activeLearnersByCourse")} hint={t("analytics.activeLearnersHint", { days })}>
          <BarListV2 empty={t("analytics.noCourses")} unit="" max={Math.max(1, ...rows.map((r) => r.enrolled || r.active_learners))}
            rows={rows.map((r) => ({
              key: r.course_id, label: r.title, value: r.active_learners,
              sub: t("analytics.ofEnrolled", { count: r.enrolled }),
            }))} />
        </ChartCardV2>
      </div>

      <ChartCardV2 title={t("analytics.courseTable")} hint={t("analytics.courseTableHint", { days })}>
        <Table stickyHeader caption={t("analytics.courseTable")} columns={columns} rows={tableRows} rowKey={(r) => r.course_id}
          empty={t("analytics.noCourses")} onRowClick={(r) => setSelected(r.course_id)} selectedKey={current} />
        <TablePager page={tablePage} total={rows.length} onChange={setPage} />
      </ChartCardV2>

      {current !== null && <LectureFunnelV2 course={current} days={days} />}
    </div>
  );
}

function LectureFunnelV2({ course, days }: { course: number; days: number }) {
  const { data, isLoading } = useLectureFunnel(course, days);
  const tracking = useModuleState("student_tracking") !== "off";   // video completions and watch time only while student_tracking is on
  if (isLoading || !data) return <ChartCardV2 title={t("analytics.lectureDropOff")}><Loading /></ChartCardV2>;
  const rows = data.results.map((r) => ({ ...r, label: `#${r.position}`, reach: r.reach_pct ?? 0 }));
  const drop = biggestDrop(rows);
  const columns: Column<LectureFunnelRow>[] = [
    { key: "pos", header: "#", cell: (r) => r.position },
    {
      key: "lecture", header: t("analytics.lecture"),
      cell: (r) => <span className="flex flex-col"><bdi className="text-ui-ink">{r.title}</bdi>{r.module && <bdi className="text-[11px] text-ui-ink-muted">{r.module}</bdi>}</span>,
    },
    { key: "students", header: t("analytics.studentsOpened"), align: "end", cell: (r) => fmtV2(r.students) },
    { key: "reach", header: t("analytics.reachPct"), align: "end", cell: (r) => (r.reach_pct === null ? "—" : `${fmtV2(r.reach_pct, 1)}%`) },
    ...(tracking ? [
      { key: "completed", header: t("analytics.videoCompleted"), align: "end", cell: (r) => fmtV2(r.completed_video ?? 0) },
      { key: "watch", header: t("analytics.avgWatch"), align: "end", cell: (r) => (r.avg_watch_minutes == null ? "—" : `${fmtV2(r.avg_watch_minutes, 1)} ${t("analytics.min")}`) },
    ] satisfies Column<LectureFunnelRow>[] : []),
  ];
  return (
    <ChartCardV2 title={t("analytics.lectureDropOffFor", { title: data.title })} hint={t("analytics.lectureDropOffHint", { enrolled: data.enrolled })}>
      <div data-funnel={course}>
        {drop && <p className="m-0 mb-2.5 text-[13px] font-semibold text-ui-warn">{t("analytics.biggestDrop", { from: drop.from, to: drop.to, count: drop.diff })}</p>}
        <BarsV2 data={rows} x="label" y="reach" label={t("analytics.reachPct")} unit="%" height={220}
          tooltipTitle={(r) => `#${r.position} · ${r.title}`} />
        <div className="mt-3.5">
          <Table caption={t("analytics.lectureDropOff")} columns={columns} rows={data.results} rowKey={(r) => r.lecture_id} />
        </div>
      </div>
    </ChartCardV2>
  );
}

/* ── Exams ────────────────────────────────────────────────────────────── */

export function ExamsV2({ filters }: { filters: Filters }) {
  const { assessment, setAssessment: pickAssessment, data, isLoading, isError, isFetching, page, setPage } = useExamsReport(filters, true);
  const { canArea } = usePermissions();
  // the picked exam's title stays known when the table turns to a page without its row
  const [pickedTitle, setPickedTitle] = useState("");
  const setAssessment = (row?: ExamRow) => { pickAssessment(row?.assessment_id); setPickedTitle(row?.title ?? ""); };
  if (isLoading) return <Loading />;
  if (isError || !data) return <LoadError />;
  const scope = assessment ? pickedTitle : t("analytics.allExams");
  const reviewLinks = canArea("examReview");

  const columns: Column<ExamRow>[] = [
    {
      key: "exam", header: t("analytics.exam"),
      cell: (r) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <PickButton label={r.title} picked={assessment === r.assessment_id} onPick={() => setAssessment(r)}><bdi>{r.title}</bdi></PickButton>
          <Chip>{r.type.toUpperCase() === "QUIZ" ? t("common.typeQuiz") : r.type.toUpperCase() === "EXAM" ? t("common.typeExam") : r.type}</Chip>
        </span>
      ),
    },
    { key: "attempts", header: t("analytics.attemptsLabel"), align: "end", cell: (r) => fmtV2(r.attempts) },
    { key: "students", header: t("analytics.studentsTested"), align: "end", cell: (r) => fmtV2(r.students) },
    { key: "grade", header: t("analytics.avgGrade"), align: "end", cell: (r) => <PctChip pct={r.avg_grade} /> },
    { key: "pass", header: t("analytics.passRate"), align: "end", cell: (r) => (r.pass_rate === null ? "—" : `${fmtV2(r.pass_rate, 1)}%`) },
    { key: "time", header: t("analytics.avgTime"), align: "end", cell: (r) => `${fmtV2(r.avg_minutes, 1)} ${t("analytics.min")}` },
    {
      key: "pending", header: t("analytics.pendingCol"), align: "end",
      cell: (r) => (r.pending > 0 && reviewLinks
        ? <Link to="/exams/review" onClick={(e) => e.stopPropagation()} className={cn("inline-flex rounded-md bg-ui-warn-bg px-2 py-0.5 text-xs font-semibold text-ui-warn hover:underline", FOCUS)}>{r.pending}</Link>
        : r.pending || "—"),
    },
  ];

  return (
    <div data-report="exams" className="grid gap-4">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
        <KpiTileV2 label={t("analytics.kpi_exam_submissions")} value={data.totals.attempts} />
        <KpiTileV2 label={t("analytics.studentsTested")} value={data.totals.students} />
        <KpiTileV2 label={t("analytics.kpi_avg_grade")} value={data.totals.avg_grade} suffix="%" />
        <KpiTileV2 label={t("analytics.kpi_pending_grading")} value={data.totals.pending} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
        <ChartCardV2 title={t("analytics.gradeDistribution")} hint={t("analytics.gradeDistributionHint", { scope, pass: data.pass_mark })}
          actions={assessment ? <Btn size="sm" onClick={() => setAssessment()}>{t("analytics.showAll")}</Btn> : undefined}>
          <BarsV2 data={data.distribution} x="range" y="count" label={t("analytics.attemptsLabel")} height={220}
            xFormatter={ltrRange} tooltipTitle={(d) => ltrRange(d.range)}
            refLine={{ x: `${data.pass_mark}–${data.pass_mark + 9}`, label: t("analytics.passMark") }} />
        </ChartCardV2>
        <ChartCardV2 title={t("analytics.hardestQuestions")} hint={t("analytics.hardestQuestionsHint")}>
          <BarListV2 empty={t("analytics.notEnoughAnswers")} rows={data.hardest_questions.map((q) => ({
            key: q.question_id, label: q.text, value: q.score_pct,
            sub: [t(`analytics.qTypeShort.${q.type}`, { defaultValue: q.type }), q.topic, t("analytics.answersCount", { count: q.answered })].filter(Boolean).join(" · "),
          }))} />
        </ChartCardV2>
      </div>

      <ChartCardV2 title={t("analytics.examResults")} hint={t("analytics.examResultsHint")}>
        <Table stickyHeader caption={t("analytics.examResults")} columns={columns} rows={data.results} rowKey={(r) => r.assessment_id}
          empty={t("analytics.noExams")} onRowClick={(r) => setAssessment(r)} selectedKey={assessment ?? null} />
        {data.count !== undefined && <TablePager page={data.page ?? page} total={data.count} onChange={setPage} busy={isFetching} />}
      </ChartCardV2>
    </div>
  );
}

/* ── Integrity ────────────────────────────────────────────────────────── */
export function IntegrityV2({ days }: { days: number }) {
  const { search, setSearch, page, setPage, data, isLoading, isError } = useIntegrityReport(days);
  const { canArea } = usePermissions();
  if (isLoading) return <Loading />;
  if (isError || !data) return <LoadError />;
  const labels = Object.fromEntries(data.types.map((k) => [k, t(`analytics.v_${k}`)]));
  const profileLinks = canArea("studentProfile");

  const columns: Column<OffenderRow>[] = [
    { key: "student", header: t("analytics.student"), cell: (r) => <StudentCell id={r.user_id} name={r.name} phone={r.phone} profileLinks={profileLinks} /> },
    {
      key: "types", header: t("analytics.tab_integrity"),
      cell: (r) => (
        <span className="flex flex-wrap gap-1.5">
          {data.types.filter((k) => r.by_type[k]).map((k) => (
            <span key={k} className="inline-flex items-center gap-1.5 rounded-md bg-ui-sunken px-2 py-0.5 text-xs text-ui-ink-soft">
              <Swatch index={data.types.indexOf(k)} />{labels[k]} ×{r.by_type[k]}
            </span>
          ))}
        </span>
      ),
    },
    { key: "total", header: <span className="sr-only">{t("analytics.violationsShort")}</span>, align: "end", cell: (r) => <span className="font-bold text-ui-bad">{fmtV2(r.total)}</span> },
    { key: "last", header: t("analytics.lastAt"), align: "end", cell: (r) => <span className="whitespace-nowrap text-xs text-ui-ink-muted">{formatDate(r.last_at)}</span> },
  ];

  return (
    <div data-report="integrity" className="grid gap-4">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
        {data.types.map((k) => <KpiTileV2 key={k} label={labels[k]} value={data.by_type[k] ?? 0} />)}
      </div>

      <ChartCardV2 title={t("analytics.violationsPerDay")} hint={t("analytics.violationsHint")}>
        <StackedDailyV2 data={data.daily} keys={data.types} labels={labels} />
      </ChartCardV2>

      <div className="flex flex-wrap items-center gap-3">
        <h3 className="m-0 flex-1 text-[14px] font-semibold text-ui-ink">{t("analytics.topOffenders")}</h3>
        <SearchInput label={t("analytics.searchStudent")} className="w-full sm:w-72" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <Table stickyHeader caption={t("analytics.topOffenders")} columns={columns} rows={data.results} rowKey={(r) => r.user_id}
        empty={t("analytics.noViolations")} />
      <TablePager page={data.page ?? page} total={data.count} onChange={setPage} />
    </div>
  );
}
