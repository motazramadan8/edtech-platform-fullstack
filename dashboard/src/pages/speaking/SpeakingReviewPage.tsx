/**
 * Review a Speaking attempt (screen 59, staff_ui_v2): the recording with its reference text (words the reviewer
 * did not hear clearly in red), the word errors, the short Arabic evaluation the student sees, the AI's points
 * per criterion, and the teacher's override (points per criterion and a note under the AI text).
 *
 * The data is the SPEAKING answer's `speaking` payload inside the attempt the grading screen already loads
 * (getAttempt); the page is reached from that screen and sits behind the signed feature `ai_speaking`.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowRight, Mic, Pause, Play, Sparkles } from "lucide-react";
import { Navigate } from "react-router-dom";
import { t } from "@/i18n";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { cn } from "@/lib/utils";
import { StaffSurface } from "@/components/StaffSurface";
import { Alert, Btn, Card, Chip, Field, Muted, StaffTopBar, Status, Textarea } from "@/components/kit/ui";
import { btnClass, FOCUS } from "@/components/kit/styles";
import { Meter } from "@/components/kit/list";
import { WriteAction } from "@/components/WriteAction";
import { apiErrorMessage, useGetAttemptQuery } from "@/services/academicApi";
import {
  CRITERIA, useDecideSpeakingAnswerMutation, useOverrideSpeakingAnswerMutation, type CriteriaPoints, type SpeakingReview,
} from "@/services/speakingApi";

const sum = (p: CriteriaPoints) => CRITERIA.reduce((n, c) => n + p[c], 0);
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

function Player({ url, duration }: { url: string | null; duration: number | null }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const [length, setLength] = useState(duration ?? 0);
  const done = length ? now / length : 0;
  useEffect(() => () => audio.current?.pause(), []);
  if (!url) return <Muted>{t("aiSpeaking.noRecording")}</Muted>;
  return (
    <div className="flex items-center gap-3.5" data-player>
      <audio ref={audio} src={url} preload="metadata" onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => { if (!duration && Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration); }}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); setNow(0); }} />
      <button type="button" aria-label={playing ? t("aiSpeaking.pause") : t("aiSpeaking.play")}
        onClick={() => { const a = audio.current; if (a) { if (a.paused) void a.play(); else a.pause(); } }}
        className={cn("grid size-11 shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-ui-primary text-ui-on-primary hover:opacity-90", FOCUS)}>
        {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" className="rtl:rotate-180" />}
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
      <bdi dir="ltr" className="text-end text-[13.5px] font-semibold tabular-nums text-ui-ink">{value}/{max}</bdi>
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
  const [params] = useSearchParams();
  const attemptId = Number(params.get("attempt"));
  const { data: attempt, isError, error } = useGetAttemptQuery(attemptId, { skip: !attemptId });
  const record = attempt?.records.find((r) => String(r.id) === recordId);
  const back = (
    <Link to={`/exams/review/${userId}?attempt=${attemptId}`} aria-label={t("aiSpeaking.backToAttempt")} title={t("aiSpeaking.backToAttempt")}
      className={cn("grid size-10 shrink-0 place-items-center rounded-xl border border-ui-line-strong bg-ui-card text-ui-ink-soft hover:bg-ui-sunken", FOCUS)}>
      <ArrowRight size={16} aria-hidden="true" className="ltr:rotate-180" />
    </Link>
  );
  const review = record?.speaking;
  const link = (n: { user_id: number; attempt_id: number; record_id: number }) => `/exams/review/${n.user_id}/speaking/${n.record_id}?attempt=${n.attempt_id}`;

  return (
    <StaffSurface className="flex flex-1 flex-col">
      <div data-staff-ui="v2" data-screen="speaking-review-v2" className="flex flex-1 flex-col">
        <StaffTopBar back={back} title={attempt?.student.name ?? t("aiSpeaking.reviewTitle")}
          eyebrow={review ? t("aiSpeaking.reviewEyebrow", { exam: review.assessment_title, n: review.question_no, total: review.question_count }) : t("aiSpeaking.reviewTitle")}
          actions={review ? (
            <>
              {review.prev ? <Link to={link(review.prev)} className={btnClass("quiet")}>{t("aiSpeaking.previous")}</Link> : <Btn disabled>{t("aiSpeaking.previous")}</Btn>}
              {review.next ? <Link to={link(review.next)} className={btnClass("primary")}>{t("aiSpeaking.nextStudent")}</Link> : <Btn tone="primary" disabled>{t("aiSpeaking.nextStudent")}</Btn>}
            </>
          ) : undefined} />
        <div className="flex flex-col gap-4 px-7 py-6">
          {isError ? <Alert message={apiErrorMessage(error, t("examReview.loadError"))} />
            : !attempt ? <Card className="p-10 text-center"><Muted>{t("examReview.loading")}</Muted></Card>
            : !review ? <Card className="p-10 text-center"><Muted>{t("aiSpeaking.notSpeaking")}</Muted></Card>
            : <ReviewBody key={record!.id} attemptId={attemptId} recordId={record!.id} studentName={attempt.student.name} review={review} canWrite={attempt.can_grade} />}
        </div>
      </div>
    </StaffSurface>
  );
}

function ReviewBody({ attemptId, recordId, studentName, review, canWrite }: { attemptId: number; recordId: number; studentName: string; review: SpeakingReview; canWrite: boolean }) {
  const [override, { isLoading }] = useOverrideSpeakingAnswerMutation();
  const [decide, { isLoading: deciding }] = useDecideSpeakingAnswerMutation();
  const start = review.override_points ?? review.ai_points;
  const [points, setPoints] = useState<Record<string, string>>(() => Object.fromEntries(CRITERIA.map((c) => [c, String(start[c])])));
  const [note, setNote] = useState(review.teacher_note);
  const [choice, setChoice] = useState<"remove_from_total" | "zero">(review.decision ?? "remove_from_total");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const aiTotal = sum(review.ai_points);
  const max = sum(review.criteria_max);
  const typed = Object.fromEntries(CRITERIA.map((c) => [c, points[c] === "" ? NaN : Number(points[c])])) as CriteriaPoints;
  const invalid = CRITERIA.some((c) => Number.isNaN(typed[c]) || typed[c] < 0 || typed[c] > review.criteria_max[c]);
  const youTotal = invalid ? null : sum(typed);

  const unclear = useMemo(() => new Set(review.unclear_words.map(norm)), [review.unclear_words]);
  const words = review.reference_text.split(/\s+/).filter(Boolean);
  const aiPct = (c: string) => t(`aiSpeaking.criterion.${c}`);

  async function save() {
    setError(null); setSaved(null);
    if (invalid) { setError(t("aiSpeaking.overrideInvalid")); return; }
    try { await override({ attemptId, recordId, points: typed, note: note.trim() }).unwrap(); setSaved(t("aiSpeaking.overrideSaved")); }
    catch (e) { setError(apiErrorMessage(e, t("aiSpeaking.failed"))); }
  }

  return (
    <>
      {review.needs_decision && (
        <div role="region" aria-label={t("aiSpeaking.decideTitle")} data-decision className="flex flex-col gap-3.5 rounded-2xl bg-ui-warn-bg px-5 py-[18px] text-ui-warn">
          <div className="flex items-start gap-3">
            <AlertTriangle size={20} aria-hidden="true" className="mt-0.5 shrink-0" />
            <div className="flex flex-col gap-1">
              <h2 className="m-0 font-ui-display text-[15px] font-bold">{t("aiSpeaking.decideTitle")}</h2>
              <p className="m-0 text-[13.5px] leading-[1.7]">{t("aiSpeaking.decideBody", { name: studentName })}</p>
            </div>
          </div>
          <div role="radiogroup" aria-label={t("aiSpeaking.decideTitle")} className="flex flex-wrap items-stretch gap-3 text-ui-ink">
            {(["remove_from_total", "zero"] as const).map((d) => {
              const on = choice === d;
              return (
                <label key={d} className={cn("flex min-w-[220px] flex-1 cursor-pointer items-center gap-3 rounded-xl border-[1.5px] bg-ui-card p-3.5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ui-primary-ink",
                  on ? "border-ui-primary-ink" : "border-ui-line")}>
                  <input type="radio" name="decision" checked={on} onChange={() => setChoice(d)} className="sr-only" />
                  <span aria-hidden="true" className={cn("grid size-5 shrink-0 place-items-center rounded-full border-[1.5px]", on ? "border-ui-primary-ink" : "border-ui-line-strong")}>
                    {on && <span className="size-[9px] rounded-full bg-ui-primary-ink" />}
                  </span>
                  <span className="text-sm font-semibold">{t(`aiSpeaking.decide.${d}`)}</span>
                </label>
              );
            })}
            {canWrite && (
              <WriteAction>
                <Btn tone="primary" disabled={deciding} onClick={() => decide({ attemptId, recordId, decision: choice }).unwrap().catch((e) => setError(apiErrorMessage(e, t("aiSpeaking.failed"))))}>{t("aiSpeaking.apply")}</Btn>
              </WriteAction>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Chip tone="primary"><Mic size={12} aria-hidden="true" /> {t("aiSpeaking.speaking")}</Chip>
        <span className="inline-flex items-center rounded-lg bg-ui-sunken px-2.5 py-0.5 text-xs font-semibold text-ui-ink-soft">{t("aiSpeaking.attemptOf", { n: review.attempt_no, total: review.max_attempts })}</span>
        <span className="inline-flex items-center rounded-lg bg-ui-sunken px-2.5 py-0.5 text-xs font-semibold text-ui-ink-soft">{t("aiSpeaking.aiScore", { score: `${aiTotal}/${max}` })}</span>
        <span className="inline-flex items-center rounded-lg bg-ui-sunken px-2.5 py-0.5 text-xs font-semibold text-ui-ink-soft">{t("aiSpeaking.minutesUsed", { time: clock(review.seconds_used) })}</span>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card className="flex flex-col gap-3.5 p-5">
            <Title icon={<Mic size={18} />}>{t("aiSpeaking.recording")}</Title>
            <Player url={review.audio_url} duration={review.duration_seconds} />
            <div className="flex flex-col gap-1.5 border-t border-ui-line pt-3.5">
              <span className="text-[12.5px] text-ui-ink-muted">{t("aiSpeaking.referenceUnclear")}</span>
              <span dir="ltr" lang="en" className="flex flex-wrap gap-x-[7px] text-lg leading-[1.7] text-ui-ink" data-reference>
                {words.map((w, i) => unclear.has(norm(w))
                  ? <span key={i} data-unclear className="font-semibold text-ui-bad underline decoration-dotted underline-offset-[5px]">{w}</span>
                  : <span key={i}>{w}</span>)}
              </span>
              {review.transcript && (
                <span className="mt-1 text-[13px] text-ui-ink-soft" data-transcript>
                  {t("aiSpeaking.heard")} <bdi dir="ltr" lang="en" className="text-ui-ink">{review.transcript}</bdi>
                </span>
              )}
            </div>
          </Card>

          <Card className="flex flex-col gap-3.5 p-5">
            <Title icon={<AlertTriangle size={18} />}>{t("aiSpeaking.wordErrors")}</Title>
            {review.word_errors.length === 0 ? <Muted>{t("aiSpeaking.noWordErrors")}</Muted> : (
              <ul className="m-0 flex list-none flex-col p-0">
                {review.word_errors.map((w, i) => (
                  <li key={`${w.word}-${i}`} className={cn("flex items-center gap-3 py-3", i > 0 && "border-t border-ui-line")}>
                    <bdi dir="ltr" className="min-w-16 text-sm font-bold text-ui-bad">{w.word}</bdi>
                    <span dir="auto" className="flex-1 text-[13.5px] text-ui-ink-soft">{w.message}</span>
                    <span className="inline-flex items-center rounded-full bg-ui-warn-bg px-2.5 py-0.5 text-xs font-semibold text-ui-warn">{aiPct(w.criterion)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="flex flex-col gap-3.5 p-5">
            <Title icon={<Sparkles size={18} />}>{t("aiSpeaking.evaluation")}</Title>
            <p dir="rtl" lang="ar" data-evaluation className="m-0 rounded-xl bg-ui-sunken px-4 py-3.5 text-[14.5px] leading-[1.9] text-ui-ink">{review.evaluation}</p>
            <span className="text-[12.5px] text-ui-ink-muted">{t("aiSpeaking.evaluationNote")}</span>
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Card className="flex flex-col gap-3.5 p-5">
            <Title>{t("aiSpeaking.aiScoreTitle")}</Title>
            <div className="flex flex-col">
              {CRITERIA.map((c) => <ScoreRow key={c} label={aiPct(c)} value={review.ai_points[c]} max={review.criteria_max[c]} />)}
            </div>
            <div className="flex items-center gap-2.5 border-t border-ui-line pt-3">
              <span className="text-sm font-bold text-ui-ink">{t("aiSpeaking.total")}</span>
              <bdi dir="ltr" className="ms-auto font-ui-display text-[22px] font-bold tabular-nums text-ui-ink">{aiTotal}/{max}</bdi>
            </div>
          </Card>

          <Card className="flex flex-col gap-3.5 p-5">
            <Title>{t("aiSpeaking.overrideTitle")}</Title>
            <Alert message={error} />
            <div className="grid grid-cols-3 gap-2.5">
              {CRITERIA.map((c) => (
                <Field key={c} label={aiPct(c)}>
                  <div className="flex h-10 items-center gap-2 rounded-xl border border-ui-line-strong bg-ui-card px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ui-primary-ink has-[:disabled]:opacity-60">
                    <input type="number" min={0} max={review.criteria_max[c]} step="0.5" dir="ltr" disabled={!canWrite} value={points[c]}
                      aria-label={t("aiSpeaking.pointsFor", { criterion: aiPct(c) })} aria-invalid={Number.isNaN(typed[c]) || typed[c] > review.criteria_max[c] || typed[c] < 0}
                      onChange={(e) => { setSaved(null); setPoints({ ...points, [c]: e.target.value }); }}
                      className="min-w-0 flex-1 border-0 bg-transparent p-0 text-sm font-medium tabular-nums text-ui-ink outline-none" />
                    <bdi dir="ltr" className="text-[12.5px] text-ui-ink-muted">/ {review.criteria_max[c]}</bdi>
                  </div>
                </Field>
              ))}
            </div>
            <Field label={t("aiSpeaking.noteTitle")} hint={t("aiSpeaking.noteHint")}>
              <Textarea rows={2} dir="auto" disabled={!canWrite} maxLength={1000} value={note} className="min-h-[60px]" onChange={(e) => { setSaved(null); setNote(e.target.value); }} />
            </Field>
            <Status>{saved}</Status>
            <div className="flex items-center gap-2.5">
              <Chip tone="primary"><bdi dir="ltr">{t("aiSpeaking.aiVsYou", { ai: `${aiTotal}/${max}`, you: youTotal === null ? "—" : `${youTotal}/${max}` })}</bdi></Chip>
              {canWrite && <span className="ms-auto"><WriteAction><Btn tone="primary" disabled={isLoading} onClick={save}>{t("aiSpeaking.saveOverride")}</Btn></WriteAction></span>}
            </div>
          </Card>

          <Card className="flex flex-col gap-3.5 p-5">
            <Title>{t("aiSpeaking.attempts")}</Title>
            <ul className="m-0 flex list-none flex-col p-0">
              {review.attempts.map((a, i) => {
                const here = a.attempt_no === review.attempt_no;
                return (
                  <li key={a.attempt_no} className={cn("flex items-center gap-2.5 py-[11px]", i > 0 && "border-t border-ui-line")}>
                    <span className={cn("text-[13.5px]", here ? "font-bold text-ui-ink" : "text-ui-ink-soft")}>{t("aiSpeaking.attemptN", { n: a.attempt_no })}</span>
                    <span className="ms-auto flex items-center gap-2">
                      <bdi dir="ltr" className={cn("text-[13.5px] tabular-nums", here ? "text-ui-ink" : "text-ui-ink-soft")}>{a.points === null ? "—" : `${a.points}/${max}`}</bdi>
                      {here && <Chip tone="primary">{t("aiSpeaking.viewing")}</Chip>}
                    </span>
                  </li>
                );
              })}
            </ul>
            {review.attempts.some((a) => a.points === null) && (
              <span className="text-[12.5px] text-ui-ink-muted">{t("aiSpeaking.attemptUnused", { n: review.attempts.find((a) => a.points === null)!.attempt_no })}</span>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
