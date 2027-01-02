/**
 * The redesigned student profile (wave 4 G1, docs/design/redesign.md §3.2), drawn for staff_ui_v2 = 'v2' by
 * StudentProfilePage. The same requests, tabs and rules as the current profile (StudentProfilePage.tsx): the profile
 * itself, the notes (only with `permissions.notes`), the interactive tab only with the interactive_questions feature
 * and `courses.view_assessmentattempt`, exam review links only with the examReview area, "back to students" only
 * with the students area. A section the viewer may not see (contact, exams, activity) says so, as today; a module
 * that is OFF for this client leaves no trace: no tab, no tiles, no card, no link (flags PR 5, all-modules §3.1).
 */
import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft, BookOpen, CalendarCheck, ClipboardCheck, Clock, Eye, EyeOff, Lock, Pencil, StickyNote, Trash2, TrendingDown, TrendingUp, User,
} from "lucide-react";
import { StaffSurface } from "@/components/StaffSurface";
import { btnClass, FOCUS } from "@/components/kit/styles";
import { Alert, Btn, Card, CardTitle, Chip, Muted, StaffTopBar, Table, TablePager, Tabs, Textarea, type ChipTone, type Column } from "@/components/kit/ui";
import { EmptyState, Meter, StatTile } from "@/components/kit/list";
import { currentLanguage, t } from "@/i18n";
import { formatDate } from "@/lib/academic";
import { useConfirm } from "@/lib/confirm";
import { useFeature, useFeatureState, useModuleState } from "@/lib/features";
import { usePage } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import {
  apiErrorMessage, useCreateStudentNoteMutation, useDeleteStudentNoteMutation, useGetStudentNotesQuery,
  useGetStudentProfileQuery, useUpdateStudentNoteMutation,
  type AccuracyRow, type AttemptSummary, type NoteCategoryOption, type StudentNote, type StudentProfile,
} from "@/services/academicApi";
import { InteractiveResults } from "./InteractiveResults";
import { initial, STATUS } from "./labels";
import { ParentAccounts } from "./ParentAccounts";
import { ProfileActions, RevokeCourseButton } from "./ProfileActions";
import { StudentDevices } from "./StudentDevices";
import { WriteAction } from "@/components/WriteAction";

type Tab = "overview" | "exams" | "interactive" | "activity" | "notes";

/* ── Small pieces ─────────────────────────────────────────────────────── */
function Section({ title, icon, actions, children }: { title: string; icon?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardTitle actions={actions}><span className="inline-flex items-center gap-2">{icon}{title}</span></CardTitle>
      <div className="flex flex-col gap-3 p-5">{children}</div>
    </Card>
  );
}

function Locked({ what }: { what: string }) {
  return <p className="m-0 flex items-center gap-2 text-[13px] text-ui-ink-muted"><Lock size={14} aria-hidden="true" /> {t("studentProfile.noPermission", { what })}</p>;
}

function InfoGrid({ rows }: { rows: [string, ReactNode][] }) {
  const visible = rows.filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (!visible.length) return <Muted>—</Muted>;
  return (
    <dl className="m-0 grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-x-5 gap-y-3.5">
      {visible.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs text-ui-ink-muted">{k}</dt>
          <dd className="m-0 mt-1 break-words text-sm text-ui-ink"><bdi>{v}</bdi></dd>
        </div>
      ))}
    </dl>
  );
}

const pctTone = (pct: number): ChipTone => (pct >= 80 ? "good" : pct >= 50 ? "warn" : "bad");
function Pct({ pct }: { pct: number | null | undefined }) {
  if (pct === null || pct === undefined) return <Chip>—</Chip>;
  return <Chip tone={pctTone(pct)}>{Math.round(pct)}%</Chip>;
}

const REVIEW: Record<string, { tone: ChipTone; label: () => string }> = {
  PENDING: { tone: "warn", label: () => t("examReview.statusPending") },
  REVIEWED: { tone: "good", label: () => t("examReview.statusReviewed") },
  AUTO: { tone: "primary", label: () => t("examReview.statusAuto") },
};
function Review({ status }: { status: string }) {
  const r = REVIEW[status] ?? REVIEW.AUTO;
  return <Chip tone={r.tone}>{r.label()}</Chip>;
}

function AccuracyList<R extends AccuracyRow>({ rows, labelOf, empty }: { rows: R[]; labelOf: (r: R) => string; empty: string }) {
  if (!rows.length) return <Muted>{empty}</Muted>;
  return (
    <div className="grid gap-2.5">
      {rows.map((r) => {
        const name = labelOf(r);
        return (
          <div key={name} className="grid grid-cols-[minmax(0,1fr)_80px_72px] items-center gap-3 xl:grid-cols-[minmax(0,1fr)_140px_72px]">
            <span className="text-[13px] [overflow-wrap:anywhere] max-xl:line-clamp-2 xl:truncate text-ui-ink-soft" dir="auto" title={name}>{name}</span>
            <Meter pct={r.pct} label={name} />
            <span className="text-end text-[13px] tabular-nums text-ui-ink">{Math.round(r.pct)}% <span className="text-[11px] text-ui-ink-muted">({r.questions})</span></span>
          </div>
        );
      })}
    </div>
  );
}

/** Score trend (oldest → newest), as the current chart; tokens for every colour. */
function TrendChart({ points }: { points: { title: string; submitted_at: string; pct: number }[] }) {
  if (points.length < 2) return <Muted>{t("studentProfile.trendNeedsTwo")}</Muted>;
  const W = 640, H = 180, P = { l: 34, r: 12, t: 10, b: 22 };
  const x = (i: number) => P.l + (i * (W - P.l - P.r)) / (points.length - 1);
  const y = (v: number) => P.t + ((100 - v) * (H - P.t - P.b)) / 100;
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.pct).toFixed(1)}`).join(" ");
  const last = points[points.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={t("studentProfile.trendAria", { count: points.length })} className="block">
      {[0, 50, 100].map((v) => (
        <g key={v}>
          <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} className="stroke-ui-line" strokeWidth={1} />
          <text x={P.l - 8} y={y(v) + 3} textAnchor="end" fontSize={10} className="fill-ui-ink-muted">{v}%</text>
        </g>
      ))}
      <path d={d} fill="none" className="stroke-ui-chart-primary" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p, i) => (
        <g key={i}>
          <circle cx={x(i)} cy={y(p.pct)} r={4} className="fill-ui-chart-primary stroke-ui-card" strokeWidth={2} />
          <circle cx={x(i)} cy={y(p.pct)} r={12} fill="transparent">
            <title>{`${p.title} — ${Math.round(p.pct)}% · ${formatDate(p.submitted_at, false)}`}</title>
          </circle>
        </g>
      ))}
      <text x={x(points.length - 1)} y={y(last.pct) - 10} textAnchor="end" fontSize={11} fontWeight={600} className="fill-ui-ink">{Math.round(last.pct)}%</text>
    </svg>
  );
}

const TRACK: Record<string, () => string> = {
  SCHOOL: () => t("studentProfile.trackSchool"), IG: () => t("studentProfile.trackIG"), ADULT: () => t("studentProfile.trackAdult"),
};

/* ── Tabs ─────────────────────────────────────────────────────────────── */
function OverviewTab({ p, exams }: { p: StudentProfile; exams: boolean }) {
  const per = p.personal;
  const c = p.contact;
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <div className="flex flex-col gap-4">
        <Section title={t("studentProfile.personalInfo")} icon={<User size={16} className="text-ui-primary-ink" aria-hidden="true" />}>
          <InfoGrid rows={[
            [t("studentProfile.fullName"), per.full_name as string],
            [t("studentProfile.age"), per.age as number],
            [t("studentProfile.gender"), per.gender as string],
            [t("studentProfile.nationality"), per.nationality as string],
            [t("studentProfile.governorate"), per.governorate as string],
            [t("studentProfile.academicGrade"), per.academic_grade as string],
            [t("studentProfile.school"), per.school_name as string],
            [t("studentProfile.educationSystem"), per.education_system as string],
            [t("studentProfile.englishLevel"), per.english_level as string],
            [t("studentProfile.occupation"), per.occupation as string],
            [t("studentProfile.learningGoal"), per.learning_goal as string],
            [t("studentProfile.registered"), formatDate(per.registered_at as string, false)],
            [t("studentProfile.approved"), per.is_approved ? formatDate(per.approved_at as string, false) : t("studentProfile.notApproved")],
          ]} />
        </Section>

        <Section title={t("studentProfile.contactInfo")}>
          {!p.permissions.contact ? <Locked what={t("studentProfile.contactInfo")} /> : (
            <>
              <InfoGrid rows={[
                [t("studentProfile.loginPhone"), p.account.phone_number],
                [t("studentProfile.studentPhone"), c?.personal_phone ?? c?.phone_number],
                [t("studentProfile.whatsapp"), c?.whatsapp_number],
                [t("studentProfile.email"), c?.email],
                [t("studentProfile.fatherPhone"), c?.father_phone],
                [t("studentProfile.motherPhone"), c?.mother_phone],
                [t("studentProfile.guardianOccupation"), c?.guardian_occupation],
                [t("studentProfile.bestTime"), [c?.preferred_contact_day, c?.preferred_contact_time].filter(Boolean).join(" · ")],
              ]} />
              {/* §8.1: the parent_portal gate goes here once it exists (not built yet: shown as today) */}
              <ParentAccounts parents={p.parents} />
            </>
          )}
        </Section>

        <Section title={t("studentProfile.coursesProgress")} icon={<BookOpen size={16} className="text-ui-primary-ink" aria-hidden="true" />}>
          {!p.enrollments.length && !p.progress?.courses.length ? <Muted>{t("studentProfile.noCourses")}</Muted> : (
            <div className="grid gap-3.5">
              {(p.progress?.courses.length ? p.progress.courses : p.enrollments.map((e) => ({ course_id: e.course_id, title: e.title }))).map((course) => {
                const prog = p.progress?.courses.find((x) => x.course_id === course.course_id);
                const enrolled = p.enrollments.find((e) => e.course_id === course.course_id);
                return (
                  <div key={course.course_id} className="flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-ui-ink" dir="auto">
                        {course.title}
                        {enrolled && <RevokeCourseButton p={p} courseId={course.course_id} title={course.title} />}
                      </span>
                      <span className="text-xs text-ui-ink-muted">
                        {prog ? t("studentProfile.lecturesWatched", { watched: prog.lectures_watched, total: prog.total_lectures }) : null}
                        {enrolled ? ` · ${t("studentProfile.enrolledSince", { date: formatDate(enrolled.since, false) })}` : ` · ${t("studentProfile.notEnrolled")}`}
                      </span>
                    </div>
                    {prog && <Meter pct={prog.completion_pct} label={course.title} />}
                  </div>
                );
              })}
            </div>
          )}
        </Section>

        <StudentDevices userId={p.user_id} />
      </div>

      <div className="flex flex-col gap-4">
        {exams && <Section title={t("studentProfile.performance")} icon={<TrendingUp size={16} className="text-ui-primary-ink" aria-hidden="true" />}>
          {!p.exams ? <Locked what={t("studentProfile.examResults")} /> : (
            <>
              <TrendChart points={p.exams.trend} />
              <div className="grid grid-cols-3 gap-2 text-center">
                {([[t("studentProfile.average"), p.exams.avg_pct], [t("studentProfile.best"), p.exams.best_pct], [t("studentProfile.lowest"), p.exams.worst_pct]] as const).map(([k, v]) => (
                  <div key={k} className="flex flex-col items-center gap-1">
                    <span className="text-xs text-ui-ink-muted">{k}</span>
                    <Pct pct={v} />
                  </div>
                ))}
              </div>
            </>
          )}
        </Section>}

        {p.exams && (
          <Section title={t("studentProfile.strengthsWeaknesses")}>
            <div className="flex flex-col gap-1.5">
              <h3 className="m-0 flex items-center gap-1.5 text-[13px] font-semibold text-ui-bad"><TrendingDown size={14} aria-hidden="true" /> {t("studentProfile.weaknesses")}</h3>
              <AccuracyList rows={p.exams.weaknesses} labelOf={(r) => String(r.topic)} empty={t("studentProfile.noWeaknesses")} />
            </div>
            <div className="flex flex-col gap-1.5">
              <h3 className="m-0 flex items-center gap-1.5 text-[13px] font-semibold text-ui-good"><TrendingUp size={14} aria-hidden="true" /> {t("studentProfile.strengths")}</h3>
              <AccuracyList rows={p.exams.strengths} labelOf={(r) => String(r.topic)} empty={t("studentProfile.noStrengths")} />
            </div>
            <Muted className="text-xs">{t("studentProfile.topicsHint")}</Muted>
          </Section>
        )}
      </div>
    </div>
  );
}

const Q_TYPE: Record<string, () => string> = {
  MCQ: () => t("exams.multipleChoiceMcq"), MULTI_SELECT: () => t("exams.multiSelect"),
  TRUE_FALSE: () => t("exams.trueFalse"), SHORT_ANSWER: () => t("exams.shortAnswer"),
};

function ExamsTab({ p }: { p: StudentProfile }) {
  const { canArea } = usePermissions();
  if (!p.exams) return <Section title={t("studentProfile.examHistory")}><Locked what={t("studentProfile.examResults")} /></Section>;
  const e = p.exams;
  const canReview = canArea("examReview");
  const columns: Column<AttemptSummary>[] = [
    { key: "exam", header: t("studentProfile.exam"), cell: (a) => <bdi className="font-semibold">{a.assessment_title}</bdi> },
    { key: "submitted", header: t("studentProfile.submitted"), cell: (a) => <span className="whitespace-nowrap text-ui-ink-muted">{formatDate(a.submitted_at)}</span> },
    { key: "marks", header: t("studentProfile.marks"), cell: (a) => (
      <span className="tabular-nums text-ui-ink-soft">
        {a.total_marks ? `${a.review_status === "REVIEWED" ? a.final_marks : a.marks_awarded} / ${a.total_marks}` : `${a.score} / ${a.total_scoreable}`}
      </span>
    ) },
    { key: "grade", header: t("studentProfile.grade"), cell: (a) => <Pct pct={a.grade_pct} /> },
    { key: "review", header: t("studentProfile.reviewStatus"), cell: (a) => <Review status={a.review_status} /> },
    { key: "open", header: <span className="sr-only">{t("students.actions")}</span>, cell: (a) => canReview ? (
      <WriteAction when={a.review_status === "PENDING" && !!p.permissions.grade}><Link to={`/exams/review/${p.user_id}?attempt=${a.id}`} className={cn("text-[13px] text-ui-primary-ink underline-offset-2 hover:underline", FOCUS)}>
        {a.review_status === "PENDING" && p.permissions.grade ? t("studentProfile.grade_action") : t("studentProfile.viewAnswers")}
      </Link></WriteAction>
    ) : null },
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="m-0 inline-flex items-center gap-2 font-ui-display text-base font-semibold text-ui-ink">
          <ClipboardCheck size={16} className="text-ui-primary-ink" aria-hidden="true" /> {t("studentProfile.examHistory")}
        </h2>
        {canReview && e.pending_reviews > 0 && (
          <WriteAction><Link to={`/exams/review/${p.user_id}`} className={btnClass("accent", "sm")}>{t("studentProfile.gradePending", { count: e.pending_reviews })}</Link></WriteAction>
        )}
      </div>
      <Table caption={t("studentProfile.examHistory")} columns={columns} rows={e.history} rowKey={(a) => a.id} stickyHeader
        empty={<EmptyState icon={<ClipboardCheck size={20} />} title={t("studentProfile.noExams")} />} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title={t("studentProfile.byTopic")}>
          <AccuracyList rows={e.by_topic} labelOf={(r) => r.topic || t("studentProfile.noTopic")} empty={t("studentProfile.noGradedAnswers")} />
        </Section>
        <Section title={t("studentProfile.byQuestionType")}>
          <AccuracyList rows={e.by_question_type} labelOf={(r) => (r.type && Q_TYPE[r.type]?.()) || String(r.type)} empty={t("studentProfile.noGradedAnswers")} />
        </Section>
      </div>

      <Section title={t("studentProfile.mistakes")}>
        {!e.mistakes.length ? <Muted>{t("studentProfile.noMistakes")}</Muted> : (
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
            {e.mistakes.map((m) => (
              <li key={`${m.attempt_id}-${m.question_id}`} className="flex flex-col gap-2 rounded-xl border border-ui-line bg-ui-sunken p-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Chip tone={m.outcome === "partial" ? "warn" : "bad"}>
                    {m.outcome === "partial" ? t("examReview.partial") : t("examReview.wrong")} · {m.marks_awarded}/{m.marks}
                  </Chip>
                  {m.topic && <Chip>{m.topic}</Chip>}
                  <span className="text-xs text-ui-ink-muted">{m.assessment_title} · {formatDate(m.submitted_at, false)}</span>
                </div>
                <p className="m-0 whitespace-pre-wrap text-sm text-ui-ink" dir="auto">{m.question}</p>
                <div className="grid gap-1 text-[13px]">
                  <div className="text-ui-bad"><strong>{t("studentProfile.studentAnswered")}:</strong> <span dir="auto">{m.student_answer || t("examReview.noAnswer")}</span></div>
                  {m.correct_answer && <div className="text-ui-good"><strong>{t("examReview.correctAnswer")}:</strong> <span dir="auto">{m.correct_answer}</span></div>}
                  {m.feedback && <div className="text-ui-ink-soft"><strong>{t("studentProfile.teacherComment")}:</strong> <span dir="auto">{m.feedback}</span></div>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

type Session = NonNullable<StudentProfile["activity"]>["recent_sessions"][number];

function ActivityTab({ p }: { p: StudentProfile }) {
  if (!p.activity) return <Section title={t("studentProfile.attendance")}><Locked what={t("studentProfile.activityLog")} /></Section>;
  const a = p.activity;
  const max = Math.max(1, ...a.weekly_activity.map((d) => d.sessions));
  const min = t("examReview.minutes");
  const columns: Column<Session>[] = [
    { key: "started", header: t("studentProfile.started"), cell: (s) => formatDate(s.started_at) },
    { key: "duration", header: t("studentProfile.duration"), cell: (s) => (s.duration_minutes === null ? t("studentProfile.ongoing") : `${s.duration_minutes} ${min}`) },
    { key: "pages", header: t("studentProfile.pagesViewed"), cell: (s) => s.page_views },
    { key: "idle", header: t("studentProfile.idle"), cell: (s) => `${Math.round(s.total_idle_seconds / 60)} ${min}` },
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
        <StatTile label={t("studentProfile.activeDays30")} value={`${a.active_days_30}/30`} />
        <StatTile label={t("studentProfile.sessions90")} value={a.total_sessions} />
        <StatTile label={t("studentProfile.avgSession")} value={`${a.avg_session_duration_minutes} ${min}`} />
        <StatTile label={t("studentProfile.watchTime")} value={`${Math.round(p.progress?.total_watch_time_minutes ?? 0)} ${min}`} />
        <StatTile label={t("studentProfile.mostActiveHour")} value={a.most_active_hour === null ? "—" : `${String(a.most_active_hour).padStart(2, "0")}:00`} />
      </div>

      <Section title={t("studentProfile.last7Days")} icon={<CalendarCheck size={16} className="text-ui-primary-ink" aria-hidden="true" />}>
        <div className="grid grid-cols-7 gap-2">
          {a.weekly_activity.map((d) => (
            <div key={d.date} title={t("studentProfile.dayTooltip", { sessions: d.sessions, views: d.page_views })} className="text-center">
              <div className="flex h-[70px] items-end justify-center border-b border-ui-line">
                <div className="w-[18px] rounded-t bg-ui-chart-primary" style={{ height: `${(d.sessions / max) * 100}%`, minHeight: d.sessions ? 4 : 0 }} />
              </div>
              <div className={cn("mt-1.5 text-xs font-semibold", d.sessions ? "text-ui-ink" : "text-ui-ink-muted")}>{d.sessions}</div>
              <div className="text-[11px] text-ui-ink-muted">{formatDate(d.date, false, false)}</div>
            </div>
          ))}
        </div>
      </Section>

      <Section title={t("studentProfile.recentSessions")} icon={<Clock size={16} className="text-ui-primary-ink" aria-hidden="true" />}>
        <Table caption={t("studentProfile.recentSessions")} columns={columns} rows={a.recent_sessions} rowKey={(s) => s.started_at}
          empty={t("studentProfile.noSessions")} />
        <Muted className="text-xs">{t("studentProfile.attendanceHint")}</Muted>
      </Section>
    </div>
  );
}

/** Category label in the UI language (Settings → Note categories), as the current profile. */
const catLabel = (c: { name_ar?: string | null; name_en?: string | null }) =>
  (currentLanguage() === "ar" ? c.name_ar : c.name_en) || c.name_ar || c.name_en || "—";

function NoteItem({ note }: { note: StudentNote }) {
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(note.body);
  const [error, setError] = useState<string | null>(null);
  const [update, { isLoading }] = useUpdateStudentNoteMutation();
  const [remove] = useDeleteStudentNoteMutation();
  const confirm = useConfirm();

  async function save() {
    setError(null);
    try { await update({ id: note.id, body }).unwrap(); setEditing(false); }
    catch (err) { setError(apiErrorMessage(err, t("studentProfile.noteSaveFailed"))); }
  }
  async function del() {
    if (!(await confirm({ title: t("studentProfile.deleteNote"), message: t("studentProfile.deleteNoteConfirm"), confirmLabel: t("studentProfile.delete") }))) return;
    try { await remove(note.id).unwrap(); } catch (err) { setError(apiErrorMessage(err, t("studentProfile.noteSaveFailed"))); }
  }
  const share = note.visible_to_family ? t("studentProfile.makePrivate") : t("studentProfile.share");

  return (
    <li className="flex flex-col gap-2 rounded-xl border border-ui-line bg-ui-sunken p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone="primary">{catLabel({ name_ar: note.category_name_ar, name_en: note.category_name_en })}</Chip>
        {note.visible_to_family
          ? <span title={t("studentProfile.sharedHint")}><Chip tone="good"><Eye size={11} aria-hidden="true" /> {t("studentProfile.sharedWithFamily")}</Chip></span>
          : <span title={t("studentProfile.privateHint")}><Chip><Lock size={11} aria-hidden="true" /> {t("studentProfile.staffOnly")}</Chip></span>}
        <span className="flex-1 text-xs text-ui-ink-muted">
          {note.author_name ?? "—"} · {formatDate(note.created_at)}{Date.parse(note.updated_at) - Date.parse(note.created_at) > 2000 && ` · ${t("studentProfile.edited")}`}
        </span>
        {note.can_edit && !editing && (
          <div className="flex gap-1">
            <WriteAction><Btn size="icon" aria-label={share} title={share} onClick={() => update({ id: note.id, visible_to_family: !note.visible_to_family })}>
              {note.visible_to_family ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
            </Btn></WriteAction>
            <WriteAction><Btn size="icon" aria-label={t("studentProfile.edit")} onClick={() => setEditing(true)}><Pencil size={14} aria-hidden="true" /></Btn></WriteAction>
            <WriteAction><Btn size="icon" tone="danger" aria-label={t("studentProfile.delete")} onClick={del}><Trash2 size={14} aria-hidden="true" /></Btn></WriteAction>
          </div>
        )}
      </div>
      {editing ? (
        <>
          <Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} dir="auto" aria-label={t("studentProfile.edit")} />
          <Alert message={error} />
          <div className="flex justify-end gap-2">
            <Btn size="sm" onClick={() => { setEditing(false); setBody(note.body); }}>{t("studentProfile.cancel")}</Btn>
            <WriteAction><Btn size="sm" tone="primary" disabled={isLoading || !body.trim()} onClick={save}>{t("studentProfile.save")}</Btn></WriteAction>
          </div>
        </>
      ) : (
        <>
          <p className="m-0 whitespace-pre-wrap text-sm leading-relaxed text-ui-ink" dir="auto">{note.body}</p>
          <Alert message={error} />
        </>
      )}
    </li>
  );
}

function NotesTab({ p }: { p: StudentProfile }) {
  const [page, setPage] = usePage();
  const categories: NoteCategoryOption[] = p.note_categories ?? [];
  const [picked, setCategory] = useState<number | null>(null);
  const category = picked ?? categories[0]?.id ?? null;
  const [body, setBody] = useState("");
  const [shared, setShared] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { data, isLoading } = useGetStudentNotesQuery({ student: p.user_id, page }, { skip: !p.permissions.notes });
  const [create, { isLoading: saving }] = useCreateStudentNoteMutation();

  if (!p.permissions.notes) return <Section title={t("studentProfile.notes")}><Locked what={t("studentProfile.notes")} /></Section>;

  async function add() {
    setError(null);
    try { await create({ student: p.user_id, category, body, visible_to_family: shared }).unwrap(); setBody(""); setPage(1); }
    catch (err) { setError(apiErrorMessage(err, t("studentProfile.noteSaveFailed"))); }
  }

  return (
    <Section title={t("studentProfile.notes")} icon={<StickyNote size={16} className="text-ui-primary-ink" aria-hidden="true" />}>
      <Muted className="text-xs">{t("studentProfile.notesVisibility")}</Muted>
      {p.permissions.add_note && (
        <div className="flex flex-col gap-2 rounded-xl border border-ui-line p-3.5">
          {!!categories.length && (
            <div role="group" aria-label={t("studentsV2.noteCategory")} className="flex flex-wrap gap-2">
              {categories.map((c) => (
                <Btn key={c.id} size="sm" tone={category === c.id ? "primary" : "quiet"} aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>
                  {catLabel(c)}
                </Btn>
              ))}
            </div>
          )}
          <Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000}
            placeholder={t("studentProfile.notePlaceholder")} aria-label={t("studentProfile.addNote")} dir="auto" />
          <Alert message={error} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-[13px] text-ui-ink-soft">
              <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} className="size-4 accent-ui-primary" />
              {t("studentProfile.shareCheckbox")}
            </label>
            <WriteAction><Btn tone="primary" disabled={saving || !body.trim()} onClick={add}>{t("studentProfile.addNote")}</Btn></WriteAction>
          </div>
        </div>
      )}
      {isLoading ? <Muted>{t("examReview.loading")}</Muted>
        : !data?.results.length ? <EmptyState icon={<StickyNote size={20} />} title={t("studentProfile.noNotes")} />
          : <ul className="m-0 flex list-none flex-col gap-2.5 p-0">{data.results.map((n) => <NoteItem key={n.id} note={n} />)}</ul>}
      {data && <TablePager page={data.page ?? page} total={data.count} onChange={setPage} />}
    </Section>
  );
}

/* ── Page ─────────────────────────────────────────────────────────────── */
export function StudentProfileV2() {
  const userId = Number(useParams().userId);
  const [tab, setTab] = useState<Tab>("overview");
  const { data: p, isLoading, isError, error } = useGetStudentProfileQuery(userId);
  const { canArea, can } = usePermissions();
  const interactiveTab = useFeature("interactive_questions") && can("courses.view_assessmentattempt");
  // Exam results are exams data: no tab, tiles, card or review link once the server says that module is off
  // (a "no permission" note stays only for a viewer without the permission while the module is on).
  const exams = useFeatureState("exams") !== "off";
  // Attendance and sessions are student_tracking data: no tab once the server says that module is off (its key, or
  // its behavior_tracking sub-switch flag: §2.3).
  const activityTab = useModuleState("student_tracking") !== "off";

  const back = canArea("students") ? (
    <Link to="/students" aria-label={t("studentProfile.backToStudents")} title={t("studentProfile.backToStudents")} className={btnClass("quiet", "icon")}>
      <ArrowLeft size={16} className="flip-rtl" aria-hidden="true" />
    </Link>
  ) : undefined;

  if (isLoading || isError || !p) {
    return (
      <StaffSurface className="flex flex-1 flex-col">
        <StaffTopBar title={t("studentProfile.title")} back={back} />
        <div className="p-5 lg:p-7">
          {isLoading ? <Muted>{t("examReview.loading")}</Muted> : <Alert message={apiErrorMessage(error, t("studentProfile.loadError"))} />}
        </div>
      </StaffSurface>
    );
  }

  const o = p.overview;
  const status = STATUS[p.status] ?? STATUS.pending;
  const tabs = [
    { id: "overview" as const, label: t("studentProfile.tabOverview") },
    ...(exams ? [{ id: "exams" as const, label: t("studentProfile.tabExams"), count: o.pending_reviews || undefined }] : []),
    ...(interactiveTab ? [{ id: "interactive" as const, label: t("studio.tabInteractive") }] : []),
    ...(activityTab ? [{ id: "activity" as const, label: t("studentProfile.tabActivity") }] : []),
    { id: "notes" as const, label: t("studentProfile.tabNotes"), count: p.notes_count || undefined },
  ];
  const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Math.round(v)}%`);

  return (
    <StaffSurface className="flex flex-1 flex-col">
      <div data-screen="student-profile-v2" className="flex flex-1 flex-col">
        <StaffTopBar title={p.name} eyebrow={t("studentProfile.subtitle")} back={back}
          actions={exams && canArea("examReview") ? (
            <WriteAction><Link to={`/exams/review/${p.user_id}`} className={btnClass("quiet", "sm")}>
              <ClipboardCheck size={14} aria-hidden="true" /> {t("studentProfile.reviewExams")}
            </Link></WriteAction>
          ) : undefined} />

        <div className="flex flex-col gap-4 p-5 lg:p-7">
          {/* identity */}
          <Card className="flex flex-wrap items-center gap-4 p-5">
            <span aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-2xl bg-ui-primary text-[22px] font-bold text-ui-on-primary">{initial(p.name)}</span>
            <div className="min-w-[200px] flex-1">
              <h2 className="m-0 font-ui-display text-lg font-bold text-ui-ink" dir="auto">{p.name}</h2>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {p.track && <Chip tone="primary">{TRACK[p.track]?.()}</Chip>}
                {(p.personal.academic_grade as string) && <Chip>{p.personal.academic_grade as string}</Chip>}
                <Chip tone={status.tone} dot>{status.label()}</Chip>
              </div>
            </div>
            <dl className="m-0 grid gap-0.5 text-end text-[13px]">
              <div><dt className="inline text-ui-ink-muted">{t("studentProfile.lastLogin")}: </dt><dd className="m-0 inline text-ui-ink-soft">{formatDate(o.last_login)}</dd></div>
              <div><dt className="inline text-ui-ink-muted">{t("studentProfile.memberSince")}: </dt><dd className="m-0 inline text-ui-ink-soft">{formatDate(p.account.date_joined, false)}</dd></div>
            </dl>
          </Card>

          <ProfileActions p={p} onAddNote={() => setTab("notes")} />

          {/* headline numbers */}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
            <StatTile label={t("studentProfile.enrolledCourses")} value={o.courses} />
            <StatTile label={t("studentProfile.courseCompletion")} value={pct(o.completion_pct)} />
            {exams && <>
              <StatTile label={t("studentProfile.avgExamGrade")} value={pct(o.avg_exam_pct)} />
              <StatTile label={t("studentProfile.examsTaken")} value={o.exams_taken ?? "—"} />
              <StatTile label={t("studentProfile.pendingReviews")} value={o.pending_reviews ?? "—"} />
            </>}
            <StatTile label={t("studentProfile.activeDays30")} value={o.active_days_30 === null || o.active_days_30 === undefined ? "—" : `${o.active_days_30}/30`} />
          </div>

          <Tabs label={t("studentProfile.title")} tabs={tabs} value={tab} onChange={setTab} className="self-start" />

          <div role="tabpanel" aria-label={tabs.find((x) => x.id === tab)?.label}>
            {tab === "overview" && <OverviewTab p={p} exams={exams} />}
            {tab === "exams" && exams && <ExamsTab p={p} />}
            {tab === "interactive" && interactiveTab && <InteractiveResults userId={p.user_id} />}
            {tab === "activity" && activityTab && <ActivityTab p={p} />}
            {tab === "notes" && <NotesTab p={p} />}
          </div>
        </div>
      </div>
    </StaffSurface>
  );
}
