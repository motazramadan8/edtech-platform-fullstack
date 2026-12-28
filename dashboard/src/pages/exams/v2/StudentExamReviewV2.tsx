/**
 * The redesigned grading screen (/exams/review/:userId, docs/design/redesign.md §3.2 row 4), shown for
 * staff_ui_v2 = 'v2' only (StudentExamReviewPage picks it): the student's submissions on one side, the selected
 * attempt's answers with marks and comments on the other.
 *
 * Presentation only. The same three calls as the current screen (getStudentAttempts, getAttempt, gradeAttempt),
 * the same default selection (?attempt=, else the first attempt waiting for a grade, else the latest), the same
 * validation (0..max per question, every pending question marked before finalising), the same payload (only the
 * marks and comments the teacher set or changed), and the same gate: the server's can_grade, read-only otherwise.
 * The profile link stays behind the studentProfile area. Timing is shown as today: the attempt's duration.
 *
 * Demo feedback F: the list is titled with the student's name and says what it holds; its filter is needs grading /
 * graded / all (server-side, the list is paginated; "graded" is the server's status=GRADED), starting on needs
 * grading when anything waits, else all; the score reads "x of y · n questions not graded yet", provisional until done.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowRight, Check, Clock, User, X } from "lucide-react";
import { t } from "@/i18n";
import { formatDate } from "@/lib/academic";
import { usePage } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { StaffSurface } from "@/components/StaffSurface";
import { btnClass, FOCUS } from "@/components/kit/styles";
import { Alert, Btn, Card, Chip, Field, Input, Muted, StaffTopBar, Status, Tabs, Textarea, TablePager, type ChipTone, type TabItem } from "@/components/kit/ui";
import {
  apiErrorMessage, useGetAttemptQuery, useGetStudentAttemptsQuery, useGradeAttemptMutation,
  type AnswerRecord, type AttemptDetail, type AttemptSummary,
} from "@/services/academicApi";
import { LateChip, PctChip, ReviewStatusChip } from "./chips";
import { WriteAction } from "@/components/WriteAction";
import { SpeakingAnswerSummary } from "@/pages/speaking/SpeakingAnswerSummary";
import { useSpeakingEnabled } from "@/pages/speaking/useSpeakingEnabled";
import { isSpeakingAnswer } from "@/pages/speaking/reviewData";

const TYPE_LABEL: Record<string, () => string> = {
  MCQ: () => t("exams.multipleChoiceMcq"),
  MULTI_SELECT: () => t("exams.multiSelect"),
  TRUE_FALSE: () => t("exams.trueFalse"),
  SHORT_ANSWER: () => t("exams.shortAnswer"),
  SPEAKING: () => t("questionBankV2.type.SPEAKING"),
};

const OUTCOME: Record<AnswerRecord["outcome"], { tone: ChipTone; label: () => string }> = {
  correct: { tone: "good", label: () => t("examReview.correct") },
  partial: { tone: "warn", label: () => t("examReview.partial") },
  wrong: { tone: "bad", label: () => t("examReview.wrong") },
  pending: { tone: "accent", label: () => t("examReview.needsMark") },
};

/* ── Submissions (one side) ─────────────────────────────────────────── */
/** The list filter (demo feedback F). "graded" = auto-graded or reviewed by a teacher (the server's GRADED). */
type AttemptFilter = "pending" | "graded" | "all";
const FILTER_STATUS: Record<AttemptFilter, string | undefined> = { pending: "PENDING", graded: "GRADED", all: undefined };
const FILTER_EMPTY: Record<AttemptFilter, () => string> = {
  pending: () => t("examReview.noPendingAttempts"),
  graded: () => t("examReview.noGradedAttempts"),
  all: () => t("examReview.noAttempts"),
};

function AttemptList({ userId, studentName, selected, onSelect, onLoaded }: {
  userId: number; studentName: string | undefined; selected: number | null; onSelect: (id: number) => void;
  onLoaded: (rows: AttemptSummary[]) => void;
}) {
  // Until the teacher picks a filter: "needs grading" when anything waits for a grade, else "all". The probe is the
  // first page of the pending filter, so it is the same request (and cache entry) as that list.
  const [chosen, setChosen] = useState<AttemptFilter | null>(null);
  const probe = useGetStudentAttemptsQuery({ user: userId, page: 1, status: FILTER_STATUS.pending });
  const pendingCount = probe.data?.count;
  const filter: AttemptFilter | null = chosen ?? (pendingCount === undefined ? null : pendingCount > 0 ? "pending" : "all");
  // keyed on the teacher's own pick: resolving the default filter on load must not drop a linked ?page=
  const [page, setPage] = usePage(chosen ?? "");
  const { data, isLoading } = useGetStudentAttemptsQuery(
    { user: userId, page, status: filter ? FILTER_STATUS[filter] : undefined }, { skip: filter === null });
  useEffect(() => { if (data && filter) onLoaded(data.results); }, [data, filter, onLoaded]);

  const tabs: TabItem<AttemptFilter>[] = [
    { id: "pending", label: t("examReview.filterNeedsGrading"), count: pendingCount },
    { id: "graded", label: t("examReview.filterGraded") },
    { id: "all", label: t("examReview.filterAll") },
  ];

  return (
    <div className="self-start lg:sticky lg:top-20" data-attempt-list>
      <Card className="flex flex-col overflow-hidden">
        <div className="flex flex-col gap-2.5 border-b border-ui-line px-3 py-3">
          <div className="flex flex-col gap-1">
            <h2 dir="auto" className="m-0 font-ui-display text-sm font-semibold text-ui-ink">
              {studentName ? t("examReview.allSubmissionsBy", { name: studentName }) : t("examReview.submissions")}
            </h2>
            <p className="m-0 text-xs leading-relaxed text-ui-ink-muted">{t("examReview.submissionsHint")}</p>
          </div>
          {filter && <Tabs tabs={tabs} value={filter} onChange={setChosen} label={t("examReview.filter")} className="self-start" />}
        </div>
        {!filter || isLoading ? <Muted className="p-6 text-center">{t("examReview.loading")}</Muted>
          : !data?.results.length ? <Muted className="p-6 text-center">{FILTER_EMPTY[filter]()}</Muted>
          : (
            <ul className="m-0 flex max-h-[65vh] list-none flex-col overflow-auto p-0">
              {data.results.map((a) => (
                <li key={a.id} className="border-b border-ui-line last:border-b-0">
                  <button type="button" onClick={() => onSelect(a.id)} aria-current={selected === a.id ? "true" : undefined} data-attempt={a.id}
                    className={cn("flex w-full cursor-pointer flex-col gap-1.5 border-0 border-s-[3px] px-4 py-3 text-start", FOCUS,
                      selected === a.id ? "border-ui-primary-ink bg-ui-tint-primary" : "border-transparent bg-transparent hover:bg-ui-sunken")}>
                    <span className="flex items-center justify-between gap-2">
                      <span dir="auto" className="line-clamp-2 min-w-0 break-words text-[13.5px] font-semibold leading-snug text-ui-ink">{a.assessment_title}</span>
                      <PctChip pct={a.grade_pct} />
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <ReviewStatusChip status={a.review_status} />
                      <LateChip late={a.submitted_late} reason={a.late_reason} />
                      <span className="text-xs text-ui-ink-muted">{formatDate(a.submitted_at)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        {filter && data && <div className="border-t border-ui-line px-3"><TablePager page={data.page ?? page} total={data.count} onChange={setPage} /></div>}
      </Card>
    </div>
  );
}

/* ── One answer ─────────────────────────────────────────────────────── */
interface Draft { marks: string; feedback: string }

function AnswerCard({ index, record, draft, onChange, editable, userId, attemptId }: {
  index: number; record: AnswerRecord; draft: Draft; onChange: (d: Draft) => void; editable: boolean; userId: number; attemptId: number;
}) {
  const speaking = useSpeakingEnabled() && isSpeakingAnswer(record.speaking) ? record.speaking : null;
  const max = Number(record.marks);
  const value = draft.marks === "" ? NaN : Number(draft.marks);
  const invalid = draft.marks !== "" && (Number.isNaN(value) || value < 0 || value > max);
  const outcome = OUTCOME[record.outcome];

  return (
    <Card className={cn("flex flex-col gap-4 p-5", record.needs_review && "border-ui-warn")}>
      <div className="flex items-start gap-3" data-answer={record.id}>
        <span className="pt-0.5 text-xs font-bold text-ui-ink-muted">Q{index + 1}</span>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p dir="auto" className="m-0 whitespace-pre-wrap text-[15px] leading-relaxed text-ui-ink">{record.text}</p>
          <div className="flex flex-wrap gap-1.5">
            <Chip>{TYPE_LABEL[record.type]?.() ?? record.type}</Chip>
            <Chip tone={outcome.tone} dot>{outcome.label()}</Chip>
            {record.auto_marks_awarded !== null && <Chip>{t("examReview.autoMark", { marks: record.auto_marks_awarded, max: record.marks })}</Chip>}
          </div>
        </div>
      </div>

      {speaking ? <SpeakingAnswerSummary review={speaking} userId={userId} attemptId={attemptId} questionId={record.id} /> : record.choices.length > 0 ? (
        <ul className="m-0 grid list-none gap-1.5 p-0">
          {record.choices.map((c) => {
            const chosen = record.selected_ids.includes(c.id);
            const correct = record.correct_ids.includes(c.id);
            return (
              <li key={c.id} className={cn("flex items-center gap-2 rounded-xl border px-3 py-2 text-[13.5px]",
                correct ? "border-ui-good bg-ui-good-bg text-ui-good" : chosen ? "border-ui-bad bg-ui-bad-bg text-ui-bad" : "border-ui-line text-ui-ink-soft")}>
                {correct ? <Check size={14} aria-hidden="true" /> : chosen ? <X size={14} aria-hidden="true" /> : <span className="w-3.5" />}
                <span dir="auto" className="flex-1">{c.text}</span>
                {chosen && <Chip>{t("examReview.studentChoice")}</Chip>}
                {correct && <span className="sr-only">{t("examReview.correctAnswer")}</span>}
              </li>
            );
          })}
          {record.selected_ids.length === 0 && <li className="text-[13px] italic text-ui-ink-muted">{t("examReview.noAnswer")}</li>}
        </ul>
      ) : (
        <div dir="auto" className={cn("whitespace-pre-wrap rounded-xl border border-ui-line bg-ui-sunken px-3.5 py-3 text-[15px] leading-7",
          record.text_answer ? "text-ui-ink" : "italic text-ui-ink-muted")}>
          {record.text_answer || t("examReview.noAnswer")}
        </div>
      )}

      <div className="grid items-start gap-3 xl:grid-cols-[minmax(160px,220px)_1fr]">
        <Field label={t("examReview.marksOutOf", { max: record.marks })} error={invalid ? t("examReview.marksRange", { max: record.marks }) : null}>
          <div className="flex gap-1.5">
            <Input type="number" inputMode="decimal" min={0} max={max} step="0.25" value={draft.marks} disabled={!editable}
              aria-invalid={invalid} placeholder={record.needs_review ? "—" : undefined} className="w-24"
              onChange={(e) => onChange({ ...draft, marks: e.target.value })} />
            {editable && (
              <>
                <WriteAction><Btn size="sm" className="h-10" onClick={() => onChange({ ...draft, marks: "0" })} title={t("examReview.zero")}>0</Btn></WriteAction>
                <WriteAction><Btn size="sm" className="h-10" onClick={() => onChange({ ...draft, marks: String(max) })} title={t("examReview.fullMarks")}>{t("examReview.full")}</Btn></WriteAction>
              </>
            )}
          </div>
        </Field>
        <Field label={t("examReview.commentForQuestion")}>
          <Textarea rows={2} dir="auto" value={draft.feedback} disabled={!editable} maxLength={5000}
            onChange={(e) => onChange({ ...draft, feedback: e.target.value })} placeholder={editable ? t("examReview.commentPlaceholder") : ""} />
        </Field>
      </div>
    </Card>
  );
}

/* ── The grader (other side) ────────────────────────────────────────── */
function initialDrafts(a: AttemptDetail): Record<number, Draft> {
  const out: Record<number, Draft> = {};
  for (const r of a.records) {
    out[r.id] = { marks: r.teacher_marks ?? (r.needs_review ? "" : r.marks_awarded), feedback: r.feedback ?? "" };
  }
  return out;
}

const trim = (n: number) => n.toFixed(2).replace(/\.00$/, "");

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
        // only send what the teacher actually set / changed (as the current screen)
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
    <div className="flex flex-col gap-3" data-grader>
      <Card className="flex flex-wrap items-start justify-between gap-3 p-5">
        <div className="flex min-w-0 flex-col gap-2">
          <h2 dir="auto" className="m-0 font-ui-display text-lg font-bold text-ui-ink">{attempt.assessment_title}</h2>
          <div className="flex flex-wrap items-center gap-2.5 text-[13px] text-ui-ink-muted">
            <ReviewStatusChip status={attempt.review_status} />
            <LateChip late={attempt.submitted_late} reason={attempt.late_reason} />
            {attempt.course_title && <span dir="auto">{attempt.course_title}</span>}
            <span>{formatDate(attempt.submitted_at)}</span>
            <span className="inline-flex items-center gap-1"><Clock size={13} aria-hidden="true" /> {Math.round(attempt.duration_seconds / 60)} {t("examReview.minutes")}</span>
          </div>
          {attempt.review_status === "REVIEWED" && attempt.reviewed_by_name && (
            <Muted>{t("examReview.reviewedBy", { name: attempt.reviewed_by_name, date: formatDate(attempt.reviewed_at) })}</Muted>
          )}
          {attempt.late_reason === "no_start" && <Muted>{t("examReview.lateNoStart")}</Muted>}
          {!editable && <Muted>{t("examReview.readOnly")}</Muted>}
        </div>
        {/* The score box explains itself (demo feedback F): "3 of 10 · 2 questions not graded yet", provisional until done. */}
        <div className="flex max-w-64 flex-col items-end gap-0.5 text-end" data-live-score title={t("examReview.scoreExplain")}>
          <span className="text-xs font-semibold text-ui-ink-muted">{t("examReview.scoreLabel")}</span>
          <div className="font-ui-display text-[28px] font-bold tabular-nums text-ui-primary-ink" data-score-text>
            {t("examReview.scoreOf", { score: trim(live.earned), max: trim(live.total) })}
          </div>
          <div className="text-[13px] text-ui-ink-soft" data-score-line>
            {live.pct}%{live.missing > 0 && <span className="text-ui-warn"> · {t("examReview.questionsUngraded", { count: live.missing })}</span>}
          </div>
          {live.missing > 0 && <span className="text-xs text-ui-ink-muted" data-score-provisional>{t("examReview.scoreProvisional")}</span>}
        </div>
      </Card>

      {attempt.records.map((r, i) => (
        <AnswerCard key={r.id} index={i} record={r} editable={editable} userId={attempt.student.user_id} attemptId={attempt.id} draft={drafts[r.id] ?? { marks: "", feedback: "" }}
          onChange={(d) => { setSaved(null); setDrafts((prev) => ({ ...prev, [r.id]: d })); }} />
      ))}

      <Card className="sticky bottom-3 flex flex-col gap-3 p-5 shadow-lg">
        <Field label={t("examReview.overallFeedback")}>
          <Textarea rows={2} dir="auto" value={feedback} disabled={!editable} maxLength={5000}
            onChange={(e) => { setSaved(null); setFeedback(e.target.value); }} placeholder={editable ? t("examReview.overallPlaceholder") : ""} />
        </Field>
        <Alert message={error} />
        <Status>{saved}</Status>
        {editable && (
          <div className="flex flex-wrap justify-end gap-2.5">
            <WriteAction><Btn disabled={isLoading} onClick={() => submit(false)}>{t("examReview.saveDraft")}</Btn></WriteAction>
            <WriteAction><Btn tone="primary" disabled={isLoading || live.missing > 0 || live.invalid > 0} onClick={() => submit(true)}
              title={live.missing ? t("examReview.markAllFirst", { count: live.missing }) : undefined}>
              {isLoading ? t("examReview.saving") : attempt.review_status === "REVIEWED" ? t("examReview.updateGrade") : t("examReview.finalizeGrade")}
            </Btn></WriteAction>
          </div>
        )}
      </Card>
    </div>
  );
}

/* ── Page ───────────────────────────────────────────────────────────── */
export function StudentExamReviewV2() {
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

  const back = (
    <Link to="/exams/review" aria-label={t("examReview.backToStudents")} title={t("examReview.backToStudents")}
      className={cn("grid size-9 shrink-0 place-items-center rounded-lg border border-ui-line-strong text-ui-ink-soft hover:bg-ui-sunken", FOCUS)}>
      <ArrowRight size={16} aria-hidden="true" className="ltr:rotate-180" />
    </Link>
  );

  return (
    <StaffSurface className="flex flex-1 flex-col">
      <div data-staff-ui="v2" data-screen="student-exam-review-v2" className="flex flex-1 flex-col">
        <StaffTopBar back={back} title={attempt?.student.name ?? t("examReview.studentExams")} eyebrow={t("examReview.gradeSubtitle")}
          actions={canArea("studentProfile") ? (
            <Link to={`/students/${userId}/profile`} className={btnClass("quiet", "sm")}><User size={15} aria-hidden="true" /> {t("examReview.openProfile")}</Link>
          ) : undefined} />
        <div className="grid items-start gap-5 px-7 py-6 lg:grid-cols-[minmax(240px,320px)_minmax(0,1fr)]">
          <AttemptList userId={userId} studentName={attempt?.student.name} selected={selected} onSelect={select} onLoaded={onLoaded} />
          <div className="min-w-0">
            {!selected ? (
              <Card className="p-10 text-center"><Muted>{t("examReview.selectAttempt")}</Muted></Card>
            ) : isError ? (
              <Alert message={apiErrorMessage(error, t("examReview.loadError"))} />
            ) : !attempt || (isFetching && attempt.id !== selected) ? (
              <Card className="p-10 text-center"><Muted>{t("examReview.loading")}</Muted></Card>
            ) : (
              // key: fresh local drafts per attempt
              <AttemptGrader key={attempt.id} attempt={attempt} />
            )}
          </div>
        </div>
      </div>
    </StaffSurface>
  );
}
