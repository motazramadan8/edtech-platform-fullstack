import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Check, CheckCircle2, Clock, MessageSquare, User, X } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { Pager } from "@/components/lib/Pagination";
import { Empty, ErrorBox } from "@/components/lib/ui";
import { usePage } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import {
  apiErrorMessage, useGetAttemptQuery, useGetStudentAttemptsQuery, useGradeAttemptMutation,
  type AnswerRecord, type AttemptDetail, type AttemptSummary,
} from "@/services/academicApi";
import { formatDate, pctBadge, reviewStatusBadge } from "@/lib/academic";
import { t } from "@/i18n";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { StudentExamReviewV2 } from "./v2/StudentExamReviewV2";
import { WriteAction } from "@/components/WriteAction";

const TYPE_LABEL: Record<string, () => string> = {
  MCQ: () => t("exams.multipleChoiceMcq"),
  MULTI_SELECT: () => t("exams.multiSelect"),
  TRUE_FALSE: () => t("exams.trueFalse"),
  SHORT_ANSWER: () => t("exams.shortAnswer"),
};

const OUTCOME: Record<AnswerRecord["outcome"], { cls: string; label: () => string }> = {
  correct: { cls: "badge-green", label: () => t("examReview.correct") },
  partial: { cls: "badge-amber", label: () => t("examReview.partial") },
  wrong: { cls: "badge-red", label: () => t("examReview.wrong") },
  pending: { cls: "badge-gold", label: () => t("examReview.needsMark") },
};

/* ── Attempt list (left) ─────────────────────────────────────────────── */
function AttemptList({ userId, selected, onSelect, onLoaded }: {
  userId: number; selected: number | null; onSelect: (id: number) => void; onLoaded: (rows: AttemptSummary[]) => void;
}) {
  const [status, setStatus] = useState("");
  const [page, setPage] = usePage(status);
  const { data, isLoading } = useGetStudentAttemptsQuery({ user: userId, page, status: status || undefined });
  useEffect(() => { if (data) onLoaded(data.results); }, [data, onLoaded]);

  return (
    <div className="ce-card" style={{ overflow: "hidden", alignSelf: "start" }}>
      <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-dim)", display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text-100)", flex: 1 }}>{t("examReview.submissions")}</span>
        <select className="ce-input" style={{ width: "auto", padding: "4px 8px", fontSize: 11 }} value={status}
          onChange={(e) => setStatus(e.target.value)} aria-label={t("examReview.filter")}>
          <option value="">{t("examReview.all")}</option>
          <option value="PENDING">{t("examReview.statusPending")}</option>
          <option value="REVIEWED">{t("examReview.statusReviewed")}</option>
          <option value="AUTO">{t("examReview.statusAuto")}</option>
        </select>
      </div>
      {isLoading ? (
        <div style={{ padding: 24, fontSize: 12, color: "var(--text-500)", textAlign: "center" }}>{t("examReview.loading")}</div>
      ) : !data?.results.length ? (
        <div style={{ padding: 24, fontSize: 12, color: "var(--text-500)", textAlign: "center" }}>{t("examReview.noAttempts")}</div>
      ) : data.results.map((a) => (
        <button
          key={a.id}
          onClick={() => onSelect(a.id)}
          aria-current={selected === a.id ? "true" : undefined}
          style={{
            display: "block", width: "100%", textAlign: "start", padding: "12px 16px", cursor: "pointer",
            border: "none", borderBottom: "1px solid var(--border-dim)", fontFamily: "inherit",
            borderInlineStart: `3px solid ${selected === a.id ? "var(--gold-600)" : "transparent"}`,
            background: selected === a.id ? "var(--navy-700)" : "transparent",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "space-between" }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-100)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {a.assessment_title}
            </span>
            {pctBadge(a.grade_pct)}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
            {reviewStatusBadge(a.review_status)}
            {a.submitted_late && <span className="badge badge-red" title={t(a.late_reason === "no_start" ? "examReview.lateNoStart" : "examReview.lateHint")}>{t("examReview.late")}</span>}
            <span style={{ fontSize: 11, color: "var(--text-500)" }}>{formatDate(a.submitted_at)}</span>
          </div>
        </button>
      ))}
      {data && <Pager page={data.page ?? page} total={data.count} onChange={setPage} label={t("examReview.submissionsLabel")} />}
    </div>
  );
}

/* ── One question ───────────────────────────────────────────────────── */
interface Draft { marks: string; feedback: string }

function AnswerCard({ index, record, draft, onChange, editable }: {
  index: number; record: AnswerRecord; draft: Draft; onChange: (d: Draft) => void; editable: boolean;
}) {
  const max = Number(record.marks);
  const value = draft.marks === "" ? NaN : Number(draft.marks);
  const invalid = draft.marks !== "" && (Number.isNaN(value) || value < 0 || value > max);
  const usesChoices = record.choices.length > 0;
  const outcome = OUTCOME[record.outcome];

  return (
    <div className="ce-card" style={{ padding: 18, marginBottom: 12, borderColor: record.needs_review ? "rgba(201,144,32,0.45)" : undefined }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10, marginBottom: 12 }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-500)", paddingTop: 2 }}>Q{index + 1}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ fontSize: 14, color: "var(--text-100)", lineHeight: 1.6, whiteSpace: "pre-wrap" }} dir="auto">{record.text}</p>
          <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
            <span className="badge badge-dim">{TYPE_LABEL[record.type]?.() ?? record.type}</span>
            <span className={`badge ${outcome.cls}`}>{outcome.label()}</span>
            {record.auto_marks_awarded !== null && (
              <span className="badge badge-dim">{t("examReview.autoMark", { marks: record.auto_marks_awarded, max: record.marks })}</span>
            )}
          </div>
        </div>
      </div>

      {usesChoices ? (
        <ul style={{ listStyle: "none", padding: 0, margin: "0 0 14px", display: "grid", gap: 6 }}>
          {record.choices.map((c) => {
            const chosen = record.selected_ids.includes(c.id);
            const correct = record.correct_ids.includes(c.id);
            const tone = correct ? "rgba(16,185,129," : chosen ? "rgba(239,68,68," : null;
            return (
              <li key={c.id} style={{
                display: "flex", alignItems: "center", gap: 8, padding: "7px 10px", borderRadius: 8, fontSize: 13,
                background: tone ? `${tone}0.08)` : "rgba(255,255,255,0.02)",
                border: `1px solid ${tone ? `${tone}0.3)` : "var(--border-dim)"}`,
                color: correct ? "#34D399" : chosen ? "#FCA5A5" : "var(--text-300)",
              }}>
                {correct ? <Check size={13} aria-hidden /> : chosen ? <X size={13} aria-hidden /> : <span style={{ width: 13 }} />}
                <span style={{ flex: 1 }} dir="auto">{c.text}</span>
                {chosen && <span className="badge badge-dim" style={{ fontSize: 10 }}>{t("examReview.studentChoice")}</span>}
                {correct && <span className="sr-only">{t("examReview.correctAnswer")}</span>}
              </li>
            );
          })}
          {record.selected_ids.length === 0 && (
            <li style={{ fontSize: 12, color: "var(--text-500)", fontStyle: "italic" }}>{t("examReview.noAnswer")}</li>
          )}
        </ul>
      ) : (
        <div style={{
          padding: "12px 14px", borderRadius: 10, marginBottom: 14, fontSize: 14, lineHeight: 1.7, whiteSpace: "pre-wrap",
          background: "var(--navy-950)", border: "1px solid var(--border-dim)",
          color: record.text_answer ? "var(--text-100)" : "var(--text-500)", fontStyle: record.text_answer ? "normal" : "italic",
        }} dir="auto">
          {record.text_answer || t("examReview.noAnswer")}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(140px, 200px) 1fr", gap: 12, alignItems: "start" }}>
        <div>
          <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--text-500)", marginBottom: 6 }}>
            {t("examReview.marksOutOf", { max: record.marks })}
          </label>
          <div style={{ display: "flex", gap: 6 }}>
            <input
              className="ce-input"
              type="number" inputMode="decimal" min={0} max={max} step="0.25"
              value={draft.marks}
              disabled={!editable}
              aria-invalid={invalid}
              placeholder={record.needs_review ? "—" : undefined}
              onChange={(e) => onChange({ ...draft, marks: e.target.value })}
              style={{ width: 80 }}
            />
            {editable && (
              <>
                <WriteAction><button type="button" className="btn-secondary" style={{ padding: "4px 8px", fontSize: 11 }}
                  onClick={() => onChange({ ...draft, marks: "0" })} title={t("examReview.zero")}>0</button></WriteAction>
                <WriteAction><button type="button" className="btn-secondary" style={{ padding: "4px 8px", fontSize: 11 }}
                  onClick={() => onChange({ ...draft, marks: String(max) })} title={t("examReview.fullMarks")}>{t("examReview.full")}</button></WriteAction>
              </>
            )}
          </div>
          {invalid && <p role="alert" style={{ fontSize: 11, color: "#FCA5A5", marginTop: 4 }}>{t("examReview.marksRange", { max: record.marks })}</p>}
        </div>
        <div>
          <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--text-500)", marginBottom: 6 }}>
            {t("examReview.commentForQuestion")}
          </label>
          <textarea
            className="ce-input"
            rows={2}
            value={draft.feedback}
            disabled={!editable}
            maxLength={5000}
            onChange={(e) => onChange({ ...draft, feedback: e.target.value })}
            placeholder={editable ? t("examReview.commentPlaceholder") : ""}
            style={{ resize: "vertical", minHeight: 38 }}
            dir="auto"
          />
        </div>
      </div>
    </div>
  );
}

/* ── Attempt grader (right) ─────────────────────────────────────────── */
function initialDrafts(a: AttemptDetail): Record<number, Draft> {
  const out: Record<number, Draft> = {};
  for (const r of a.records) {
    out[r.id] = {
      marks: r.teacher_marks ?? (r.needs_review ? "" : r.marks_awarded),
      feedback: r.feedback ?? "",
    };
  }
  return out;
}

function AttemptGrader({ attempt }: { attempt: AttemptDetail }) {
  const [drafts, setDrafts] = useState<Record<number, Draft>>(() => initialDrafts(attempt));
  const [feedback, setFeedback] = useState(attempt.teacher_feedback);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [grade, { isLoading }] = useGradeAttemptMutation();
  const editable = attempt.can_grade;

  const live = useMemo(() => {
    let earned = 0, total = 0, missing = 0, invalid = 0;
    for (const r of attempt.records) {
      const d = drafts[r.id];
      const max = Number(r.marks);
      total += max;
      if (!d || d.marks === "") { if (r.needs_review) missing += 1; continue; }
      const v = Number(d.marks);
      if (Number.isNaN(v) || v < 0 || v > max) { invalid += 1; continue; }
      earned += v;
    }
    return { earned, total, missing, invalid, pct: total ? Math.round((earned / total) * 1000) / 10 : 0 };
  }, [drafts, attempt.records]);

  async function submit(finalize: boolean) {
    setError(null); setSaved(null);
    if (live.invalid) { setError(t("examReview.fixInvalidMarks")); return; }
    if (finalize && live.missing) { setError(t("examReview.markAllFirst", { count: live.missing })); return; }
    const answers = attempt.records
      .filter((r) => {
        const d = drafts[r.id];
        if (!d || d.marks === "") return false;
        // only send what the teacher actually set / changed
        return r.teacher_marks !== null || d.feedback !== "" || r.needs_review || d.marks !== r.marks_awarded;
      })
      .map((r) => ({ question_id: r.id, marks_awarded: drafts[r.id].marks, feedback: drafts[r.id].feedback }));
    try {
      const updated = await grade({ id: attempt.id, answers, feedback, finalize }).unwrap();
      setDrafts(initialDrafts(updated));
      setFeedback(updated.teacher_feedback);
      setSaved(finalize ? t("examReview.finalized") : t("examReview.draftSaved"));
    } catch (err) {
      setError(apiErrorMessage(err, t("examReview.saveFailed")));
    }
  }

  return (
    <div>
      {/* Summary */}
      <div className="ce-card" style={{ padding: 18, marginBottom: 16 }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-100)" }}>{attempt.assessment_title}</h2>
            <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 6, flexWrap: "wrap", fontSize: 12, color: "var(--text-500)" }}>
              {reviewStatusBadge(attempt.review_status)}
              {attempt.submitted_late && <span className="badge badge-red" title={t(attempt.late_reason === "no_start" ? "examReview.lateNoStart" : "examReview.lateHint")}>{t("examReview.late")}</span>}
              {attempt.course_title && <span>{attempt.course_title}</span>}
              <span>{formatDate(attempt.submitted_at)}</span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><Clock size={12} /> {Math.round(attempt.duration_seconds / 60)} {t("examReview.minutes")}</span>
            </div>
            {attempt.review_status === "REVIEWED" && attempt.reviewed_by_name && (
              <p style={{ fontSize: 11, color: "var(--text-500)", marginTop: 6 }}>
                {t("examReview.reviewedBy", { name: attempt.reviewed_by_name, date: formatDate(attempt.reviewed_at) })}
              </p>
            )}
          </div>
          <div style={{ textAlign: "end" }}>
            <div style={{ fontSize: 26, fontWeight: 700, color: "var(--gold-500)", fontFamily: "'Marion', Georgia, serif" }}>
              {live.earned.toFixed(2).replace(/\.00$/, "")} / {live.total.toFixed(2).replace(/\.00$/, "")}
            </div>
            <div style={{ fontSize: 12, color: "var(--text-300)" }}>
              {live.pct}% {live.missing > 0 && <span style={{ color: "#FCD34D" }}>· {t("examReview.unmarkedCount", { count: live.missing })}</span>}
            </div>
          </div>
        </div>
        {attempt.late_reason === "no_start" && (
          <p style={{ fontSize: 12, color: "var(--text-500)", marginTop: 12 }}>{t("examReview.lateNoStart")}</p>
        )}
        {!editable && (
          <p style={{ fontSize: 12, color: "var(--text-500)", marginTop: 12 }}>{t("examReview.readOnly")}</p>
        )}
      </div>

      {attempt.records.map((r, i) => (
        <AnswerCard
          key={r.id}
          index={i}
          record={r}
          editable={editable}
          draft={drafts[r.id] ?? { marks: "", feedback: "" }}
          onChange={(d) => { setSaved(null); setDrafts((prev) => ({ ...prev, [r.id]: d })); }}
        />
      ))}

      {/* Overall feedback + actions */}
      <div className="ce-card" style={{ padding: 18, position: "sticky", bottom: 12, boxShadow: "0 -8px 24px rgba(0,0,0,0.35)" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, color: "var(--text-300)", marginBottom: 8 }}>
          <MessageSquare size={13} /> {t("examReview.overallFeedback")}
        </label>
        <textarea
          className="ce-input"
          rows={2}
          value={feedback}
          disabled={!editable}
          maxLength={5000}
          onChange={(e) => { setSaved(null); setFeedback(e.target.value); }}
          placeholder={editable ? t("examReview.overallPlaceholder") : ""}
          dir="auto"
          style={{ resize: "vertical" }}
        />
        <div style={{ marginTop: 12 }}><ErrorBox message={error} /></div>
        {saved && (
          <p role="status" style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#34D399", marginBottom: 10 }}>
            <CheckCircle2 size={14} /> {saved}
          </p>
        )}
        {editable && (
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
            <WriteAction><button className="btn-secondary" disabled={isLoading} onClick={() => submit(false)}>
              {t("examReview.saveDraft")}
            </button></WriteAction>
            <WriteAction><button className="btn-gold" disabled={isLoading || live.missing > 0 || live.invalid > 0} onClick={() => submit(true)}
              title={live.missing ? t("examReview.markAllFirst", { count: live.missing }) : undefined}>
              {isLoading ? t("examReview.saving") : attempt.review_status === "REVIEWED" ? t("examReview.updateGrade") : t("examReview.finalizeGrade")}
            </button></WriteAction>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Page ───────────────────────────────────────────────────────────── */
/**
 * The staff_ui_v2 switch (docs/design/redesign.md §3.2, §6.2): the redesigned screen for 'v2', the current one
 * otherwise. Until the server config answers, a loading line: never the current screen first and then the new one.
 */
export function StudentExamReviewPage() {
  const version = useStaffUiVersion();
  if (version === "loading") return <div aria-busy="true"><Empty>{t("examReview.loading")}</Empty></div>;
  if (version === "v2") return <StudentExamReviewV2 />;
  return <StudentExamReviewV1 />;
}

function StudentExamReviewV1() {
  const userId = Number(useParams().userId);
  const [params, setParams] = useSearchParams();
  const selected = params.get("attempt") ? Number(params.get("attempt")) : null;
  const { canArea } = usePermissions();
  const select = useCallback((id: number) => setParams((prev) => {   // keep ?page= of the attempts list
    const next = new URLSearchParams(prev);
    next.set("attempt", String(id));
    return next;
  }, { replace: true }), [setParams]);

  // Default selection: the first attempt still waiting for a grade, else the most recent one.
  const onLoaded = useMemo(() => (rows: AttemptSummary[]) => {
    if (selected || !rows.length) return;
    const first = rows.find((r) => r.review_status === "PENDING") ?? rows[0];
    select(first.id);
  }, [selected, select]);

  const { data: attempt, isFetching, isError, error } = useGetAttemptQuery(selected!, { skip: !selected });
  const studentName = attempt?.student.name;

  return (
    <div>
      <TopBar title={studentName ?? t("examReview.studentExams")} subtitle={t("examReview.gradeSubtitle")} />
      <div style={{ padding: 28 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20, flexWrap: "wrap" }}>
          <Link to="/exams/review" className="btn-secondary" style={{ display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none" }}>
            <ArrowLeft size={13} className="flip-rtl" /> {t("examReview.backToStudents")}
          </Link>
          {canArea("studentProfile") && (
            <Link to={`/students/${userId}/profile`} className="btn-secondary" style={{ display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none" }}>
              <User size={13} /> {t("examReview.openProfile")}
            </Link>
          )}
        </div>

        <div className="review-grid" style={{ display: "grid", gridTemplateColumns: "minmax(240px, 320px) minmax(0, 1fr)", gap: 20 }}>
          <AttemptList userId={userId} selected={selected} onSelect={select} onLoaded={onLoaded} />
          <div style={{ minWidth: 0 }}>
            {!selected ? (
              <div className="ce-card" style={{ padding: 40, textAlign: "center", color: "var(--text-500)", fontSize: 13 }}>{t("examReview.selectAttempt")}</div>
            ) : isError ? (
              <ErrorBox message={apiErrorMessage(error, t("examReview.loadError"))} />
            ) : !attempt || (isFetching && attempt.id !== selected) ? (
              <div className="ce-card" style={{ padding: 40, textAlign: "center", color: "var(--text-500)", fontSize: 13 }}>{t("examReview.loading")}</div>
            ) : (
              // key: fresh local drafts per attempt
              <AttemptGrader key={attempt.id} attempt={attempt} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
