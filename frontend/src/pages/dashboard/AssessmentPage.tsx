import { DetailsHidden } from "@/components/results/DetailsHidden";
import { useState, useEffect, useCallback, useContext, useRef, type ReactNode } from "react";
import { AccessProblem } from '@/components/LockedNotice';
import { accessExpiredOf, lockedByOf } from '@/lib/lockedBy';
import { watermarkText } from "@/lib/watermark";
import { useParams, Link } from "react-router-dom";
import {
  ArrowRight, Clock, ClipboardList, CheckCircle, XCircle,
  ChevronLeft, ChevronRight, AlertCircle, BookOpen, Bookmark, BookmarkCheck,
} from "lucide-react";
import { useGetAssessmentDirectQuery, useGetCourseQuery, useGetCourseTreeQuery, useStartAssessmentMutation, useSubmitAssessmentMutation } from "@/services/coursesApi";
import { FocusShellV2 } from "@/components/dashboard/v2/FocusShellV2";
import { SpeakingBlocked } from "./SpeakingBlocked";
import { unitOfLeaf } from "./v2/lectureOutline";
import { DashboardLayout } from "@/components/dashboard/DashboardLayout";
import { MovingWatermark } from "@/components/video/Watermark";
import { QuestionPhoto } from "@/components/QuestionPhoto";
import { RenewQuestionPhoto } from "@/lib/questionPhoto";
import { useMeQuery } from "@/services/authApi";
import { agreeSittingKey, confirmSittingKey, openSittingKey, sentSittingKey, type SittingKey } from "@/lib/sittingKey";
import { dropUnsent, keepUnsent, sendFinal, type UnsentSubmit } from "@/lib/unsentExam";
import { settles, useUnsentSubmit, type UnsentState } from "./useUnsentSubmit";
import { isRefusal, sendProblem, type SendProblem } from "@/lib/submitRetry";
import { useExamRunning, useUiVersion } from "@/lib/uiVersion";
import type { Assessment, AssessmentAttemptResult, AssessmentLastAttempt } from "@/types/api";
import { lastResultView } from "./v2/examRules";
import type { Question } from "@/types/api";
import { canSubmitWithout, finalResult, isQuestionAnswered, withoutSent, scoreQuestion, withReview } from "@/lib/assessment";
import { examDraftKey, loadExamDraft, pruneExamDrafts, removeExamDraft, saveExamDraft, type DraftScope } from "@/lib/examDraft";
import { useTranslation } from "react-i18next";
import { EmptyState, Skeleton, buttonClass } from "@/components/kit";
import { ExamActiveV2, ExamCrumbsV2, ExamResultV2, ExamStartV2, QuestionCardV2 } from "./v2/ExamV2";

const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";

function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null
  return path.startsWith('http') ? path : `${API_URL}${path}`
}

// ── Types ──────────────────────────────────────────────────────────────────────

type Phase = "start" | "active" | "submitted";

interface Answer {
  selectedIds: number[];
  text: string;
  recordingId?: number;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

// ── Timer ─────────────────────────────────────────────────────────────────────

/**
 * SEC-3b: the server's clock for the running attempt, from the start response. `remaining` = seconds left at
 * `anchor` (a performance.now() reading taken when the response arrived), computed from the server's own times
 * (started_at + time_limit − server_now), so neither a reload nor a wrong device clock changes it. The deadline's
 * grace is not counted: it stays a network cushion, so the auto-submit at zero is not marked late.
 */
type ServerClock = { remaining: number; anchor: number };

function serverClockFrom(
  res: { started_at: string; deadline: string | null; time_limit: number | null; server_now?: string } | undefined,
  anchor: number,
): ServerClock | null {
  if (!res || res.deadline === null || !res.time_limit) return null;   // no server deadline: today's behaviour
  const started = Date.parse(res.started_at);
  const now = res.server_now ? Date.parse(res.server_now) : NaN;
  // Without the server's "now", anchor on the response's arrival (a full time limit from then).
  const remaining = Number.isFinite(started) && Number.isFinite(now)
    ? (started + res.time_limit * 60_000 - now) / 1000
    : res.time_limit * 60;
  return { remaining, anchor };
}

const leftOn = (clock: ServerClock) =>
  Math.max(0, Math.ceil(clock.remaining - (performance.now() - clock.anchor) / 1000));

function useTimer(seconds: number | null, active: boolean, clock: ServerClock | null = null) {
  const [left, setLeft] = useState<number | null>(seconds);
  // A new duration resets the countdown (adjusted while rendering, not in an effect).
  const [prevSeconds, setPrevSeconds] = useState(seconds);
  if (seconds !== prevSeconds) {
    setPrevSeconds(seconds);
    if (seconds !== null) setLeft(seconds);
  }
  // The server's clock, once the start response arrives, replaces the local countdown (it was anchored just now).
  const [prevClock, setPrevClock] = useState(clock);
  if (clock !== prevClock) {
    setPrevClock(clock);
    if (clock && seconds !== null) setLeft(Math.max(0, Math.ceil(clock.remaining)));
  }

  useEffect(() => {
    if (!active || left === null || left <= 0) return;
    const id = setInterval(() => setLeft((v) => {
      if (clock) return leftOn(clock);   // measured, not counted: a throttled tab or a clock change cannot stretch it
      return v !== null ? v - 1 : null;
    }), 1000);
    return () => clearInterval(id);
  }, [active, left, clock]);

  const fmt =
    left !== null
      ? `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`
      : null;

  return { left, fmt, expired: left !== null && left <= 0 };
}

/** The signed-in user's id as saved at login, when the profile has not loaded yet (keys the saved answers). */
function storedUserId(): string | null {
  try { return localStorage.getItem("sessionUserId") || null; } catch { return null; }
}

// ── Question Grid Sidebar ─────────────────────────────────────────────────────

function GridLegendItem({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className={`w-3.5 h-3.5 rounded-md flex-shrink-0 ${color}`} />
      <span className="text-[10px] text-muted-foreground leading-tight">{label}</span>
    </div>
  );
}

function QuestionGrid({
  questions,
  answers,
  marked,
  currentIdx,
  onNavigate,
}: {
  questions: Question[];
  answers: Record<number, Answer>;
  marked: Record<number, boolean>;
  currentIdx: number;
  onNavigate: (idx: number) => void;
}) {
  const answeredCount = questions.filter((q) => isQuestionAnswered(q, answers[q.id])).length;
  const remaining = questions.length - answeredCount;
  const { t } = useTranslation();

  return (
    <div className="rounded-2xl overflow-hidden border border-border bg-card shadow-sm">
      {/* Header */}
      <div className="px-4 py-3 border-b border-border bg-atlantic/10 dark:bg-atlantic/25 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ClipboardList className="w-3.5 h-3.5 text-gold" />
          <span className="text-xs font-bold text-foreground">{t('quiz.questions')}</span>
        </div>
        <div className="flex items-center gap-1 text-xs font-mono font-bold">
          <span className="text-astral">{answeredCount}</span>
          <span className="text-muted-foreground/50">/</span>
          <span className="text-foreground">{questions.length}</span>
        </div>
      </div>

      {/* Grid */}
      <div className="p-3 grid grid-cols-5 gap-2">
        {questions.map((q, i) => {
          const answered = isQuestionAnswered(q, answers[q.id]);
          const isMarked = !!marked[q.id];
          const isCurrent = i === currentIdx;

          // Three distinct visual states
          let boxCls: string;
          let ringCls: string;

          if (isMarked) {
            boxCls = "bg-gold/15 text-gold border border-gold/60 hover:bg-gold/25";
            ringCls = "ring-gold";
          } else if (answered) {
            boxCls = "bg-astral text-white shadow-sm hover:bg-astral/80";
            ringCls = "ring-white/60";
          } else {
            boxCls = "bg-accent/80 text-muted-foreground hover:bg-accent hover:text-foreground border border-border/50";
            ringCls = "ring-atlantic";
          }

          return (
            <button
              key={q.id}
              onClick={() => onNavigate(i)}
              aria-label={t('quiz.goTo', { n: i + 1 })}
              className={[
                "aspect-square rounded-lg text-xs font-bold",
                "transition-all duration-150 cursor-pointer",
                "flex items-center justify-center",
                boxCls,
                isCurrent ? `ring-2 ${ringCls} scale-110 shadow-md z-10` : "",
              ].join(" ")}
            >
              {i + 1}
            </button>
          );
        })}
      </div>

      {/* Progress bar */}
      <div className="px-3 pb-1">
        <div className="h-1 bg-accent rounded-full overflow-hidden">
          <div
            className="h-full bg-astral rounded-full transition-all duration-500"
            style={{ width: `${questions.length > 0 ? (answeredCount / questions.length) * 100 : 0}%` }}
          />
        </div>
        <p className={`text-[10px] mt-1 text-center font-medium ${remaining > 0 ? "text-muted-foreground" : "text-green-500"}`}>
          {remaining > 0 ? t('quiz.remaining', { count: remaining }) : t('quiz.allAnswered')}
        </p>
      </div>

      {/* Legend – 2×2 grid */}
      <div className="px-3 pb-3 pt-2 border-t border-border/60 grid grid-cols-2 gap-x-2 gap-y-1.5">
        <GridLegendItem color="bg-accent/80 border border-border/50" label={t('quiz.legend.unanswered')} />
        <GridLegendItem color="bg-astral" label={t('quiz.legend.answered')} />
        <GridLegendItem color="bg-gold/15 border border-gold/60" label={t('quiz.legend.review')} />
        <GridLegendItem color="ring-2 ring-atlantic" label={t('quiz.legend.current')} />
      </div>
    </div>
  );
}

// ── Choice Option ─────────────────────────────────────────────────────────────

function ChoiceOption({
  text,
  selected,
  correct,
  wrong,
  disabled,
  onSelect,
}: {
  text: string;
  selected: boolean;
  correct?: boolean;
  wrong?: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  let cls = "border border-border bg-card text-foreground hover:border-astral hover:bg-astral/5";
  if (selected && !correct && !wrong) cls = "border-astral bg-astral/10 text-astral";
  if (correct) cls = "border-green-500 bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-400";
  if (wrong) cls = "border-red-400 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-400";

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSelect}
      className={`w-full text-start px-4 py-3 rounded-xl text-sm font-medium transition-all duration-150 cursor-pointer flex items-center gap-3 ${cls} ${disabled ? "cursor-default" : ""}`}
    >
      {correct && <CheckCircle className="w-4 h-4 flex-shrink-0" />}
      {wrong && <XCircle className="w-4 h-4 flex-shrink-0" />}
      {!correct && !wrong && (
        <span className={`w-5 h-5 rounded-full border-2 flex-shrink-0 flex items-center justify-center ${selected ? "border-astral bg-astral" : "border-border"}`}>
          {selected && <span className="w-2 h-2 rounded-full bg-white" />}
        </span>
      )}
      <span dir="auto">{text}</span>
    </button>
  );
}

// ── Question Card ─────────────────────────────────────────────────────────────

function QuestionCard({
  question,
  index,
  answer,
  submitted,
  marked,
  onChange,
  onMark,
}: {
  question: Question;
  index: number;
  answer: Answer | undefined;
  submitted: boolean;
  marked: boolean;
  onChange: (a: Answer) => void;
  onMark: () => void;
}) {
  const isCorrect = submitted ? scoreQuestion(question) : null;
  const { t } = useTranslation();
  const renewPhoto = useContext(RenewQuestionPhoto);
  const hasAnswer = isQuestionAnswered(question, answer);

  return (
    <div
      className={`rounded-2xl border bg-card p-5 transition-colors ${
        submitted
          ? isCorrect === true
            ? "border-green-400/50"
            : isCorrect === false
              ? "border-red-400/50"
              : "border-border"
          : hasAnswer
            ? "border-astral/40"
            : "border-border"
      }`}
    >
      {/* Question header */}
      <div className="flex items-start gap-3 mb-4">
        <span
          className={`flex-shrink-0 w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold ${
            submitted
              ? isCorrect === true
                ? "bg-green-100 text-green-700 dark:bg-green-950/60 dark:text-green-400"
                : isCorrect === false
                  ? "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-400"
                  : "bg-accent text-muted-foreground"
              : "bg-atlantic text-concrete-white"
          }`}
        >
          {submitted ? (
            isCorrect === true ? (
              <CheckCircle className="w-3.5 h-3.5" />
            ) : isCorrect === false ? (
              <XCircle className="w-3.5 h-3.5" />
            ) : (
              <span>{index + 1}</span>
            )
          ) : (
            index + 1
          )}
        </span>

        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-foreground leading-relaxed">
            <span dir="auto">{question.text}</span>
          </p>
          <p className="text-xs font-semibold text-gold mt-1">
            {submitted && question.marks_awarded !== undefined
              ? t('quiz.marksOf', { awarded: Number(question.marks_awarded), total: Number(question.marks) })
              : t('quiz.marks', { n: Number(question.marks) })}
          </p>
          {question.question_type === "MULTI_SELECT" && (
            <p className="text-xs text-muted-foreground mt-1">
              {question.max_selections ? t('quiz.chooseUpTo', { n: question.max_selections }) : t('quiz.chooseMany')}
            </p>
          )}
        </div>

        {/* Mark button */}
        {!submitted && (
          <button
            onClick={onMark}
            title={marked ? t('quiz.unmark') : t('quiz.mark')}
            className={`flex-shrink-0 p-1.5 rounded-lg transition-colors duration-150 cursor-pointer ${
              marked
                ? "bg-gold/20 text-gold hover:bg-gold/30"
                : "bg-accent text-muted-foreground hover:bg-gold/10 hover:text-gold"
            }`}
          >
            {marked ? <BookmarkCheck className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />}
          </button>
        )}
      </div>

      {/* Question image */}
      {question.image && (
        <div className="mb-4 rounded-xl overflow-hidden border border-border bg-accent/30">
          <QuestionPhoto
            src={mediaUrl(question.image)!}
            alt={question.image_alt || t('quiz.questionImage')}
            className="w-full object-contain max-h-96"
            renew={renewPhoto && (() => renewPhoto(question.id))}
          />
        </div>
      )}

      {/* SPEAKING: these screens have no recorder (SpeakingBlocked) */}
      {question.question_type === "SPEAKING" && !submitted && (
        <p className="text-sm text-muted-foreground leading-relaxed">{t(hasAnswer ? 'quiz.speakingSaved' : 'quiz.speakingNoRecorder')}</p>
      )}

      {/* MCQ / TRUE_FALSE */}
      {(question.question_type === "MCQ" || question.question_type === "TRUE_FALSE") && (
        <div className="space-y-2">
          {question.choices.map((choice) => {
            const sel = answer?.selectedIds.includes(choice.id) ?? false;
            return (
              <ChoiceOption
                key={choice.id}
                text={choice.text}
                selected={sel}
                correct={submitted && choice.is_correct === true}
                wrong={submitted && sel && (choice.is_correct === false || (choice.is_correct === undefined && isCorrect === false))}
                disabled={submitted}
                onSelect={() => onChange({ selectedIds: [choice.id], text: "" })}
              />
            );
          })}
        </div>
      )}

      {/* MULTI_SELECT */}
      {question.question_type === "MULTI_SELECT" && (
        <div className="space-y-2">
          {question.choices.map((choice) => {
            const sel = answer?.selectedIds.includes(choice.id) ?? false;
            const showCorrect = submitted && choice.is_correct === true;
            const showWrong = submitted && sel && (choice.is_correct === false || (choice.is_correct === undefined && isCorrect === false));
            const maxReached =
              !submitted &&
              !sel &&
              question.max_selections !== null &&
              question.max_selections !== undefined &&
              (answer?.selectedIds.length ?? 0) >= question.max_selections;

            return (
              <button
                key={choice.id}
                type="button"
                disabled={submitted || maxReached}
                onClick={() => {
                  const current = answer?.selectedIds ?? [];
                  const next = current.includes(choice.id)
                    ? current.filter((id) => id !== choice.id)
                    : [...current, choice.id];
                  onChange({ selectedIds: next, text: "" });
                }}
                className={`w-full text-start px-4 py-3 rounded-xl text-sm font-medium transition-all duration-150 flex items-center gap-3 cursor-pointer ${
                  showCorrect
                    ? "border border-green-500 bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-400"
                    : showWrong
                      ? "border border-red-400 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-400"
                      : sel
                        ? "border border-astral bg-astral/10 text-astral"
                        : "border border-border bg-card text-foreground hover:border-astral hover:bg-astral/5"
                } ${submitted || maxReached ? "cursor-default" : ""}`}
              >
                {showCorrect ? (
                  <CheckCircle className="w-4 h-4 flex-shrink-0" />
                ) : showWrong ? (
                  <XCircle className="w-4 h-4 flex-shrink-0" />
                ) : (
                  <span
                    className={`w-5 h-5 rounded-md border-2 flex-shrink-0 flex items-center justify-center ${
                      sel ? "border-astral bg-astral" : "border-border"
                    }`}
                  >
                    {sel && <span className="w-2 h-2 rounded-sm bg-white" />}
                  </span>
                )}
                <span dir="auto">{choice.text}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* SHORT_ANSWER */}
      {question.question_type === "SHORT_ANSWER" && (
        <div className="space-y-2">
          <textarea
            disabled={submitted}
            // an English answer is written from the left; empty: the page's own direction, for the placeholder
            dir={answer?.text ? "auto" : undefined}
            value={answer?.text ?? ""}
            onChange={(e) => onChange({ selectedIds: [], text: e.target.value })}
            placeholder={t('quiz.answerPlaceholder')}
            rows={3}
            className="w-full rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:ring-2 focus:ring-astral/50 focus:border-astral transition-colors duration-150 disabled:opacity-60 disabled:cursor-default"
          />
          {submitted && (
            <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-accent text-xs text-muted-foreground">
              <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              <span>{t('quiz.manualReview')}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** What became of the answers of the sitting before (lib/unsentExam.ts), on the start screen of both designs. */
function UnsentNote({ unsent }: { unsent: NonNullable<UnsentState> }) {
  const { t } = useTranslation();
  return (
    <p data-unsent={unsent.kind} role={unsent.kind === "refused" || unsent.kind === "held" ? "alert" : "status"} className="m-0">
      {t(`quiz.unsent.${unsent.kind}`)}
      {(unsent.kind === "refused" || unsent.kind === "held") && unsent.message ? <> <bdi>{unsent.message}</bdi></> : null}
      {(unsent.kind === "retrying" || unsent.kind === "held") && (
        <> <button type="button" data-send-now disabled={unsent.busy} onClick={unsent.sendNow} className="font-bold underline cursor-pointer disabled:cursor-default disabled:opacity-60">
          {unsent.busy ? t('quiz.sendingNow') : t('quiz.sendNow')}
        </button></>
      )}
    </p>
  );
}

// ── Start Screen ──────────────────────────────────────────────────────────────

function StartScreen({
  title,
  description,
  type,
  questionCount,
  timeLimit,
  lastAttempt,
  attemptsLeft,
  blocked,
  refusal,
  notice,
  starting,
  startFailed,
  unsent,
  unsentWaits,
  onStart,
}: {
  title: string;
  description?: string;
  type: string;
  questionCount: number;
  timeLimit: number | null;
  /** coming back to a finished exam: the last result and the attempts left (null: no limit) */
  lastAttempt?: AssessmentLastAttempt | null;
  attemptsLeft?: number | null;
  /** the server refuses a new start (attempts used up, or closed) */
  blocked?: boolean;
  /** the server's reason when the start call itself was refused (shown; Start is disabled, no questions) */
  refusal?: string | null;
  /** stands in place of the Start button: the exam cannot be started on these screens */
  notice?: ReactNode;
  /** a timed exam opens only when the server confirmed its start: waiting for it, or it could not be reached */
  starting?: boolean;
  startFailed?: boolean;
  /** the answers of the sitting before, not sent yet or just sent; nothing starts while they wait */
  unsent?: ReactNode;
  unsentWaits?: boolean;
  onStart: () => void;
}) {
  const isExam = type === "EXAM";
  const { t } = useTranslation();
  const last = lastAttempt ? lastResultView(lastAttempt) : null;
  return (
    <div className="flex flex-col items-center justify-center py-12 px-4 max-w-md mx-auto text-center space-y-6">
      <div className={`w-20 h-20 rounded-2xl flex items-center justify-center ${isExam ? "bg-red-100 dark:bg-red-950/50" : "bg-astral/10"}`}>
        <ClipboardList className={`w-10 h-10 ${isExam ? "text-red-600 dark:text-red-400" : "text-astral"}`} />
      </div>

      <div>
        <span className={`text-xs font-bold px-3 py-1 rounded-full ${isExam ? "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-400" : "bg-astral/10 text-astral"}`}>
          {isExam ? t('quiz.typeExam') : t('quiz.typeQuizShort')}
        </span>
        <h1 className="text-xl font-bold text-foreground mt-3 leading-snug"><span dir="auto">{title}</span></h1>
        {description && (
          <p className="text-sm text-muted-foreground mt-2 leading-relaxed"><span dir="auto">{description}</span></p>
        )}
      </div>

      {lastAttempt && last && (
        <div data-last-result className="w-full rounded-xl bg-accent px-4 py-3 space-y-1">
          <p className="text-xs text-muted-foreground">{t('quiz.last.title')}</p>
          <p className="text-lg font-bold text-foreground">
            {last.total !== null ? t('quiz.last.score', { awarded: last.awarded, total: last.total, pct: last.pct }) : `${last.pct}%`}
          </p>
          {lastAttempt.passed !== null && (
            <p className={`text-xs font-bold ${lastAttempt.passed ? "text-[var(--status-good)]" : "text-[var(--status-bad)]"}`}>{t(lastAttempt.passed ? 'quiz.last.passed' : 'quiz.last.failed')}</p>
          )}
          {last.pending && <p className="text-xs text-muted-foreground">{t('quiz.last.pending')}</p>}
          {last.date && <p className="text-xs text-muted-foreground">{t('quiz.last.date', { date: last.date })}</p>}
          {attemptsLeft !== null && attemptsLeft !== undefined && (
            <p data-attempts-left={attemptsLeft} className="text-sm font-semibold text-foreground">{t('quiz.last.left', { count: attemptsLeft })}</p>
          )}
        </div>
      )}

      <div className="flex items-center gap-6 text-sm">
        <div className="flex flex-col items-center gap-1">
          <span className="text-2xl font-bold text-foreground">{questionCount}</span>
          <span className="text-muted-foreground text-xs">{t('quiz.questionUnit')}</span>
        </div>
        {timeLimit && (
          <>
            <div className="w-px h-10 bg-border" />
            <div className="flex flex-col items-center gap-1">
              <span className="text-2xl font-bold text-foreground">{timeLimit}</span>
              <span className="text-muted-foreground text-xs">{t('quiz.minuteUnit')}</span>
            </div>
          </>
        )}
      </div>

      <div className="w-full space-y-2 text-xs text-muted-foreground bg-accent px-4 py-3 rounded-xl text-start">
        {timeLimit && <p>{t('quiz.rule.timer')}</p>}
        <p>{t('quiz.rule.answerAll')}</p>
        <p>{t('quiz.rule.mark')}</p>
      </div>

      {blocked && lastAttempt && !refusal && <p className="text-xs text-muted-foreground">{t('quiz.blocked.attemptsUsedUp')}</p>}
      {refusal && <p data-start-refused role="alert" className="text-sm font-semibold text-[var(--status-bad)]">{refusal}</p>}
      {startFailed && !refusal && <p data-start-failed role="alert" className="text-sm font-semibold text-[var(--status-bad)]">{t('quiz.startFailed')}</p>}
      {unsent && <div className="w-full rounded-xl bg-accent px-4 py-3 text-sm font-semibold text-foreground">{unsent}</div>}
      {notice ?? <button
        onClick={onStart}
        aria-busy={starting}
        disabled={blocked || !!refusal || starting || unsentWaits}
        className="w-full py-3.5 rounded-xl bg-atlantic text-concrete-white font-bold text-base hover:bg-astral transition-colors duration-200 cursor-pointer shadow-md shadow-atlantic/20 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {starting ? t('quiz.starting') : startFailed ? t('quiz.startAgain') : lastAttempt ? t('quiz.last.again') : t('quiz.start')}
      </button>}
    </div>
  );
}

// ── Results Screen ────────────────────────────────────────────────────────────

function ResultsScreen({
  correct,
  total,
  rewriteCount,
  courseId,
  onRetry,
}: {
  correct: number;
  total: number;
  rewriteCount: number;
  courseId: number;
  onRetry: () => void;
}) {
  const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
  const { t } = useTranslation();
  const circumference = 2 * Math.PI * 42;
  const color = pct >= 70 ? "text-green-500" : pct >= 50 ? "text-gold" : "text-red-500";
  const strokeColor = pct >= 70 ? "var(--status-good)" : pct >= 50 ? "var(--status-warn)" : "var(--status-bad)";

  return (
    <div className="flex flex-col items-center py-10 px-4 max-w-sm mx-auto text-center space-y-6">
      <div className="relative w-36 h-36">
        <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="42" fill="none" stroke="currentColor" strokeWidth="8" className="text-accent" />
          <circle
            cx="50" cy="50" r="42" fill="none" strokeWidth="8"
            strokeLinecap="round" strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - pct / 100)}
            style={{ stroke: strokeColor, transition: "stroke-dashoffset 1s ease" }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className={`text-3xl font-bold ${color}`}>{pct}%</span>
          <span className="text-xs text-muted-foreground">{correct}/{total}</span>
        </div>
      </div>

      <div>
        <p className={`text-lg font-bold ${color}`}>
          {pct >= 70 ? t('quiz.result.excellent') : pct >= 50 ? t('quiz.result.good') : t('quiz.result.review')}
        </p>
        {rewriteCount > 0 && (
          <p className="text-xs text-muted-foreground mt-2">
            {t('quiz.rewrite', { count: rewriteCount })}
          </p>
        )}
      </div>

      <div className="flex gap-3 w-full">
        <button
          onClick={onRetry}
          className="flex-1 py-2.5 rounded-xl border border-border text-sm font-medium text-foreground hover:bg-accent transition-colors duration-150 cursor-pointer"
        >
          {t('quiz.retry')}
        </button>
        <Link
          to={`/courses/${courseId}`}
          className="flex-1 py-2.5 rounded-xl bg-atlantic text-concrete-white text-sm font-bold hover:bg-astral transition-colors duration-200 cursor-pointer text-center"
        >
          {t('lecture.backToCourse')}
        </Link>
      </div>
    </div>
  );
}

/** A refused start (HTTP 403 from the start call: exam closed, attempts used up): the server's code and reason. A
 *  network error or a 5xx is not a refusal: the page keeps its old behaviour for those. */
function refusalOf(res: unknown): { code: string | null; detail: string } | null {
  const error = res && typeof res === "object" && "error" in res ? (res as { error?: unknown }).error : undefined;
  if (!error || typeof error !== "object" || (error as { status?: unknown }).status !== 403) return null;
  const body = (error as { data?: unknown }).data;
  const data = body && typeof body === "object" ? (body as { detail?: unknown; code?: unknown }) : {};
  return { code: typeof data.code === "string" ? data.code : null, detail: typeof data.detail === "string" ? data.detail : "" };
}

/** How long a timed exam waits for the answer to its start before it offers to try again (the server keeps the same start). */
const NO_QUESTIONS: Question[] = [];
const START_WAIT_MS = 20_000;
const timedOut = () => new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), START_WAIT_MS));

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function AssessmentPage() {
  const { courseId, assessmentId } = useParams<{ courseId: string; assessmentId: string }>();
  const cId = Number(courseId);
  const aId = Number(assessmentId);

  const { data: course } = useGetCourseQuery(cId);
  const { data: me } = useMeQuery();
  const { t } = useTranslation();
  const { data: assessment, isLoading, isError, error: loadError, refetch } = useGetAssessmentDirectQuery({ courseId: cId, assessmentId: aId });
  const [submitAssessment] = useSubmitAssessmentMutation();
  const [startAssessment] = useStartAssessmentMutation();

  const [phase, setPhase] = useState<Phase>("start");
  const [answers, setAnswers] = useState<Record<number, Answer>>({});
  const [marked, setMarked] = useState<Record<number, boolean>>({});
  /** Speaking questions whose recorder is paused (minutes used up), as the open question reports it */
  const [paused, setPaused] = useState<Record<number, boolean>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [submitError, setSubmitError] = useState<number[] | null>(null);
  const [startTime, setStartTime] = useState<number>(0);
  const [submitResult, setResult] = useState<AssessmentAttemptResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** the last submit did not go through (lib/submitRetry.ts) */
  const [sendFail, setSendFail] = useState<SendProblem | null>(null);
  // The server refused the start call itself (exam closed, attempts used up in another tab): its reason, shown on
  // the start screen. The question form is never shown for a sitting the server did not open.
  const [startRefusal, setStartRefusal] = useState<{ code: string | null; detail: string } | null>(null);

  // Nothing about an attempt starts until the server config has answered (the ui_v2 choice is made then):
  // the start does nothing and no timer runs while it is loading (docs/design/redesign.md §6.2).
  const configReady = useUiVersion() !== "loading";
  // The redesigned screens (ui_v2): the same state, timer, submit and review below, drawn by ExamV2. The
  // version is held while the exam is open (lib/uiVersion.ts), so the screens never swap mid-exam.
  const v2 = useUiVersion() === "v2";
  useExamRunning(phase !== "start");
  // The student chose to finish a running exam on the current screens, which have no recorder (SpeakingBlocked).
  // Speaking recordings sent with an earlier sitting on this page: they never answer the next one (lib/assessment.ts).
  const [sentRecordings, setSentRecordings] = useState<number[]>([]);
  const [goOnWithout, setGoOnWithout] = useState(false);
  // A timed exam: its questions come with the start answer (the server sends none before), and the exam opens only then.
  // They stay for the review after the submit, when the server sends none again. Any other exam uses its own.
  const [sittingQuestions, setSittingQuestions] = useState<Question[] | null>(null);
  const [starting, setStarting] = useState(false);
  const [startFailed, setStartFailed] = useState(false);
  // An exam without a time limit draws from the query, so reading it again would replace what the student is
  // answering (a question switched off meanwhile: the next one slides under them). A photo renewal holds it as it was.
  const [held, setHeld] = useState<{ questions: Question[]; timeLimit: Assessment["time_limit"] } | null>(null);
  const holding = phase === "active" ? held : null;
  const examQuestions = sittingQuestions ?? holding?.questions ?? assessment?.questions ?? NO_QUESTIONS;
  const timeLimit = holding ? holding.timeLimit : assessment?.time_limit;
  // A question's photo link ends (a long exam, one question a page): the exam is read again, and only the new photo
  // links are taken from the answer, by question id. The questions and their order stay as the student has them.
  const renewPhoto = useCallback(async (questionId: number) => {
    if (phase === "active" && !sittingQuestions) setHeld((h) => h ?? { questions: examQuestions, timeLimit: assessment?.time_limit ?? null });
    const fresh = await refetch().unwrap();
    const links = new Map((fresh.questions ?? []).map((q) => [q.id, q.image]));
    const relink = (list: Question[]) => list.map((q) => (links.get(q.id) ? { ...q, image: links.get(q.id)! } : q));
    setSittingQuestions((list) => list && relink(list));
    setHeld((h) => h && { ...h, questions: relink(h.questions) });
    return mediaUrl(links.get(questionId));
  }, [phase, sittingQuestions, examQuestions, assessment?.time_limit, refetch]);
  // v2 only: the course tree names the exam's unit (Exam board chip and breadcrumb); the course page's call, cached
  const { data: tree } = useGetCourseTreeQuery(cId, { skip: !v2 || !assessment });
  const unitNode = tree && assessment ? unitOfLeaf(tree, "assessment", assessment.id) : null;
  const unitTitle = unitNode?.kind === "module" ? unitNode.item.title : null;
  const timeLimitSeconds = timeLimit ? timeLimit * 60 : null;
  const [serverClock, setServerClock] = useState<ServerClock | null>(null);
  const startToken = useRef(0);
  // the start call of this sitting: resolves to whether the server confirmed it
  const startCall = useRef<Promise<boolean> | null>(null);
  // The saved copy of this start's answers (lib/examDraft.ts): known once the server start answers.
  const [draftKey, setDraftKey] = useState<string | null>(null);
  // The server's started_at of the sitting being answered: sent with the submit so the server can tell a repeat of
  // this same sitting (second tab, double click) from a new one (QA I4). Empty when the start has not answered.
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const { left: timeLeft, fmt: timerFmt, expired } = useTimer(
    phase === "active" ? timeLimitSeconds : null,
    phase === "active" && configReady,
    phase === "active" ? serverClock : null,
  );

  const finalDuration = useRef<number | null>(null);
  // This sitting's name in every submit of it: the server knows a repeat by it when it has no start on record.
  const sitting = useRef<{ scope: DraftScope; key: SittingKey } | null>(null);
  const agreeOnKey = useCallback(() => {
    if (sitting.current) sitting.current.key = agreeSittingKey(sitting.current.scope, sitting.current.key);
  }, []);
  const handleSubmit = useCallback(async () => {
    if (submitting) return;
    setSubmitError(null);
    setSubmitting(true);
    // Once the time is up the exam took what it took: every later try sends the same number.
    const took = Math.round((Date.now() - startTime) / 1000);
    const duration = expired ? (finalDuration.current ??= took) : took;
    const payload: Record<number, { selected_choice_ids: number[]; text_answer: string; recording_id?: number }> = {};
    for (const [qid, ans] of Object.entries(answers)) {
      // a Speaking answer is the recording the student chose (AI Speaking Reviewer); no other answer carries the key
      payload[Number(qid)] = {
        selected_choice_ids: ans.selectedIds, text_answer: ans.text,
        ...(ans.recordingId !== undefined ? { recording_id: ans.recordingId } : {}),
      };
    }
    agreeOnKey();
    if (sitting.current) sentSittingKey(sitting.current.scope, sitting.current.key);
    const body: UnsentSubmit = {
      duration_seconds: duration, answers: payload,
      ...(startedAt ? { started_at: startedAt } : {}),
      ...(sitting.current ? { sitting_key: sitting.current.key.key } : {}),
    };
    // The time is up: these answers are final. Kept until the server took or refused them, also over a reload.
    const scope = sitting.current?.scope;
    if (expired && scope) keepUnsent(scope, body);
    try {
      // The server grades and returns the review; nothing is graded in the browser.
      const send = (b: UnsentSubmit) => submitAssessment({ courseId: cId, assessmentId: aId, ...b }).unwrap();
      const res = await (expired ? sendFinal(scope, body, send) : send(body));
      if (scope) dropUnsent(scope, body);
      if (draftKey) removeExamDraft(draftKey);   // submitted: the saved copy is not needed any more
      setDraftKey(null);
      setSendFail(null);
      setResult(res);
      const named = examQuestions.map((q) => q.speaking?.latest_recording_id);
      setSentRecordings((prev) => [...prev, ...[...named, ...Object.values(answers).map((a) => a.recordingId)].filter((id) => id != null)]);
      setPhase("submitted");
    } catch (error) {
      if (scope && settles(error)) dropUnsent(scope, body);
      setSendFail((before) => sendProblem(error, before, expired));
    } finally {
      setSubmitting(false);
    }
  }, [submitting, expired, startTime, answers, examQuestions, draftKey, startedAt, submitAssessment, cId, aId, agreeOnKey]);
  const submitNow = useRef(handleSubmit);
  useEffect(() => { submitNow.current = handleSubmit; });

  // Autosave: every change to the answers (and review marks) of the open start is kept in this browser, so a
  // reload or a return restores them (lib/examDraft.ts). Nothing is saved before the server start answers.
  useEffect(() => {
    if (phase !== "active" || !draftKey) return;
    saveExamDraft(draftKey, { answers, marked });
  }, [phase, draftKey, answers, marked]);

  // Answers of an earlier visit whose time ended before they reached the server: sent first, before a new start.
  const sendUnsent = useCallback((body: UnsentSubmit) => submitAssessment({ courseId: cId, assessmentId: aId, ...body }).unwrap(), [submitAssessment, cId, aId]);
  const unsent = useUnsentSubmit({ userId: me?.id ?? storedUserId() ?? "", courseId: cId, assessmentId: aId },
    phase === "start" && !starting && configReady && !isLoading, sendUnsent);
  const unsentWaits = unsent?.kind === "sending" || unsent?.kind === "retrying";

  // Timer expiry force-submits regardless of completion, as a timer callback (next tick), not synchronously inside the
  // effect; handleSubmit's own `submitting` guard prevents a double submit. When it fails, the wait before the next try
  // grows, and a refusal ends it: never one request after another (a whole class's time ends in the same second).
  useEffect(() => {
    if (!expired || phase !== "active" || submitting) return;
    if (sendFail?.kind === "refused" && sendFail.afterTime) return;
    const id = setTimeout(() => void submitNow.current(), sendFail?.kind === "retry" ? sendFail.waitMs : 0);
    return () => clearTimeout(id);
  }, [expired, phase, submitting, sendFail]);

  function handleStart() {
    if (!configReady) return;
    if (starting || unsentWaits) return;
    const waits = !!timeLimitSeconds;   // opened by openSitting, once the server confirmed the start
    setStarting(waits);
    setStartFailed(false);
    if (!waits) setPhase("active");
    setCurrentIdx(0);
    setHeld(null);
    setAnswers({});
    setMarked({});
    setSendFail(null);
    setSubmitError(null);
    setStartTime(Date.now());
    finalDuration.current = null;
    const scope = { userId: me?.id ?? storedUserId() ?? "", courseId: cId, assessmentId: aId };
    sitting.current = { scope, key: openSittingKey(scope) };
    setTimeout(agreeOnKey, 1000);   // another tab that started in the same moment has stored its key by now
    startCall.current = openSitting(waits);
  }

  function openSitting(waits = false): Promise<boolean> {
    // Server start record (the server enforces the time limit from it). A timed exam opens only when it is confirmed
    // (`waits`: its questions come with the answer; without one the student can try again). An exam without a time limit
    // does not wait for it and a failure changes nothing on screen; only a Speaking recording waits for it (confirmStart).
    // Every exam screen (v1 here, and any v2 one) must make this call when the student starts.
    // SEC-3b: once it answers, the visible clock counts down to the server's started_at + time limit (a reload
    // resumes the same start, so the clock resumes too). No answer / no deadline: the local countdown stays.
    // Answers survive a reload: the server returns the same start while it is open, so its started_at keys the
    // saved answers. They are restored here, in the same update as the clock, so an auto-submit that follows at
    // once (a reload inside the grace, 0 s left) sends the restored answers, never an empty attempt. A new start
    // has a new started_at: nothing old is restored into it, and older saved copies are dropped.
    const token = ++startToken.current;
    setServerClock(null);
    setDraftKey(null);
    setStartedAt(null);
    setStartRefusal(null);
    const userId = me?.id ?? storedUserId();
    const call = Promise.resolve(startAssessment({ courseId: cId, assessmentId: aId }));
    return (waits ? Promise.race([call, timedOut()]) : call).then((res) => {
      if (token !== startToken.current) return false;   // a newer start (or retry) owns the clock
      setStarting(false);
      const refused = refusalOf(res);
      if (refused) {
        // The server will not take answers for this sitting: back to the start screen with its reason, nothing typed is kept.
        setPhase("start");
        setAnswers({});
        setMarked({});
        setSubmitError(null);
        setServerClock(null);
        setStartRefusal({ code: refused.code, detail: refused.detail || t('quiz.blocked.refused') });
        return false;
      }
      // the page was loaded before this start: the teacher may have added speaking minutes since
      if (assessment?.questions?.some((q) => q.question_type === "SPEAKING")) void refetch();
      const data = res && typeof res === "object" && "data" in res ? res.data : undefined;
      if (waits) {
        if (!data?.started_at) {
          setStartFailed(true);
          return false;
        }
        setSittingQuestions(data.questions ?? null);
        setStartTime(Date.now());
        setPhase("active");
      }
      setStartedAt(data && typeof data.started_at === "string" && data.started_at ? data.started_at : null);
      if (data && typeof data.started_at === "string" && data.started_at && userId != null) {
        const scope = { userId, courseId: cId, assessmentId: aId };
        if (sitting.current) sitting.current.key = confirmSittingKey(sitting.current.scope, sitting.current.key, data.started_at);
        const key = examDraftKey(scope, data.started_at);
        pruneExamDrafts(scope, key);
        const saved = loadExamDraft(key);
        if (saved) {
          // Anything answered on this page before the start answered wins over the saved copy.
          setAnswers((prev) => ({ ...saved.answers, ...prev }));
          setMarked((prev) => ({ ...saved.marked, ...prev }));
        }
        setDraftKey(key);
      }
      setServerClock(serverClockFrom(data, performance.now()));
      return !!data?.started_at;
    });
  }

  /** Before a recording is sent: the server counts only recordings made after the sitting's start, so wait for the start
   *  call, and make it again if it failed (the server returns the open start, it never opens a second one). */
  async function confirmStart(): Promise<boolean> {
    if (await startCall.current) return true;
    startCall.current = openSitting();
    return startCall.current;
  }

  const handlePaused = useCallback((id: number, on: boolean) => {
    setPaused((p) => (!!p[id] === on ? p : { ...p, [id]: on }));
  }, []);

  function handleRetry() {
    setGoOnWithout(false);
    setSittingQuestions(null);
    setHeld(null);
    setDraftKey(null);
    setStartedAt(null);
    setResult(null);
    setPhase("start");
    setAnswers({});
    setMarked({});
    setPaused({});
    setCurrentIdx(0);
    setSubmitError(null);
  }

  function handleAnswerChange(questionId: number, answer: Answer) {
    if (expired) {
      // The time is up: every try sends the answers as they were then. Only a recording sent before it, whose upload has
      // just finished, still joins its answer (nothing new can be recorded or sent: the question is locked).
      const id = answer.recordingId;
      if (id !== undefined) setAnswers((prev) => ({ ...prev, [questionId]: { ...(prev[questionId] ?? answer), recordingId: id } }));
      return;
    }
    setAnswers((prev) => ({ ...prev, [questionId]: answer }));
    if (submitError) setSubmitError(null);
  }

  function handleToggleMark(questionId: number) {
    setMarked((prev) => ({ ...prev, [questionId]: !prev[questionId] }));
  }

  function handleTrySubmit() {
    if (expired) {
      void handleSubmit();   // nothing can be answered any more: send what there is
      return;
    }
    const questions = withoutSent(examQuestions, sentRecordings);
    const unansweredNums = questions
      .map((q, i) => ({ q, i }))
      .filter(({ q }) => !isQuestionAnswered(q, answers[q.id]) && !canSubmitWithout(q, paused[q.id] || !v2))
      .map(({ i }) => i + 1);

    if (unansweredNums.length > 0) {
      setSubmitError(unansweredNums);
      // Navigate to first unanswered question
      setCurrentIdx(unansweredNums[0] - 1);
      return;
    }
    handleSubmit();
  }

  // The exam is read again after a submit. When that read fails (network, server down) the exam already here stays, and
  // so does the result: the marks are saved. Only a refusal (locked, expired, gone) closes the page, and never over the
  // result just given.
  const failed = isError && isRefusal(loadError) && !submitResult;

  const resending = expired && sendFail?.kind === "retry";
  const serverError = !sendFail || (submitting && !resending) ? null
    : resending ? t('quiz.sendRetrying')
    : (sendFail.kind === "refused" && sendFail.message) || t('quiz.sendFailed');
  const sendAction = resending
    ? <button type="button" data-send-now disabled={submitting} onClick={() => void handleSubmit()} className="font-bold underline cursor-pointer disabled:cursor-default disabled:opacity-60">
        {submitting ? t('quiz.sendingNow') : t('quiz.sendNow')}
      </button>
    : serverError && sendFail?.kind === "refused" && sendFail.handedIn
      ? <Link to="/results" className="font-bold underline">{t('quiz.myResults')}</Link> : null;

  if (isLoading && v2) {
    return (
      <DashboardLayout>
        <div className="flex flex-col gap-5" aria-busy="true">
          <Skeleton className="h-10 w-1/2" />
          <Skeleton className="mx-auto h-[420px] w-full max-w-[760px] rounded-[32px]" />
        </div>
      </DashboardLayout>
    );
  }

  if (isLoading) {
    return (
      <DashboardLayout>
        <div className="space-y-4 animate-pulse">
          <div className="h-8 w-1/2 bg-accent rounded-xl" />
          {[1, 2, 3].map((i) => <div key={i} className="h-32 bg-accent rounded-2xl" />)}
        </div>
      </DashboardLayout>
    );
  }

  // An exam that is being answered is never closed by a failed read, whatever its status: the submit's own answer decides
  // (access may end at the same moment, and the server still takes the answers of a running sitting).
  const closed = !assessment || (failed && phase !== "active");
  if (closed && (lockedByOf(loadError) || accessExpiredOf(loadError))) {
    return <DashboardLayout><AccessProblem courseId={cId} error={loadError} v2={v2} /></DashboardLayout>;
  }

  if (closed && v2) {
    return (
      <DashboardLayout>
        <EmptyState
          icon={<BookOpen className="h-7 w-7" />}
          title={t('quiz.notFound')}
          action={<Link to={`/courses/${cId}`} className={buttonClass("outline")}>{t('lecture.backToCourse')}</Link>}
        />
      </DashboardLayout>
    );
  }

  if (closed) {
    return (
      <DashboardLayout>
        <div className="flex flex-col items-center justify-center py-24 border border-dashed border-border rounded-2xl text-muted-foreground">
          <BookOpen className="w-12 h-12 mb-4 opacity-30" />
          <p className="font-medium">{t('quiz.notFound')}</p>
          <Link to={`/courses/${cId}`} className="mt-3 text-sm text-gold hover:underline cursor-pointer">
            {t('lecture.backToCourse')}
          </Link>
        </div>
      </DashboardLayout>
    );
  }

  const result = finalResult(submitResult, assessment.last_attempt);
  const questions = phase === "submitted"
    ? withReview(examQuestions, result) : withoutSent(withReview(examQuestions, result), sentRecordings);
  // before the start a timed exam has no questions here, only their number
  const questionCount = questions.length || (assessment.question_count ?? 0);
  const correct = result?.score ?? 0;
  const total = result?.total_scoreable ?? 0;
  const rewriteCount = questions.filter((q) => q.question_type === "SHORT_ANSWER").length;
  const answeredCount = questions.filter((q) => isQuestionAnswered(q, answers[q.id])).length;
  const isExam = assessment.assessment_type === "EXAM";
  const currentQuestion = questions[currentIdx];

  // Only the redesigned screens can draw a Speaking question. The current ones are shown when ui_v2 is off, and also when
  // the config request failed (lib/uiVersion.ts): such an exam could be started but never answered or submitted, with its
  // timer running. So it is not started at all; one that is already running may be finished without the recorder.
  const speakingNotice = configReady && !v2 && !goOnWithout && (assessment.has_speaking ?? questions.some((q) => q.question_type === "SPEAKING"))
    ? <SpeakingBlocked courseId={cId} onContinue={assessment.availability?.can_resume ? () => { setGoOnWithout(true); handleStart(); } : undefined} />
    : null;

  if (v2) {
    const crumbs = [
      { label: t('nav.courses'), to: "/courses" },
      { label: course?.title ?? "…", to: `/courses/${cId}` },
      ...(unitTitle && unitNode ? [{ label: unitTitle, to: `/courses/${cId}/modules/${unitNode.item.id}` }] : []),
      { label: assessment.title },
    ];
    // Exam board: the focus layout (no app nav), its bar the back + breadcrumb
    return (
      <RenewQuestionPhoto.Provider value={renewPhoto}>
      <FocusShellV2 bar={<ExamCrumbsV2 back={`/courses/${cId}`} crumbs={crumbs} />}>
        {/* Identity watermark over the whole exam (start, questions and results), rendered at the top level of
            the page through a portal into document.body (docs/design/redesign.md §4.1). */}
        <MovingWatermark fixed raised text={watermarkText(me)} intervalMs={4500} />
        <div className="flex flex-col gap-6">

          {phase === "start" && (
            <ExamStartV2
              title={assessment.title}
              description={assessment.description || undefined}
              isExam={isExam}
              questionCount={questionCount}
              timeLimit={assessment.time_limit}
              unit={unitTitle}
              maxAttempts={assessment.max_attempts}
              passMarkPct={assessment.pass_mark_pct}
              closesAt={assessment.closes_at}
              blockedReason={assessment.availability && !assessment.availability.can_start && !assessment.availability.can_resume
                ? assessment.availability.blocked_reason ?? "closed" : null}
              refusal={startRefusal?.detail}
              lastAttempt={assessment.last_attempt}
              attemptsLeft={assessment.availability?.attempts_left}
              starting={starting}
              startFailed={startFailed}
              unsent={unsent ? <UnsentNote unsent={unsent} /> : null}
              unsentWaits={unsentWaits}
              onStart={handleStart}
            />
          )}

          {phase === "active" && (
            <ExamActiveV2
              title={assessment.title}
              isExam={isExam}
              questions={questions}
              answers={answers}
              marked={marked}
              currentIdx={currentIdx}
              onNavigate={setCurrentIdx}
              onAnswer={handleAnswerChange}
              onMark={handleToggleMark}
              onPaused={handlePaused}
              sittingStart={startedAt}
              confirmStart={confirmStart}
              onTrySubmit={handleTrySubmit}
              submitError={submitError}
              locked={expired}
              serverError={serverError}
              sendAction={sendAction}
              submitting={submitting}
              timerFmt={timerFmt}
              timeLeft={timeLeft}
            />
          )}

          {phase === "submitted" && (
            <>
              <ExamResultV2
                title={assessment.title}
                correct={correct}
                total={total}
                final={result?.review_status === "REVIEWED"
                  ? { pct: result.score_pct, awarded: Number(result.marks_awarded), total: Number(result.total_marks) } : null}
                rewriteCount={rewriteCount}
                courseId={cId}
                onRetry={handleRetry}
                scoreLine={result && (
                  <p className="m-0 text-[15px] font-bold text-ui-ink">
                    {t('quiz.score', { awarded: Number(result.marks_awarded), total: Number(result.gradable_marks) })}
                    {Number(result.total_marks) !== Number(result.gradable_marks) && (
                      <span className="font-normal text-ui-ink-muted">{t('quiz.scoreNote', { total: Number(result.total_marks) })}</span>
                    )}
                  </p>
                )}
              />
              {result?.details_hidden ? (
                <DetailsHidden openAt={result.details_open_at} className="mx-auto w-full max-w-[560px] text-ui-ink-soft" />
              ) : (
              <section className="mx-auto flex w-full max-w-3xl flex-col gap-4" aria-labelledby="exam-review">
                <h2 id="exam-review" className="m-0 flex items-center gap-2 font-ui-display text-[18px] font-bold text-ui-ink">
                  <ClipboardList className="h-5 w-5 text-ui-accent-ink" /> {t('quiz.reviewAnswers')}
                </h2>
                {questions.map((q, i) => (
                  <QuestionCardV2
                    key={q.id}
                    question={q}
                    index={i}
                    answer={answers[q.id]}
                    submitted={true}
                    onSpeakingResult={() => { if (result?.review_status !== "REVIEWED") void refetch(); }}
                    marked={false}
                    onChange={() => {}}
                    onMark={() => {}}
                  />
                ))}
              </section>
              )}
            </>
          )}
        </div>
      </FocusShellV2>
      </RenewQuestionPhoto.Provider>
    );
  }

  return (
    <RenewQuestionPhoto.Provider value={renewPhoto}>
    <DashboardLayout>
      {/* Identity watermark over the whole exam (questions and results): any screenshot or
          recording shared during / after the exam shows whose account it came from. */}
      <MovingWatermark fixed text={watermarkText(me)} intervalMs={4500} />
      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-sm text-muted-foreground mb-5 flex-wrap">
        <Link to="/courses" className="hover:text-gold transition-colors duration-150 flex items-center gap-1 cursor-pointer">
          <ArrowRight className="w-4 h-4 ltr:rotate-180" />
          {t('nav.courses')}
        </Link>
        <span className="opacity-40">/</span>
        <Link to={`/courses/${cId}`} className="hover:text-gold transition-colors duration-150 cursor-pointer truncate max-w-40">
          <span dir="auto">{course?.title ?? "..."}</span>
        </Link>
        <span className="opacity-40">/</span>
        <span className="text-foreground font-medium truncate max-w-48"><span dir="auto">{assessment.title}</span></span>
      </nav>

      {/* START */}
      {phase === "start" && (
        <StartScreen
          title={assessment.title}
          description={assessment.description || undefined}
          type={assessment.assessment_type}
          questionCount={questionCount}
          timeLimit={assessment.time_limit}
          lastAttempt={assessment.last_attempt}
          attemptsLeft={assessment.availability?.attempts_left}
          blocked={!!assessment.last_attempt && !!assessment.availability && !assessment.availability.can_start && !assessment.availability.can_resume}
          refusal={startRefusal?.detail}
          notice={speakingNotice}
          starting={starting}
          startFailed={startFailed}
          unsent={unsent ? <UnsentNote unsent={unsent} /> : null}
          unsentWaits={unsentWaits}
          onStart={handleStart}
        />
      )}

      {/* RESULTS */}
      {phase === "submitted" && (
        <>
          {result && (
            <p className="text-center text-sm font-bold text-foreground mb-4">
              {t('quiz.score', { awarded: Number(result.marks_awarded), total: Number(result.gradable_marks) })}
              {Number(result.total_marks) !== Number(result.gradable_marks) && (
                <span className="text-muted-foreground font-normal">{t('quiz.scoreNote', { total: Number(result.total_marks) })}</span>
              )}
            </p>
          )}
          <ResultsScreen
            correct={correct}
            total={total}
            rewriteCount={rewriteCount}
            courseId={cId}
            onRetry={handleRetry}
          />
          {result?.details_hidden ? (
            <DetailsHidden openAt={result.details_open_at} className="mt-8 max-w-2xl mx-auto text-muted-foreground" />
          ) : (
          <div className="mt-8 space-y-4 max-w-2xl mx-auto">
            <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-gold" /> {t('quiz.reviewAnswers')}
            </h2>
            {questions.map((q, i) => (
              <QuestionCard
                key={q.id}
                question={q}
                index={i}
                answer={answers[q.id]}
                submitted={true}
                marked={false}
                onChange={() => {}}
                onMark={() => {}}
              />
            ))}
          </div>
          )}
        </>
      )}

      {/* ACTIVE */}
      {phase === "active" && (serverError || submitting) && (
        <div className={`mb-4 rounded-xl p-3 text-sm ${serverError ? "bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-400" : "bg-accent text-muted-foreground"}`}>
          {serverError ?? t('quiz.grading')} {sendAction}
        </div>
      )}
      {phase === "active" && (
        <div
          className="flex gap-5 items-start select-none"
          onCopy={(e) => e.preventDefault()}
          onCut={(e) => e.preventDefault()}
          onContextMenu={(e) => e.preventDefault()}
        >

          {/* ── Sidebar (RIGHT in RTL) ─────────────────────────────────── */}
          <div className="hidden lg:block w-60 flex-shrink-0">
            <div className="sticky top-4 space-y-3">
              <QuestionGrid
                questions={questions}
                answers={answers}
                marked={marked}
                currentIdx={currentIdx}
                onNavigate={setCurrentIdx}
              />

              {/* Marked count pill */}
              {Object.values(marked).filter(Boolean).length > 0 && (
                <div className="flex items-center justify-between px-3 py-2 bg-gold/10 border border-gold/30 rounded-xl text-xs">
                  <div className="flex items-center gap-1.5 text-gold">
                    <Bookmark className="w-3.5 h-3.5" />
                    <span>{t('quiz.markedForReview')}</span>
                  </div>
                  <span className="font-bold text-gold">{Object.values(marked).filter(Boolean).length}</span>
                </div>
              )}

              {/* Submit error */}
              {submitError && submitError.length > 0 && (
                <div className="bg-red-50 dark:bg-red-950/30 border border-red-300 dark:border-red-800 rounded-xl p-3 text-xs">
                  <div className="flex items-center gap-1.5 text-red-700 dark:text-red-400 font-bold mb-1.5">
                    <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                    {t('quiz.unansweredTitle')}
                  </div>
                  <p className="text-red-600 dark:text-red-400 leading-relaxed">
                    {submitError.join(t('common.listSeparator'))}
                  </p>
                </div>
              )}

              {/* Submit button */}
              <button
                onClick={handleTrySubmit}
                className={`w-full py-2.5 rounded-xl text-sm font-bold transition-all duration-200 cursor-pointer flex items-center justify-center gap-2 ${
                  answeredCount === questions.length
                    ? "bg-atlantic text-concrete-white hover:bg-astral shadow-md shadow-atlantic/20"
                    : "bg-accent text-muted-foreground border border-border hover:border-red-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30 dark:hover:text-red-400"
                }`}
              >
                <CheckCircle className="w-4 h-4" />
                {t('quiz.submit')}
              </button>
            </div>
          </div>

          {/* ── Main content (LEFT in RTL) ─────────────────────────────── */}
          <div className="flex-1 min-w-0 space-y-5">
            {/* Sticky header */}
            <div className="sticky top-0 z-10 bg-background/95 backdrop-blur-sm border-b border-border pb-3 pt-1 -mx-1 px-1">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="font-bold text-foreground text-sm line-clamp-1"><span dir="auto">{assessment.title}</span></p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {t('quiz.answeredOf', { count: answeredCount, total: questions.length })}
                  </p>
                </div>
                <div className="flex items-center gap-3 flex-shrink-0">
                  {timerFmt && (
                    <span className={`flex items-center gap-1.5 text-sm font-mono font-bold px-3 py-1.5 rounded-xl ${
                      timeLeft !== null && timeLeft < 120
                        ? "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-400"
                        : "bg-accent text-foreground"
                    }`}>
                      <Clock className="w-3.5 h-3.5" />
                      {timerFmt}
                    </span>
                  )}
                  <span className={`text-xs px-2.5 py-1 rounded-full font-bold ${
                    isExam
                      ? "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-400"
                      : "bg-astral/10 text-astral"
                  }`}>
                    {isExam ? t('quiz.typeExam') : t('quiz.typeQuiz')}
                  </span>
                </div>
              </div>

              {/* Progress bar */}
              <div className="mt-3 h-1.5 bg-accent rounded-full overflow-hidden">
                <div
                  className="h-full bg-astral rounded-full transition-all duration-300"
                  style={{ width: `${questions.length > 0 ? (answeredCount / questions.length) * 100 : 0}%` }}
                />
              </div>
            </div>

            {/* Submit error (mobile) */}
            {submitError && submitError.length > 0 && (
              <div className="lg:hidden flex items-start gap-2.5 px-4 py-3 bg-red-50 dark:bg-red-950/30 border border-red-300 dark:border-red-800 rounded-xl text-sm text-red-700 dark:text-red-400">
                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold mb-0.5">{t('quiz.mustAnswerAll')}</p>
                  <p className="text-xs">{t('quiz.unansweredList', { list: submitError.join(t('common.listSeparator')) })}</p>
                </div>
              </div>
            )}

            {/* Current question */}
            {currentQuestion && (
              <div data-exam-question inert={expired}>
              <QuestionCard
                key={currentQuestion.id}
                question={currentQuestion}
                index={currentIdx}
                answer={answers[currentQuestion.id]}
                submitted={false}
                marked={!!marked[currentQuestion.id]}
                onChange={(a) => handleAnswerChange(currentQuestion.id, a)}
                onMark={() => handleToggleMark(currentQuestion.id)}
              />
              </div>
            )}

            {/* Navigation */}
            <div className="flex items-center justify-between gap-3">
              <button
                onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                disabled={currentIdx === 0}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border text-sm font-medium text-foreground hover:bg-accent transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ChevronRight className="w-4 h-4 ltr:rotate-180" /> {t('quiz.prev')}
              </button>

              {/* Mobile dots */}
              <div className="lg:hidden flex items-center gap-1 flex-wrap justify-center flex-1">
                {questions.map((q, i) => {
                  const answered = isQuestionAnswered(q, answers[q.id]);
                  const isMarked = !!marked[q.id];
                  let dotCls = "bg-accent text-muted-foreground";
                  if (isMarked) dotCls = "bg-gold/20 text-gold";
                  else if (answered) dotCls = "bg-astral/20 text-astral";

                  return (
                    <button
                      key={q.id}
                      onClick={() => setCurrentIdx(i)}
                      className={`w-7 h-7 rounded-lg text-xs font-bold transition-all duration-150 cursor-pointer ${dotCls} ${
                        i === currentIdx ? "ring-2 ring-atlantic scale-110" : ""
                      }`}
                    >
                      {i + 1}
                    </button>
                  );
                })}
              </div>

              {currentIdx < questions.length - 1 ? (
                <button
                  onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border text-sm font-medium text-foreground hover:bg-accent transition-colors cursor-pointer"
                >
                  {t('quiz.next')} <ChevronLeft className="w-4 h-4 ltr:rotate-180" />
                </button>
              ) : (
                <button
                  onClick={handleTrySubmit}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-atlantic text-concrete-white text-sm font-bold hover:bg-astral transition-colors duration-200 cursor-pointer shadow-md shadow-atlantic/20"
                >
                  {t('quiz.submitShort')} <CheckCircle className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Mobile submit button (not on last question) */}
            {currentIdx < questions.length - 1 && (
              <div className="lg:hidden flex justify-center pt-1">
                <button
                  onClick={handleTrySubmit}
                  className={`flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-bold transition-colors duration-200 cursor-pointer ${
                    answeredCount === questions.length
                      ? "bg-atlantic text-concrete-white hover:bg-astral"
                      : "border border-border text-muted-foreground hover:text-foreground hover:bg-accent"
                  }`}
                >
                  <CheckCircle className="w-4 h-4" />
                  {t('quiz.submit')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </DashboardLayout>
    </RenewQuestionPhoto.Provider>
  );
}
