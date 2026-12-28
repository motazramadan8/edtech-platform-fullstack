import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft, BookOpen, CalendarCheck, ClipboardCheck, Clock, Lock, Pencil, StickyNote, Trash2, TrendingDown, TrendingUp, User, Eye, EyeOff,
} from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { Pager } from "@/components/lib/Pagination";
import { Empty, ErrorBox } from "@/components/lib/ui";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { StudentProfileV2 } from "./v2/StudentProfileV2";
import { useConfirm } from "@/lib/confirm";
import { usePage } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import {
  apiErrorMessage, useCreateStudentNoteMutation, useDeleteStudentNoteMutation, useGetStudentNotesQuery,
  useGetStudentProfileQuery, useUpdateStudentNoteMutation,
  type AccuracyRow, type NoteCategoryOption, type StudentNote, type StudentProfile,
} from "@/services/academicApi";
import { formatDate, pctBadge, reviewStatusBadge } from "@/lib/academic";
import { currentLanguage, t } from "@/i18n";
import { RevokeCourseButton, StudentActions } from "./StudentActions";
import { InteractiveResultsTab } from "./InteractiveResultsTab";
import { useFeature, useFeatureState, useModuleState } from "@/lib/features";
import { WriteAction } from "@/components/WriteAction";

type Tab = "overview" | "exams" | "interactive" | "activity" | "notes";

/* ── Small building blocks ───────────────────────────────────────────── */
function Section({ title, icon, children, actions }: { title: string; icon?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="ce-card" style={{ padding: 20, marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
        {icon}
        <h3 style={{ fontSize: 14, fontWeight: 600, color: "var(--text-100)", flex: 1 }}>{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

function Locked({ what }: { what: string }) {
  return (
    <p style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-500)" }}>
      <Lock size={13} /> {t("studentProfile.noPermission", { what })}
    </p>
  );
}

function InfoGrid({ rows }: { rows: [string, ReactNode][] }) {
  const visible = rows.filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (!visible.length) return <p style={{ fontSize: 12, color: "var(--text-500)" }}>—</p>;
  return (
    <dl style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: "14px 20px", margin: 0 }}>
      {visible.map(([label, value]) => (
        <div key={label}>
          <dt style={{ fontSize: 10, fontWeight: 700, color: "var(--text-500)", textTransform: "uppercase", letterSpacing: 0.6 }}>{label}</dt>
          <dd style={{ fontSize: 13, color: "var(--text-100)", margin: "4px 0 0", wordBreak: "break-word" }}><bdi>{value}</bdi></dd>
        </div>
      ))}
    </dl>
  );
}

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="ce-card stat-tile" title={hint}>
      <div className="stat-value">{value ?? "—"}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

function Meter({ pct, label }: { pct: number; label: string }) {
  return (
    <div role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={label} className="meter">
      <span style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: "var(--blue-400)" }} />
    </div>
  );
}

function AccuracyList<R extends AccuracyRow>({ rows, labelOf, empty }: { rows: R[]; labelOf: (r: R) => string; empty: string }) {
  if (!rows.length) return <p style={{ fontSize: 12, color: "var(--text-500)" }}>{empty}</p>;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {rows.map((r) => {
        const label = labelOf(r);
        return (
          <div key={label} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 140px 64px", gap: 12, alignItems: "center" }}>
            <span style={{ fontSize: 12, color: "var(--text-300)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} dir="auto" title={label}>{label}</span>
            <Meter pct={r.pct} label={label} />
            <span style={{ fontSize: 12, color: "var(--text-100)", textAlign: "end", fontVariantNumeric: "tabular-nums" }}>
              {Math.round(r.pct)}% <span style={{ color: "var(--text-500)", fontSize: 10 }}>({r.questions})</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Single-series score trend (oldest → newest). Native per-point tooltips; the history table is the table view. */
function TrendChart({ points }: { points: { title: string; submitted_at: string; pct: number }[] }) {
  if (points.length < 2) return <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("studentProfile.trendNeedsTwo")}</p>;
  const W = 640, H = 180, P = { l: 34, r: 12, t: 10, b: 22 };
  const x = (i: number) => P.l + (i * (W - P.l - P.r)) / (points.length - 1);
  const y = (v: number) => P.t + ((100 - v) * (H - P.t - P.b)) / 100;
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.pct).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={t("studentProfile.trendAria", { count: points.length })} style={{ display: "block" }}>
      {[0, 50, 100].map((v) => (
        <g key={v}>
          <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke="var(--border-dim)" strokeWidth={1} />
          <text x={P.l - 8} y={y(v) + 3} textAnchor="end" fontSize={10} fill="var(--text-500)">{v}%</text>
        </g>
      ))}
      <path d={d} fill="none" stroke="var(--blue-400)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p, i) => (
        <g key={i}>
          <circle cx={x(i)} cy={y(p.pct)} r={4} fill="var(--blue-400)" stroke="var(--navy-800)" strokeWidth={2} />
          {/* larger invisible hit target carrying the tooltip */}
          <circle cx={x(i)} cy={y(p.pct)} r={12} fill="transparent">
            <title>{`${p.title} — ${Math.round(p.pct)}% · ${formatDate(p.submitted_at, false)}`}</title>
          </circle>
        </g>
      ))}
      <text x={x(points.length - 1)} y={y(points[points.length - 1].pct) - 10} textAnchor="end" fontSize={11} fontWeight={600} fill="var(--text-100)">
        {Math.round(points[points.length - 1].pct)}%
      </text>
    </svg>
  );
}

/* ── Tabs ───────────────────────────────────────────────────────────── */
const TRACK_LABEL: Record<string, () => string> = {
  SCHOOL: () => t("studentProfile.trackSchool"), IG: () => t("studentProfile.trackIG"), ADULT: () => t("studentProfile.trackAdult"),
};

function OverviewTab({ p, exams }: { p: StudentProfile; exams: boolean }) {
  const per = p.personal;
  const c = p.contact;
  return (
    <div className="profile-grid" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.4fr) minmax(0, 1fr)", gap: 16, alignItems: "start" }}>
      <div>
        <Section title={t("studentProfile.personalInfo")} icon={<User size={15} color="var(--blue-400)" />}>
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
              {!!p.parents?.length && (
                <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--border-dim)" }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-500)", marginBottom: 8 }}>{t("studentProfile.parentAccounts")}</div>
                  {p.parents.map((par) => (
                    <div key={par.phone} style={{ display: "flex", gap: 12, fontSize: 12, color: "var(--text-300)", padding: "4px 0", flexWrap: "wrap" }}>
                      <span className="badge badge-dim">{par.relation}</span>
                      <span dir="ltr">{par.phone}</span>
                      <span style={{ color: "var(--text-500)" }}>{t("studentProfile.lastLogin")}: {formatDate(par.last_login)}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </Section>

        <Section title={t("studentProfile.coursesProgress")} icon={<BookOpen size={15} color="var(--blue-400)" />}>
          {!p.enrollments.length && !p.progress?.courses.length ? (
            <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("studentProfile.noCourses")}</p>
          ) : (
            <div style={{ display: "grid", gap: 14 }}>
              {(p.progress?.courses.length ? p.progress.courses : p.enrollments.map((e) => ({ course_id: e.course_id, title: e.title }))).map((course) => {
                const prog = p.progress?.courses.find((x) => x.course_id === course.course_id);
                const enrolled = p.enrollments.find((e) => e.course_id === course.course_id);
                return (
                  <div key={course.course_id}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 13, color: "var(--text-100)", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 6 }} dir="auto">
                        {course.title}
                        {enrolled && <RevokeCourseButton p={p} courseId={course.course_id} title={course.title} />}
                      </span>
                      <span style={{ fontSize: 11, color: "var(--text-500)" }}>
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
      </div>

      <div>
        {exams && <Section title={t("studentProfile.performance")} icon={<TrendingUp size={15} color="var(--blue-400)" />}>
          {!p.exams ? <Locked what={t("studentProfile.examResults")} /> : (
            <>
              <TrendChart points={p.exams.trend} />
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginTop: 12, textAlign: "center" }}>
                {[[t("studentProfile.average"), p.exams.avg_pct], [t("studentProfile.best"), p.exams.best_pct], [t("studentProfile.lowest"), p.exams.worst_pct]].map(([label, v]) => (
                  <div key={label as string}>
                    <div style={{ fontSize: 10, color: "var(--text-500)", marginBottom: 4 }}>{label}</div>
                    {pctBadge(v as number | null)}
                  </div>
                ))}
              </div>
            </>
          )}
        </Section>}

        {p.exams && (
          <Section title={t("studentProfile.strengthsWeaknesses")}>
            <div style={{ display: "grid", gap: 14 }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, color: "#FCA5A5", marginBottom: 8 }}>
                  <TrendingDown size={13} /> {t("studentProfile.weaknesses")}
                </div>
                <AccuracyList rows={p.exams.weaknesses} labelOf={(r) => String(r.topic)} empty={t("studentProfile.noWeaknesses")} />
              </div>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, color: "#34D399", marginBottom: 8 }}>
                  <TrendingUp size={13} /> {t("studentProfile.strengths")}
                </div>
                <AccuracyList rows={p.exams.strengths} labelOf={(r) => String(r.topic)} empty={t("studentProfile.noStrengths")} />
              </div>
              <p style={{ fontSize: 11, color: "var(--text-500)" }}>{t("studentProfile.topicsHint")}</p>
            </div>
          </Section>
        )}
      </div>
    </div>
  );
}

const Q_TYPE_LABEL: Record<string, () => string> = {
  MCQ: () => t("exams.multipleChoiceMcq"), MULTI_SELECT: () => t("exams.multiSelect"),
  TRUE_FALSE: () => t("exams.trueFalse"), SHORT_ANSWER: () => t("exams.shortAnswer"),
};

function ExamsTab({ p }: { p: StudentProfile }) {
  const { canArea } = usePermissions();
  if (!p.exams) return <Section title={t("studentProfile.examHistory")}><Locked what={t("studentProfile.examResults")} /></Section>;
  const e = p.exams;
  const canReview = canArea("examReview");
  return (
    <>
      <Section
        title={t("studentProfile.examHistory")}
        icon={<ClipboardCheck size={15} color="var(--blue-400)" />}
        actions={canReview && e.pending_reviews > 0 ? (
          <WriteAction><Link to={`/exams/review/${p.user_id}`} className="btn-gold" style={{ padding: "6px 12px", fontSize: 12, textDecoration: "none" }}>
            {t("studentProfile.gradePending", { count: e.pending_reviews })}
          </Link></WriteAction>
        ) : undefined}
      >
        {!e.history.length ? <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("studentProfile.noExams")}</p> : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ color: "var(--text-500)", textAlign: "start" }}>
                  {[t("studentProfile.exam"), t("studentProfile.submitted"), t("studentProfile.marks"), t("studentProfile.grade"), t("studentProfile.reviewStatus"), ""].map((h, i) => (
                    <th key={i} style={{ textAlign: "start", padding: "8px 10px", fontWeight: 600, fontSize: 10, textTransform: "uppercase", letterSpacing: 0.6, borderBottom: "1px solid var(--border-dim)" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {e.history.map((a) => (
                  <tr key={a.id} style={{ borderBottom: "1px solid var(--border-dim)" }}>
                    <td style={{ padding: "10px", color: "var(--text-100)" }}><bdi>{a.assessment_title}</bdi></td>
                    <td style={{ padding: "10px", color: "var(--text-500)", whiteSpace: "nowrap" }}>{formatDate(a.submitted_at)}</td>
                    <td style={{ padding: "10px", color: "var(--text-300)", fontVariantNumeric: "tabular-nums" }}>
                      {a.total_marks
                        ? `${a.review_status === "REVIEWED" ? a.final_marks : a.marks_awarded} / ${a.total_marks}`
                        : `${a.score} / ${a.total_scoreable}`}
                    </td>
                    <td style={{ padding: "10px" }}>{pctBadge(a.grade_pct)}</td>
                    <td style={{ padding: "10px" }}>{reviewStatusBadge(a.review_status)}</td>
                    <td style={{ padding: "10px", textAlign: "start" }}>
                      {canReview && (
                        <WriteAction when={a.review_status === "PENDING" && !!p.permissions.grade}><Link to={`/exams/review/${p.user_id}?attempt=${a.id}`} style={{ color: "var(--blue-400)", fontSize: 12 }}>
                          {a.review_status === "PENDING" && p.permissions.grade ? t("studentProfile.grade_action") : t("studentProfile.viewAnswers")}
                        </Link></WriteAction>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <div className="profile-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Section title={t("studentProfile.byTopic")}>
          <AccuracyList rows={e.by_topic} labelOf={(r) => r.topic || t("studentProfile.noTopic")} empty={t("studentProfile.noGradedAnswers")} />
        </Section>
        <Section title={t("studentProfile.byQuestionType")}>
          <AccuracyList rows={e.by_question_type} labelOf={(r) => (r.type && Q_TYPE_LABEL[r.type]?.()) || String(r.type)} empty={t("studentProfile.noGradedAnswers")} />
        </Section>
      </div>

      <Section title={t("studentProfile.mistakes")}>
        {!e.mistakes.length ? <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("studentProfile.noMistakes")}</p> : (
          <div style={{ display: "grid", gap: 10 }}>
            {e.mistakes.map((m) => (
              <div key={`${m.attempt_id}-${m.question_id}`} style={{ padding: 14, borderRadius: 10, background: "var(--navy-900)", border: "1px solid var(--border-dim)" }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
                  <span className={`badge ${m.outcome === "partial" ? "badge-amber" : "badge-red"}`}>
                    {m.outcome === "partial" ? t("examReview.partial") : t("examReview.wrong")} · {m.marks_awarded}/{m.marks}
                  </span>
                  {m.topic && <span className="badge badge-dim">{m.topic}</span>}
                  <span style={{ fontSize: 11, color: "var(--text-500)" }}>{m.assessment_title} · {formatDate(m.submitted_at, false)}</span>
                </div>
                <p style={{ fontSize: 13, color: "var(--text-100)", marginBottom: 8, whiteSpace: "pre-wrap" }} dir="auto">{m.question}</p>
                <div style={{ display: "grid", gap: 4, fontSize: 12 }}>
                  <div style={{ color: "#FCA5A5" }}><strong>{t("studentProfile.studentAnswered")}:</strong> <span dir="auto">{m.student_answer || t("examReview.noAnswer")}</span></div>
                  {m.correct_answer && <div style={{ color: "#34D399" }}><strong>{t("examReview.correctAnswer")}:</strong> <span dir="auto">{m.correct_answer}</span></div>}
                  {m.feedback && <div style={{ color: "var(--text-300)" }}><strong>{t("studentProfile.teacherComment")}:</strong> <span dir="auto">{m.feedback}</span></div>}
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>
    </>
  );
}

function ActivityTab({ p }: { p: StudentProfile }) {
  if (!p.activity) return <Section title={t("studentProfile.attendance")}><Locked what={t("studentProfile.activityLog")} /></Section>;
  const a = p.activity;
  const maxViews = Math.max(1, ...a.weekly_activity.map((d) => d.sessions));
  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: 12, marginBottom: 16 }}>
        <Stat label={t("studentProfile.activeDays30")} value={`${a.active_days_30}/30`} />
        <Stat label={t("studentProfile.sessions90")} value={a.total_sessions} />
        <Stat label={t("studentProfile.avgSession")} value={`${a.avg_session_duration_minutes} ${t("examReview.minutes")}`} />
        <Stat label={t("studentProfile.watchTime")} value={`${Math.round(p.progress?.total_watch_time_minutes ?? 0)} ${t("examReview.minutes")}`} />
        <Stat label={t("studentProfile.mostActiveHour")} value={a.most_active_hour === null ? "—" : `${String(a.most_active_hour).padStart(2, "0")}:00`} />
      </div>

      <Section title={t("studentProfile.last7Days")} icon={<CalendarCheck size={15} color="var(--blue-400)" />}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 8 }}>
          {a.weekly_activity.map((d) => (
            <div key={d.date} title={t("studentProfile.dayTooltip", { sessions: d.sessions, views: d.page_views })} style={{ textAlign: "center" }}>
              <div style={{ height: 70, display: "flex", alignItems: "flex-end", justifyContent: "center", borderBottom: "1px solid var(--border-dim)" }}>
                <div style={{ width: 18, height: `${(d.sessions / maxViews) * 100}%`, minHeight: d.sessions ? 4 : 0, background: "var(--blue-400)", borderRadius: "4px 4px 0 0" }} />
              </div>
              <div style={{ fontSize: 11, color: d.sessions ? "var(--text-100)" : "var(--text-500)", marginTop: 6, fontWeight: 600 }}>{d.sessions}</div>
              <div style={{ fontSize: 10, color: "var(--text-500)" }}>{formatDate(d.date, false, false)}</div>
            </div>
          ))}
        </div>
      </Section>

      <Section title={t("studentProfile.recentSessions")} icon={<Clock size={15} color="var(--blue-400)" />}>
        {!a.recent_sessions.length ? <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("studentProfile.noSessions")}</p> : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr>
                  {[t("studentProfile.started"), t("studentProfile.duration"), t("studentProfile.pagesViewed"), t("studentProfile.idle")].map((h) => (
                    <th key={h} style={{ textAlign: "start", padding: "8px 10px", fontSize: 10, color: "var(--text-500)", textTransform: "uppercase", borderBottom: "1px solid var(--border-dim)" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {a.recent_sessions.map((s) => (
                  <tr key={s.started_at} style={{ borderBottom: "1px solid var(--border-dim)", color: "var(--text-300)" }}>
                    <td style={{ padding: 10 }}>{formatDate(s.started_at)}</td>
                    <td style={{ padding: 10 }}>{s.duration_minutes === null ? t("studentProfile.ongoing") : `${s.duration_minutes} ${t("examReview.minutes")}`}</td>
                    <td style={{ padding: 10 }}>{s.page_views}</td>
                    <td style={{ padding: 10 }}>{Math.round(s.total_idle_seconds / 60)} {t("examReview.minutes")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p style={{ fontSize: 11, color: "var(--text-500)", marginTop: 10 }}>{t("studentProfile.attendanceHint")}</p>
      </Section>
    </>
  );
}

/** Category label in the UI language (categories are managed in Settings → Note categories). */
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

  return (
    <div style={{ padding: 14, borderRadius: 10, background: "var(--navy-900)", border: "1px solid var(--border-dim)" }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
        <span className="badge badge-blue">{catLabel({ name_ar: note.category_name_ar, name_en: note.category_name_en })}</span>
        {note.visible_to_family
          ? <span className="badge badge-green" title={t("studentProfile.sharedHint")}><Eye size={10} /> {t("studentProfile.sharedWithFamily")}</span>
          : <span className="badge badge-dim" title={t("studentProfile.privateHint")}><Lock size={10} /> {t("studentProfile.staffOnly")}</span>}
        <span style={{ fontSize: 11, color: "var(--text-500)", flex: 1 }}>
          {note.author_name ?? "—"} · {formatDate(note.created_at)}{Date.parse(note.updated_at) - Date.parse(note.created_at) > 2000 && ` · ${t("studentProfile.edited")}`}
        </span>
        {note.can_edit && !editing && (
          <>
            <WriteAction><button className="ce-icon-btn" aria-label={note.visible_to_family ? t("studentProfile.makePrivate") : t("studentProfile.share")}
              title={note.visible_to_family ? t("studentProfile.makePrivate") : t("studentProfile.share")}
              onClick={() => update({ id: note.id, visible_to_family: !note.visible_to_family })}>
              {note.visible_to_family ? <EyeOff size={13} /> : <Eye size={13} />}
            </button></WriteAction>
            <WriteAction><button className="ce-icon-btn" aria-label={t("studentProfile.edit")} onClick={() => setEditing(true)}><Pencil size={13} /></button></WriteAction>
            <WriteAction><button className="ce-icon-btn" aria-label={t("studentProfile.delete")} onClick={del}><Trash2 size={13} /></button></WriteAction>
          </>
        )}
      </div>
      {editing ? (
        <>
          <textarea className="ce-input" rows={3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} dir="auto" />
          <ErrorBox message={error} />
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 8 }}>
            <button className="btn-secondary" onClick={() => { setEditing(false); setBody(note.body); }}>{t("studentProfile.cancel")}</button>
            <WriteAction><button className="btn-primary" disabled={isLoading || !body.trim()} onClick={save}>{t("studentProfile.save")}</button></WriteAction>
          </div>
        </>
      ) : (
        <>
          <p style={{ fontSize: 13, color: "var(--text-100)", whiteSpace: "pre-wrap", lineHeight: 1.6 }} dir="auto">{note.body}</p>
          <ErrorBox message={error} />
        </>
      )}
    </div>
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
    <Section title={t("studentProfile.notes")} icon={<StickyNote size={15} color="var(--blue-400)" />}>
      <p style={{ fontSize: 11, color: "var(--text-500)", marginBottom: 12 }}>{t("studentProfile.notesVisibility")}</p>
      {p.permissions.add_note && (
        <div style={{ marginBottom: 18 }}>
          <div style={{ display: "flex", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
            {categories.map((c) => (
              <button key={c.id} type="button" aria-pressed={category === c.id}
                className={category === c.id ? "btn-primary" : "btn-secondary"}
                style={{ padding: "5px 12px", fontSize: 11 }} onClick={() => setCategory(c.id)}>
                {catLabel(c)}
              </button>
            ))}
          </div>
          <textarea className="ce-input" rows={3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000}
            placeholder={t("studentProfile.notePlaceholder")} aria-label={t("studentProfile.addNote")} dir="auto" />
          <ErrorBox message={error} />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginTop: 8, flexWrap: "wrap" }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-300)" }}>
              <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
              {t("studentProfile.shareCheckbox")}
            </label>
            <WriteAction><button className="btn-primary" disabled={saving || !body.trim()} onClick={add}>{t("studentProfile.addNote")}</button></WriteAction>
          </div>
        </div>
      )}
      {isLoading ? <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("examReview.loading")}</p>
        : !data?.results.length ? <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("studentProfile.noNotes")}</p>
          : <div style={{ display: "grid", gap: 10 }}>{data.results.map((n) => <NoteItem key={n.id} note={n} />)}</div>}
      {data && <Pager page={data.page ?? page} total={data.count} onChange={setPage} label={t("studentProfile.notesLabel")} />}
    </Section>
  );
}

/* ── Page ───────────────────────────────────────────────────────────── */
/**
 * The staff_ui_v2 switch (docs/design/redesign.md §3.2, §6.2): the redesigned student profile for 'v2', the current
 * one otherwise. Until the server config answers, a loading line: never the current screen first and then the new one.
 */
export function StudentProfilePage() {
  const version = useStaffUiVersion();
  if (version === "loading") return <div aria-busy="true"><Empty>{t("examReview.loading")}</Empty></div>;
  if (version === "v2") return <StudentProfileV2 />;
  return <StudentProfileV1 />;
}

function StudentProfileV1() {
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

  if (isLoading) return <div><TopBar title={t("studentProfile.title")} /><div style={{ padding: 28, color: "var(--text-500)" }}>{t("examReview.loading")}</div></div>;
  if (isError || !p) {
    return (
      <div>
        <TopBar title={t("studentProfile.title")} />
        <div style={{ padding: 28 }}><ErrorBox message={apiErrorMessage(error, t("studentProfile.loadError"))} /></div>
      </div>
    );
  }

  const o = p.overview;
  const tabs: { key: Tab; label: string; badge?: number | null }[] = [
    { key: "overview", label: t("studentProfile.tabOverview") },
    ...(exams ? [{ key: "exams" as const, label: t("studentProfile.tabExams"), badge: o.pending_reviews || null }] : []),
    ...(interactiveTab ? [{ key: "interactive" as const, label: t("studio.tabInteractive") }] : []),
    ...(activityTab ? [{ key: "activity" as const, label: t("studentProfile.tabActivity") }] : []),
    { key: "notes", label: t("studentProfile.tabNotes"), badge: p.notes_count || null },
  ];

  return (
    <div>
      <TopBar title={p.name} subtitle={t("studentProfile.subtitle")} />
      <div style={{ padding: 28 }}>
        <div style={{ display: "flex", gap: 10, marginBottom: 20, flexWrap: "wrap" }}>
          {canArea("students") && (
            <Link to="/students" className="btn-secondary" style={{ display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none" }}>
              <ArrowLeft size={13} className="flip-rtl" /> {t("studentProfile.backToStudents")}
            </Link>
          )}
          {exams && canArea("examReview") && (
            <WriteAction><Link to={`/exams/review/${p.user_id}`} className="btn-secondary" style={{ display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none" }}>
              <ClipboardCheck size={13} /> {t("studentProfile.reviewExams")}
            </Link></WriteAction>
          )}
        </div>

        {/* Identity header */}
        <div className="ce-card" style={{ padding: 20, marginBottom: 16, display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{
            width: 56, height: 56, borderRadius: 14, background: "linear-gradient(135deg, #1A5FA0, #0E3D75)",
            display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22, fontWeight: 700, color: "white",
          }}>{p.name?.[0] ?? "?"}</div>
          <div style={{ flex: 1, minWidth: 200 }}>
            <h2 style={{ fontSize: 18, fontWeight: 700, color: "var(--text-100)", fontFamily: "'Marion', Georgia, serif" }} dir="auto">{p.name}</h2>
            <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
              {p.track && <span className="badge badge-blue">{TRACK_LABEL[p.track]?.()}</span>}
              {(p.personal.academic_grade as string) && <span className="badge badge-dim">{p.personal.academic_grade as string}</span>}
              {p.status === "suspended" ? <span className="badge badge-red">{t("students.suspended")}</span>
                : p.status === "approved" ? <span className="badge badge-green">{t("students.approved")}</span>
                  : p.status === "rejected" ? <span className="badge badge-red">{t("studentActions.rejected")}</span>
                    : <span className="badge badge-amber">{t("students.pendingReview")}</span>}
            </div>
          </div>
          <div style={{ fontSize: 12, color: "var(--text-500)", textAlign: "end" }}>
            <div>{t("studentProfile.lastLogin")}: <span style={{ color: "var(--text-300)" }}>{formatDate(o.last_login)}</span></div>
            <div>{t("studentProfile.memberSince")}: <span style={{ color: "var(--text-300)" }}>{formatDate(p.account.date_joined, false)}</span></div>
          </div>
        </div>

        <StudentActions p={p} onAddNote={() => setTab("notes")} />

        {/* Headline numbers */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 12, marginBottom: 20 }}>
          <Stat label={t("studentProfile.enrolledCourses")} value={o.courses} />
          <Stat label={t("studentProfile.courseCompletion")} value={o.completion_pct === null ? "—" : `${Math.round(o.completion_pct)}%`} />
          {exams && <>
            <Stat label={t("studentProfile.avgExamGrade")} value={o.avg_exam_pct === null || o.avg_exam_pct === undefined ? "—" : `${Math.round(o.avg_exam_pct)}%`} />
            <Stat label={t("studentProfile.examsTaken")} value={o.exams_taken ?? "—"} />
            <Stat label={t("studentProfile.pendingReviews")} value={o.pending_reviews ?? "—"} />
          </>}
          <Stat label={t("studentProfile.activeDays30")} value={o.active_days_30 === null || o.active_days_30 === undefined ? "—" : `${o.active_days_30}/30`} />
        </div>

        <div role="tablist" style={{ display: "flex", gap: 4, borderBottom: "1px solid var(--border-dim)", marginBottom: 20, overflowX: "auto" }}>
          {tabs.map(({ key, label, badge }) => (
            <button
              key={key}
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              style={{
                padding: "10px 16px", fontSize: 13, fontWeight: 600, border: "none", background: "transparent", cursor: "pointer",
                fontFamily: "inherit", whiteSpace: "nowrap",
                color: tab === key ? "var(--text-100)" : "var(--text-500)",
                borderBottom: `2px solid ${tab === key ? "var(--gold-600)" : "transparent"}`, marginBottom: -1,
              }}
            >
              {label} {badge ? <span className="badge badge-gold" style={{ marginInlineStart: 6, padding: "1px 7px" }}>{badge}</span> : null}
            </button>
          ))}
        </div>

        {tab === "overview" && <OverviewTab p={p} exams={exams} />}
        {tab === "exams" && exams && <ExamsTab p={p} />}
        {tab === "interactive" && interactiveTab && <InteractiveResultsTab userId={p.user_id} />}
        {tab === "activity" && activityTab && <ActivityTab p={p} />}
        {tab === "notes" && <NotesTab p={p} />}
      </div>
    </div>
  );
}
