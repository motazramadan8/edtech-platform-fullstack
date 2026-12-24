/**
 * Review a Speaking attempt (screen 59, staff_ui_v2): the recording with its reference text (words the reviewer
 * did not hear clearly in red), the word errors, the short Arabic evaluation the student sees, the AI's points
 * per criterion, and the teacher's override (points per criterion and a note under the AI text).
 *
 * The data is the SPEAKING answer's `speaking` object inside the attempt the grading screen already loads
 * (getAttempt: status, audio_url, transcript, word_errors, points, max_points, evaluation, override_points); the
 * override is saved through the grade call (criteria_points). The page sits behind the signed feature `ai_speaking`.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowRight, CheckCircle2, Mic, Pause, Play, Sparkles } from "lucide-react";
import { Navigate } from "react-router-dom";
import { t } from "@/i18n";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { cn } from "@/lib/utils";
import { StaffSurface } from "@/components/StaffSurface";
import { Alert, Btn, Card, Chip, Field, Muted, StaffTopBar, Status, Textarea } from "@/components/kit/ui";
import { FOCUS, btnClass } from "@/components/kit/styles";
import { Meter } from "@/components/kit/list";
import { WriteAction } from "@/components/WriteAction";
import { apiErrorMessage, useGetAttemptQuery, useGetReviewStudentsQuery, useGradeAttemptMutation, type AnswerRecord, type AttemptDetail } from "@/services/academicApi";
import { CRITERIA, type SpeakingAttemptRow, type SpeakingDecision, type SpeakingReview } from "@/services/speakingApi";
import { errorTypeKey, hasRecording, isSpeakingAnswer, pointOf, pointsText, pointsTotal } from "./reviewData";
import { useSpeakingEnabled } from "./useSpeakingEnabled";

type Nums = Record<(typeof CRITERIA)[number], number>;
const sum = (p: Nums) => CRITERIA.reduce((n, c) => n + p[c], 0);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const WORD_RE = /[^\p{L}\p{N}']/gu;
const norm = (w: string) => w.replace(WORD_RE, "").toLowerCase();

function Title({ icon, children }: { icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5">
      {icon && <span aria-hidden="true" className="text-ui-primary-ink">{icon}</span>}
      <h2 className="m-0 font-ui-display text-[15px] font-bold text-ui-ink">{children}</h2>
    </div>
  );
}

/** Bars stand for the recording (no audio analysis: a fixed, even shape), filled as it plays. */
const BARS = Array.from({ length: 64 }, (_, i) => 6 + Math.round(18 * Math.abs(Math.sin(i * 0.7) * Math.cos(i * 0.23)) + 8 * Math.abs(Math.sin(i * 1.9))));

function Player({ url, fallbackSeconds }: { url: string | undefined; fallbackSeconds?: number }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const [metaLength, setLength] = useState(0);
  // the file's own length; a recording whose header has none (a browser-made file reads Infinity) uses the service's duration_seconds
  const length = metaLength || (fallbackSeconds && Number.isFinite(fallbackSeconds) ? fallbackSeconds : 0);
  const done = length ? Math.min(1, now / length) : 0;
  useEffect(() => () => audio.current?.pause(), []);
  if (!url) return <Muted>{t("aiSpeaking.noRecording")}</Muted>;
  return (
    <div className="flex items-center gap-3.5" data-player>
      <audio ref={audio} src={url} preload="metadata" onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => { if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) setLength(e.currentTarget.duration); }}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); setNow(0); }} />
      <button type="button" aria-label={playing ? t("aiSpeaking.pause") : t("aiSpeaking.play")}
        onClick={() => { const a = audio.current; if (a) { if (a.paused) void a.play(); else a.pause(); } }}
        className={cn("grid size-11 shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-ui-primary text-ui-on-primary hover:opacity-90", FOCUS)}>
        {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
      </button>
      <div dir="ltr" aria-hidden="true" className="flex h-11 min-w-0 flex-1 items-center gap-[3px]">
        {BARS.map((h, i) => (
          <span key={i} style={{ height: h }} className={cn("w-[3px] shrink-0 rounded-sm", i / BARS.length < done ? "bg-ui-primary" : "bg-ui-line-strong")} />
        ))}
      </div>
      <bdi dir="ltr" className="text-[12.5px] font-medium tabular-nums text-ui-ink-muted">{clock(now)} / {clock(length)}</bdi>
    </div>
  );
}

function ScoreRow({ label, value, max }: { label: string; value: number; max: number }) {
  return (
    <div className="grid min-h-9 grid-cols-[110px_minmax(0,1fr)_48px] items-center gap-x-3.5">
      <span className="text-[13.5px] text-ui-ink-soft">{label}</span>
      <Meter pct={max ? (value / max) * 100 : 0} label={label} className="h-2" />
      <bdi dir="ltr" className="text-end text-[13.5px] font-semibold tabular-nums text-ui-ink">{pointsText(value)}/{pointsText(max)}</bdi>
    </div>
  );
}

/**
 * The staff_ui_v2 switch (docs/design/redesign.md §6.2). The Speaking screens exist in the redesign only: a client
 * still on the current screens has no entry to them, and a typed address goes back to the overview.
 */
export function SpeakingReviewPage() {
  const version = useStaffUiVersion();
  if (version === "loading") return null;
  if (version !== "v2") return <Navigate to="/" replace />;
  return <SpeakingReviewBody />;
}

function SpeakingReviewBody() {
  const { userId, recordId } = useParams();
  const enabled = useSpeakingEnabled();
  const [params] = useSearchParams();
  const attemptId = Number(params.get("attempt"));
  const { data: attempt, isError, error } = useGetAttemptQuery(attemptId, { skip: !attemptId || !enabled });
  const index = attempt ? attempt.records.findIndex((r) => String(r.id) === recordId) : -1;
  const record = index >= 0 ? attempt?.records[index] : undefined;
  const back = (
    <Link to={`/exams/review/${userId}?attempt=${attemptId}`} aria-label={t("aiSpeaking.backToAttempt")} title={t("aiSpeaking.backToAttempt")}
      className={cn("grid size-10 shrink-0 place-items-center rounded-xl border border-ui-line-strong bg-ui-card text-ui-ink-soft hover:bg-ui-sunken", FOCUS)}>
      <ArrowRight size={16} aria-hidden="true" className="ltr:rotate-180" />
    </Link>
  );
  const review = record?.speaking;
  // السابق: the previous question of this attempt (a Speaking one opens its review, any other the grading screen). الطالب اللي بعده: the next student still waiting for a grade.
  const prev = index > 0 ? attempt?.records[index - 1] : undefined;
  const prevTo = prev ? (isSpeakingAnswer(prev.speaking) ? `/exams/review/${userId}/speaking/${prev.id}?attempt=${attemptId}` : `/exams/review/${userId}?attempt=${attemptId}`) : undefined;
  const { data: waiting } = useGetReviewStudentsQuery({ page: 1, status: "pending" }, { skip: !attempt || !enabled });
  const nextStudent = waiting?.results.find((s) => s.user_id !== Number(userId));
  const actions = record && review ? (
    <>
      {prevTo
        ? <Link to={prevTo} className={btnClass("quiet", "md")}>{t("aiSpeaking.previous")}</Link>
        : <span aria-disabled="true" className={cn(btnClass("quiet", "md"), "pointer-events-none opacity-50")}>{t("aiSpeaking.previous")}</span>}
      {nextStudent && <Link to={`/exams/review/${nextStudent.user_id}`} className={btnClass("primary", "md")}>{t("aiSpeaking.nextStudent")}</Link>}
    </>
  ) : undefined;

  return (
    <StaffSurface className="flex flex-1 flex-col">
      <div data-staff-ui="v2" data-screen="speaking-review-v2" className="flex flex-1 flex-col">
        <StaffTopBar back={back} actions={actions} title={attempt?.student.name ?? t("aiSpeaking.reviewTitle")}
          eyebrow={attempt && record ? t("aiSpeaking.reviewEyebrow", { exam: attempt.assessment_title, n: index + 1, total: attempt.records.length }) : t("aiSpeaking.reviewTitle")} />
        <div className="flex flex-col gap-4 px-7 py-6">
          {isError ? <Alert message={apiErrorMessage(error, t("examReview.loadError"))} />
            : !attempt ? <Card className="p-10 text-center"><Muted>{t("examReview.loading")}</Muted></Card>
            : !record || !review ? <Card className="p-10 text-center"><Muted>{t("aiSpeaking.notSpeaking")}</Muted></Card>
            : !hasRecording(review) ? <NoRecording attempt={attempt} record={record} review={review} />
            : <ReviewBody key={record.id} attempt={attempt} record={record} review={review} />}
        </div>
      </div>
    </StaffSurface>
  );
}

/** The grade call that applies the teacher's decision; the attempt is refetched through the ExamReview tag, so the page redraws from the saved state. */
function useDecide(attempt: AttemptDetail, record: AnswerRecord) {
  const [grade, { isLoading }] = useGradeAttemptMutation();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  async function decide(choice: SpeakingDecision) {
    setError(null); setSaved(null);
    try {
      await grade({
        id: attempt.id, feedback: attempt.teacher_feedback, finalize: false,
        answers: [{ question_id: record.id, marks_awarded: "0", feedback: record.feedback ?? "", speaking_decision: choice }],
      }).unwrap();
      setSaved(t("aiSpeaking.decideApplied"));
    } catch (e) { setError(apiErrorMessage(e, t("aiSpeaking.failed"))); }
  }
  return { decide, isLoading, error, saved };
}

/** Header chips (attempt of N, minutes used) shared by the recorded and the no-recording views. */
function Chips({ review, ready, aiTotal, max }: { review: SpeakingReview; ready?: boolean; aiTotal?: number; max?: number }) {
  const pill = "inline-flex items-center rounded-lg bg-ui-sunken px-2.5 py-0.5 text-xs font-semibold text-ui-ink-soft";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Chip tone="primary"><Mic size={12} aria-hidden="true" /> {t("aiSpeaking.speaking")}</Chip>
      {review.attempt_no ? <span className={pill}>{review.max_attempts ? t("aiSpeaking.attemptOf", { n: review.attempt_no, total: review.max_attempts }) : t("aiSpeaking.attemptN", { n: review.attempt_no })}</span> : null}
      {ready && <span className={pill}>{t("aiSpeaking.aiScore", { score: `${pointsText(aiTotal ?? 0)}/${pointsText(max ?? 0)}` })}</span>}
      {review.minutes_used_seconds !== undefined && !(review.minutes_ran_out && review.minutes_used_seconds === 0) && <span className={pill}><bdi dir="ltr">{t("aiSpeaking.minutesUsed", { time: clock(review.minutes_used_seconds) })}</bdi></span>}
    </div>
  );
}

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(document.documentElement.lang === "en" ? "en-GB" : "ar-EG-u-nu-latn", { dateStyle: "medium", timeStyle: "short" });
};

/**
 * No recording: the student's minutes ran out at submit (or the question was skipped). With the setting "teacher decides"
 * the banner takes the decision; once decided (`decision`, and who/when when the backend sends them) the choice is shown
 * and can be switched. The other policies were applied automatically at submit: only the explanation is shown.
 */
function NoRecording({ attempt, record, review }: { attempt: AttemptDetail; record: AnswerRecord; review: SpeakingReview }) {
  const { decide, isLoading, error, saved } = useDecide(attempt, record);
  const canWrite = attempt.can_grade;
  const [changing, setChanging] = useState(false);
  const ranOut = review.minutes_ran_out || review.minutes_used_up;
  const by = review.decided_by_name || null;
  const stamp = by && review.decided_at ? t("aiSpeaking.decidedBy", { name: by, when: when(review.decided_at) })
    : review.decided_at ? t("aiSpeaking.decidedAt", { when: when(review.decided_at) }) : by ?? null;
  return (
    <>
      <Chips review={review} />
      <Alert message={error} />
      {review.decision && !changing ? (
        <div role="region" aria-label={t("aiSpeaking.decidedTitle")} data-decided={review.decision} className="flex flex-wrap items-start gap-3 rounded-2xl bg-ui-sunken px-5 py-[18px] text-ui-ink">
          <CheckCircle2 size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-ui-primary-ink" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 className="m-0 font-ui-display text-[15px] font-bold">{t("aiSpeaking.decidedTitle")}</h2>
            <p className="m-0 text-[13.5px] leading-[1.7]">{t(`aiSpeaking.decided.${review.decision}`)}{review.original_marks ? ` · ${t("aiSpeaking.decidedOriginal", { marks: Number(review.original_marks) })}` : ""}</p>
            {stamp && <span data-decided-by className="text-[12.5px] text-ui-ink-muted">{stamp}</span>}
            <Status>{saved}</Status>
          </div>
          {canWrite && review.policy === "teacher_decides" && <WriteAction><Btn tone="quiet" onClick={() => setChanging(true)}>{t("aiSpeaking.changeDecision")}</Btn></WriteAction>}
        </div>
      ) : ranOut && review.policy === "teacher_decides" ? (
        <DecideBanner name={attempt.student.name} disabled={!canWrite || isLoading} initial={review.decision} onApply={async (c) => { await decide(c); setChanging(false); }} />
      ) : (
        <div role="region" aria-label={t("aiSpeaking.decideTitle")} data-decision className="flex items-start gap-3 rounded-2xl bg-ui-warn-bg px-5 py-[18px] text-ui-warn">
          <AlertTriangle size={20} aria-hidden="true" className="mt-0.5 shrink-0" />
          <div className="flex flex-col gap-1">
            <h2 className="m-0 font-ui-display text-[15px] font-bold">{t("aiSpeaking.decideTitle")}</h2>
            <p className="m-0 text-[13.5px] leading-[1.7]">{review.policy ? t("aiSpeaking.usedUpPolicy", { policy: t(`aiSpeaking.policy.${review.policy}`) }) : t("aiSpeaking.notSpeaking")}</p>
          </div>
        </div>
      )}
      {review.attempts && review.attempts.length > 0 && <div className="max-w-[560px]"><AttemptsCard review={review} /></div>}
    </>
  );
}

function ReviewBody({ attempt, record, review }: { attempt: AttemptDetail; record: AnswerRecord; review: SpeakingReview }) {
  const [grade, { isLoading }] = useGradeAttemptMutation();
  const canWrite = attempt.can_grade;
  const ready = review.status === "ready";
  const ai = review.points ?? {};
  const maxPts = review.max_points ?? {};
  const start = review.override_points ?? ai;
  const [points, setPoints] = useState<Record<string, string>>(() => Object.fromEntries(CRITERIA.map((c) => [c, pointsText(pointOf(start, c))])));
  // what the backend has per criterion: an input left as shown keeps this exact value (the display is rounded to one decimal)
  const rawStart = Object.fromEntries(CRITERIA.map((c) => [c, String(pointOf(start, c))])) as Record<string, string>;
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const effective = (c: string) => (touched[c] ? points[c] : rawStart[c]);
  const [note, setNote] = useState(record.feedback ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const aiTotal = pointsTotal(ai);
  const max = pointsTotal(maxPts);
  const typed = Object.fromEntries(CRITERIA.map((c) => [c, points[c] === "" ? NaN : Number(effective(c))])) as Nums;
  const invalid = CRITERIA.some((c) => Number.isNaN(typed[c]) || typed[c] < 0 || typed[c] > pointOf(maxPts, c));
  const youTotal = invalid ? null : sum(typed);

  const errors = useMemo(() => review.word_errors ?? [], [review.word_errors]);
  const bad = useMemo(() => new Set(errors.map((w) => norm(w.word))), [errors]);
  // the board shows the TARGET text with the unclear words in red; a service that sends no reference text shows what the AI heard
  const shownText = review.reference_text || review.transcript || "";
  const words = shownText.split(/\s+/).filter(Boolean);
  const label = (c: string) => t(`aiSpeaking.criterion.${c}`);

  async function save() {
    setError(null); setSaved(null);
    if (invalid) { setError(t("aiSpeaking.overrideInvalid")); return; }
    try {
      await grade({
        id: attempt.id, feedback: attempt.teacher_feedback, finalize: false,
        answers: [{ question_id: record.id, marks_awarded: record.marks_awarded, feedback: note.trim(), criteria_points: Object.fromEntries(CRITERIA.map((c) => [c, String(typed[c])])) }],
      }).unwrap();
      setSaved(t("aiSpeaking.overrideSaved"));
    } catch (e) { setError(apiErrorMessage(e, t("aiSpeaking.failed"))); }
  }

  return (
    <>
      <Chips review={review} ready={ready} aiTotal={aiTotal} max={max} />

      {review.status === "pending" && <Status>{t("aiSpeaking.recordingPending")}</Status>}
      {review.status === "failed" && <Alert message={t("aiSpeaking.recordingFailed")} />}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card className="flex flex-col gap-3.5 p-5">
            <Title icon={<Mic size={18} />}>{t("aiSpeaking.recording")}</Title>
            <Player url={review.audio_url} fallbackSeconds={review.duration_seconds} />
            {shownText ? (
              <div className="flex flex-col gap-1.5 border-t border-ui-line pt-3.5" data-transcript>
                <span className="text-[12.5px] text-ui-ink-muted">{review.reference_text ? t("aiSpeaking.referenceUnclear") : t("aiSpeaking.heardTitle")}</span>
                <span dir="ltr" lang="en" className="flex flex-wrap gap-x-[7px] text-lg leading-[1.7] text-ui-ink">
                  {words.map((w, i) => bad.has(norm(w))
                    ? <span key={i} data-unclear className="font-semibold text-ui-bad underline decoration-dotted underline-offset-[5px]">{w}</span>
                    : <span key={i}>{w}</span>)}
                </span>
              </div>
            ) : null}
          </Card>

          {ready && (
            <Card className="flex flex-col gap-3.5 p-5">
              <Title icon={<AlertTriangle size={18} />}>{t("aiSpeaking.wordErrors")}</Title>
              {errors.length === 0 ? <Muted>{t("aiSpeaking.noWordErrors")}</Muted> : (
                <ul className="m-0 flex list-none flex-col p-0">
                  {errors.map((w, i) => (
                    <li key={`${w.word}-${i}`} className={cn("flex items-center gap-3 py-3", i > 0 && "border-t border-ui-line")}>
                      <bdi dir="ltr" className="min-w-16 text-sm font-bold text-ui-bad">{w.word}</bdi>
                      {w.explanation ? <span dir="auto" data-explanation className="min-w-0 flex-1 text-[13px] text-ui-ink-soft">{w.explanation}</span> : null}
                      <span data-error-type className={cn("inline-flex items-center rounded-full bg-ui-warn-bg px-2.5 py-0.5 text-xs font-semibold text-ui-warn", !w.explanation && "ms-auto")}>{t(errorTypeKey(w.type))}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          {ready && review.evaluation ? (
            <Card className="flex flex-col gap-3.5 p-5">
              <Title icon={<Sparkles size={18} />}>{t("aiSpeaking.evaluation")}</Title>
              <p dir="rtl" lang="ar" data-evaluation className="m-0 rounded-xl bg-ui-sunken px-4 py-3.5 text-[14.5px] leading-[1.9] text-ui-ink">{review.evaluation}</p>
              <span className="text-[12.5px] text-ui-ink-muted">{t("aiSpeaking.evaluationNote")}</span>
            </Card>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {ready && (
            <Card className="flex flex-col gap-3.5 p-5">
              <Title>{t("aiSpeaking.aiScoreTitle")}</Title>
              <div className="flex flex-col">
                {CRITERIA.map((c) => <ScoreRow key={c} label={label(c)} value={pointOf(ai, c)} max={pointOf(maxPts, c)} />)}
              </div>
              <div className="flex items-center gap-2.5 border-t border-ui-line pt-3">
                <span className="text-sm font-bold text-ui-ink">{t("aiSpeaking.total")}</span>
                <bdi dir="ltr" className="ms-auto font-ui-display text-[22px] font-bold tabular-nums text-ui-ink">{pointsText(aiTotal)}/{pointsText(max)}</bdi>
              </div>
            </Card>
          )}

          {ready && (
            <Card className="flex flex-col gap-3.5 p-5">
              <Title>{t("aiSpeaking.overrideTitle")}</Title>
              <Alert message={error} />
              <div className="grid grid-cols-3 gap-2.5">
                {CRITERIA.map((c) => (
                  <Field key={c} label={label(c)}>
                    <div className="flex h-10 items-center gap-2 rounded-xl border border-ui-line-strong bg-ui-card px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ui-primary-ink has-[:disabled]:opacity-60">
                      <input type="number" min={0} max={pointOf(maxPts, c)} step="0.5" dir="ltr" disabled={!canWrite} value={points[c]}
                        aria-label={t("aiSpeaking.pointsFor", { criterion: label(c) })} aria-invalid={Number.isNaN(typed[c]) || typed[c] > pointOf(maxPts, c) || typed[c] < 0}
                        onChange={(e) => { setSaved(null); setTouched({ ...touched, [c]: true }); setPoints({ ...points, [c]: e.target.value }); }}
                        className="min-w-0 flex-1 border-0 bg-transparent p-0 text-sm font-medium tabular-nums text-ui-ink outline-none" />
                      <bdi dir="ltr" className="text-[12.5px] text-ui-ink-muted">/ {pointsText(pointOf(maxPts, c))}</bdi>
                    </div>
                  </Field>
                ))}
              </div>
              <Field label={t("aiSpeaking.noteTitle")} hint={t("aiSpeaking.noteHint")}>
                <Textarea rows={2} dir="auto" disabled={!canWrite} maxLength={1000} value={note} className="min-h-[60px]" onChange={(e) => { setSaved(null); setNote(e.target.value); }} />
              </Field>
              <Status>{saved}</Status>
              <div className="flex items-center gap-2.5">
                <Chip tone="primary"><bdi dir="ltr">{t("aiSpeaking.aiVsYou", { ai: `${pointsText(aiTotal)}/${pointsText(max)}`, you: youTotal === null ? "—" : `${pointsText(youTotal)}/${pointsText(max)}` })}</bdi></Chip>
                {canWrite && <span className="ms-auto"><WriteAction><Btn tone="primary" disabled={isLoading} onClick={save}>{t("aiSpeaking.saveOverride")}</Btn></WriteAction></span>}
              </div>
            </Card>
          )}

          {review.attempts && review.attempts.length > 0 && <AttemptsCard review={review} />}
        </div>
      </div>
    </>
  );
}

const scoreText = (a: SpeakingAttemptRow) => (a.score === null || a.score === undefined ? "—" : a.max_score ? `${pointsText(Number(a.score))}/${pointsText(Number(a.max_score))}` : pointsText(Number(a.score)));

/** Every slot of the question's attempts as the backend sends them (score = the teacher's when overridden, else the AI's); the one on screen is marked. */
function AttemptsCard({ review }: { review: SpeakingReview }) {
  const list = review.attempts ?? [];
  const firstUnused = list.find((r) => !r.used);
  return (
    <Card className="flex flex-col gap-3.5 p-5">
      <Title>{t("aiSpeaking.attempts")}</Title>
      <ul data-attempts className="m-0 flex list-none flex-col p-0">
        {list.map((a, i) => {
          const current = !!review.recording_id && a.recording_id === review.recording_id;
          return (
            <li key={a.attempt_no} className={cn("flex items-center gap-3 py-2.5 text-[13.5px]", i > 0 && "border-t border-ui-line", current ? "font-bold text-ui-ink" : "text-ui-ink-soft")} aria-current={current ? "true" : undefined}>
              <span>{t("aiSpeaking.attemptN", { n: a.attempt_no })}</span>
              <span className="ms-auto flex items-center gap-2.5 font-normal">
                {current && <Chip tone="primary">{t("aiSpeaking.viewing")}</Chip>}
                <bdi dir="ltr" className="tabular-nums">{scoreText(a)}</bdi>
              </span>
            </li>
          );
        })}
      </ul>
      {firstUnused && <span className="text-[12.5px] text-ui-ink-muted">{t("aiSpeaking.attemptUnused", { n: firstUnused.attempt_no })}</span>}
    </Card>
  );
}

/** Shown when the student ran out of minutes during the exam and the setting is "teacher decides" (screen 59, yellow). */
function DecideBanner({ name, disabled, initial, onApply }: { name: string; disabled: boolean; initial?: SpeakingDecision; onApply: (choice: SpeakingDecision) => void }) {
  const [choice, setChoice] = useState<SpeakingDecision>(initial ?? "remove_from_total");
  return (
    <div role="region" aria-label={t("aiSpeaking.decideTitle")} data-decision className="flex flex-col gap-3 rounded-2xl bg-ui-warn-bg px-5 py-[18px] text-ui-warn">
      <div className="flex items-start gap-2.5">
        <AlertTriangle size={20} aria-hidden="true" className="mt-0.5 shrink-0" />
        <div className="flex flex-col gap-1">
          <h2 className="m-0 font-ui-display text-[15px] font-bold">{t("aiSpeaking.decideTitle")}</h2>
          <p className="m-0 text-[13.5px] leading-[1.7]">{t("aiSpeaking.decideBody", { name })}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-stretch gap-3">
        {(["remove_from_total", "zero"] as const).map((k) => (
          <label key={k} className={cn("flex min-w-[220px] flex-1 cursor-pointer items-center gap-2.5 rounded-xl border bg-ui-card px-4 py-3 text-[13.5px] font-medium text-ui-ink", choice === k ? "border-ui-primary" : "border-ui-line-strong")}>
            <input type="radio" name="speaking-decision" value={k} checked={choice === k} disabled={disabled} onChange={() => setChoice(k)} className="accent-ui-primary" />
            {t(`aiSpeaking.decide.${k}`)}
          </label>
        ))}
        <WriteAction><Btn tone="primary" disabled={disabled} onClick={() => onApply(choice)}>{t("aiSpeaking.apply")}</Btn></WriteAction>
      </div>
    </div>
  );
}
