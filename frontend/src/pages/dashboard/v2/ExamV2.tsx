/**
 * The exam screens of the redesign (ui_v2, docs/design/redesign.md §3.1, Exam mockup for the start screen, the
 * kit for the in-exam screens). Presentation only: AssessmentPage keeps every rule (one submit, the time-up
 * auto submit, the configReady guard, the server's review) and passes its state and handlers in. Nothing here
 * calls an API, starts a timer or grades an answer.
 */
import { useContext, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  AlertCircle, Bookmark, BookmarkCheck, Check, CheckCircle, ChevronLeft, ChevronRight, ClipboardList, Clock, XCircle,
} from "lucide-react";
import { Button, Card, Chip, IconBox, ProgressBar, buttonClass, type Crumb } from "@/components/kit";
import { cn } from "@/lib/utils";
import { isQuestionAnswered, scoreQuestion } from "@/lib/assessment";
import type { Question } from "@/types/api";
import type { AssessmentLastAttempt } from "@/types/api";
import { closesLine, lastResultView } from "./examRules";
import { SpeakingQuestionV2 } from "./speaking/SpeakingQuestionV2";
import { QuestionPhoto } from "@/components/QuestionPhoto";
import { RenewQuestionPhoto } from "@/lib/questionPhoto";

export interface ExamAnswer {
  selectedIds: number[];
  text: string;
  /** SPEAKING questions: the recording the student chose (AI Speaking Reviewer) */
  recordingId?: number;
}

const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";
function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return path.startsWith("http") ? path : `${API_URL}${path}`;
}

/** The rule lines are shared with the old screen, where they carry their own bullet. */
const ruleText = (s: string) => s.replace(/^•\s*/, "");

// ── Header: back and breadcrumb (the title is the h1 of each phase below) ───────

export function ExamCrumbsV2({ back, crumbs }: { back: string; crumbs: Crumb[] }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[22px] bg-ui-card shadow-ui-card px-4 py-3">
      <Link to={back} aria-label={t("kit.back")}
        className="flex h-11 w-11 flex-none items-center justify-center rounded-2xl border border-ui-line-strong text-ui-ink-soft hover:text-ui-primary-ink">
        <ChevronRight aria-hidden="true" className="h-5 w-5 ltr:rotate-180" />
      </Link>
      <nav data-watermark-clear aria-label={t("kit.breadcrumb")} className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-ui-ink-muted">
        {crumbs.map((c, i) => (
          <span key={i} className="flex min-w-0 items-center gap-2">
            {i > 0 && <span aria-hidden="true">/</span>}
            {c.to && i < crumbs.length - 1
              ? <Link to={c.to} className="truncate hover:text-ui-primary-ink"><span dir="auto">{c.label}</span></Link>
              : <span className="truncate font-semibold text-ui-ink" aria-current="page"><span dir="auto">{c.label}</span></span>}
          </span>
        ))}
      </nav>
    </div>
  );
}

// ── Start ─────────────────────────────────────────────────────────────────────

const TILE_COLS: Record<number, string> = { 1: "grid-cols-1", 2: "grid-cols-2", 3: "grid-cols-3", 4: "grid-cols-2 sm:grid-cols-4" };

function Tile({ value, label, name }: { value: ReactNode; label: string; name: string }) {
  return (
    <div data-tile={name} className="flex flex-col items-center gap-1 rounded-[18px] bg-ui-sunken px-2.5 py-4">
      <b className="font-ui-display text-[22px] text-ui-ink">{value}</b>
      <span className="text-[13px] text-ui-ink-muted">{label}</span>
    </div>
  );
}

/** Coming back to a finished exam: the last result, the attempts left, and (below) the Start button as "Try again". */
function LastResultV2({ last, attemptsLeft }: { last: AssessmentLastAttempt; attemptsLeft?: number | null }) {
  const { t } = useTranslation();
  const v = lastResultView(last);
  return (
    <section data-last-result aria-label={t("quiz.last.title")} className="flex w-full flex-col items-center gap-2 rounded-[18px] bg-ui-tint-primary px-5 py-4 text-center">
      <h2 className="m-0 text-[14px] font-semibold text-ui-ink-soft">{t("quiz.last.title")}</h2>
      <p className="m-0 font-ui-display text-[22px] font-bold text-ui-ink">
        {v.total !== null ? t("quiz.last.score", { awarded: v.awarded, total: v.total, pct: v.pct }) : `${v.pct}%`}
      </p>
      {last.passed !== null && (
        <Chip tone={last.passed ? "good" : "bad"} className="rounded-full px-3.5">{t(last.passed ? "quiz.last.passed" : "quiz.last.failed")}</Chip>
      )}
      {v.pending && <p className="m-0 text-[13px] text-ui-ink-muted">{t("quiz.last.pending")}</p>}
      {v.date && <p className="m-0 text-[13px] text-ui-ink-muted">{t("quiz.last.date", { date: v.date })}</p>}
      {attemptsLeft !== null && attemptsLeft !== undefined && (
        <p data-attempts-left={attemptsLeft} className="m-0 text-[14px] font-semibold text-ui-ink">{t("quiz.last.left", { count: attemptsLeft })}</p>
      )}
    </section>
  );
}

export function ExamStartV2({ title, description, isExam, questionCount, timeLimit, unit, maxAttempts, passMarkPct, closesAt, blockedReason, refusal, lastAttempt, attemptsLeft, starting, startFailed, unsent, unsentWaits, onStart }: {
  title: string;
  /** the unit that holds it (Exam board: "امتحان · الوحدة الأولى"); absent at the course root or without the tree */
  unit?: string | null;
  description?: string;
  isExam: boolean;
  questionCount: number;
  timeLimit: number | null;
  /** optional rules (PR 105); each tile or line shows only when the assessment has that rule */
  maxAttempts?: number | null;
  passMarkPct?: number | null;
  closesAt?: string | null;
  /** the server's availability for this student (PR 105): when set, Start is disabled and the reason shown */
  blockedReason?: "closed" | "attempts_used_up" | null;
  /** the server's own reason when the start call was refused: shown in place of the generic line, Start disabled */
  refusal?: string | null;
  /** the student's last submitted attempt here, and how many attempts remain (null: no limit) */
  lastAttempt?: AssessmentLastAttempt | null;
  attemptsLeft?: number | null;
  /** a timed exam opens only when the server confirmed its start: waiting for it, or it could not be reached */
  starting?: boolean;
  startFailed?: boolean;
  /** the answers of the sitting before, not sent yet or just sent; nothing starts while they wait */
  unsent?: ReactNode;
  unsentWaits?: boolean;
  onStart: () => void;
}) {
  const { t } = useTranslation();
  const rules = [...(timeLimit ? [t("quiz.rule.timer")] : []), t("quiz.rule.answerAll"), t("quiz.rule.mark")];
  const tiles = [
    <Tile key="q" name="questions" value={questionCount} label={t("quiz.questionUnit")} />,
    ...(timeLimit ? [<Tile key="d" name="duration" value={t("quiz.minutesShort", { count: timeLimit })} label={t("quiz.duration")} />] : []),
    ...(maxAttempts ? [<Tile key="a" name="attempts" value={maxAttempts} label={t("quiz.attemptsUnit", { count: maxAttempts })} />] : []),
    ...(passMarkPct ? [<Tile key="p" name="pass-mark" value={<span dir="ltr">{passMarkPct}%</span>} label={t("quiz.passMark")} />] : []),
  ];
  const closes = closesLine(closesAt);
  return (
    <Card className="mx-auto flex w-full max-w-[760px] flex-col items-center gap-5 px-5 py-8 shadow-ui sm:px-11 sm:py-10">
      <IconBox tone="accent" size="lg" className="h-[88px] w-[88px] rounded-[26px]">
        <ClipboardList className="h-10 w-10" />
      </IconBox>
      <Chip tone={isExam ? "bad" : "primary"} className="rounded-full px-3.5">
        {isExam ? t("quiz.typeExam") : t("quiz.typeQuizShort")}
        {unit ? <span data-unit> · <bdi>{unit}</bdi></span> : null}
      </Chip>
      <h1 data-watermark-clear className="m-0 text-center font-ui-display text-[26px] font-bold leading-snug text-ui-ink sm:text-[30px]"><span dir="auto">{title}</span></h1>
      {description && <p className="m-0 text-center text-[15px] leading-relaxed text-ui-ink-soft"><span dir="auto">{description}</span></p>}

      {lastAttempt && <LastResultV2 last={lastAttempt} attemptsLeft={attemptsLeft} />}
      <div className={`grid w-full gap-3 ${TILE_COLS[tiles.length]}`}>{tiles}</div>

      <ul className="m-0 flex w-full list-none flex-col gap-2.5 rounded-[18px] bg-ui-tint-primary px-5 py-4 text-[14.5px] text-ui-ink-soft">
        {rules.map((r) => (
          <li key={r} className="flex gap-2.5">
            <Check aria-hidden="true" className="mt-1 h-4 w-4 flex-none text-ui-primary-ink" />
            <span>{ruleText(r)}</span>
          </li>
        ))}
      </ul>

      {(blockedReason || refusal) && (
        <p data-blocked={blockedReason ?? "refused"} {...(refusal ? { "data-start-refused": true } : {})} role={refusal ? "alert" : "status"} className="m-0 w-full rounded-[14px] bg-ui-bad-bg px-4 py-3 text-center text-[14px] font-semibold text-ui-bad">
          {refusal ?? t(blockedReason === "closed" ? "quiz.blocked.closed" : "quiz.blocked.attemptsUsedUp")}
        </p>
      )}
      {startFailed && !blockedReason && !refusal && (
        <p data-start-failed role="alert" className="m-0 w-full rounded-[14px] bg-ui-bad-bg px-4 py-3 text-center text-[14px] font-semibold text-ui-bad">
          {t("quiz.startFailed")}
        </p>
      )}
      {unsent && <div className="w-full rounded-[14px] bg-ui-tint-primary px-4 py-3 text-center text-[14px] font-semibold text-ui-ink">{unsent}</div>}
      <Button onClick={onStart} aria-busy={starting} disabled={!!blockedReason || !!refusal || starting || unsentWaits} className="w-full rounded-[18px] py-4 text-[17px]">
        {starting ? t("quiz.starting") : startFailed ? t("quiz.startAgain") : lastAttempt ? t("quiz.last.again") : isExam ? t("quiz.startExam") : t("quiz.start")}
        <ChevronLeft aria-hidden="true" className="h-5 w-5 ltr:rotate-180" />
      </Button>
      {closes && (
        <p data-closes={closes.key} className="m-0 -mt-1 text-center text-[13px] text-ui-ink-muted">
          {t(closes.key, { date: closes.date, time: closes.time })}
        </p>
      )}
    </Card>
  );
}

// ── One question ──────────────────────────────────────────────────────────────

function choiceClass({ selected, correct, wrong }: { selected: boolean; correct: boolean; wrong: boolean }) {
  if (correct) return "border border-ui-good bg-ui-good-bg text-ui-good";
  if (wrong) return "border border-ui-bad bg-ui-bad-bg text-ui-bad";
  if (selected) return "border border-ui-primary bg-ui-tint-primary text-ui-primary-ink";
  return "border border-ui-line-strong bg-ui-card text-ui-ink hover:border-ui-primary-ink";
}

export function QuestionCardV2({ question, index, answer, submitted, sittingStart, confirmStart, marked, onChange, onMark, onNext, onPaused, onSpeakingResult }: {
  question: Question;
  index: number;
  answer: ExamAnswer | undefined;
  submitted: boolean;
  marked: boolean;
  onChange: (a: ExamAnswer) => void;
  onMark: () => void;
  /** a paused Speaking question offers "skip to next" */
  onNext?: () => void;
  /** after the submit: the AI finished a Speaking answer, so the exam's grade may be final now */
  onSpeakingResult?: () => void;
  /** the Speaking recorder is paused (minutes used up) or open again */
  onPaused?: (questionId: number, on: boolean) => void;
  /** the server's start of the sitting being answered */
  sittingStart?: string | null;
  /** resolves once the server confirmed that start (asks again if the call failed): a recording is sent only after it */
  confirmStart?: () => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const renewPhoto = useContext(RenewQuestionPhoto);
  // The same reveal rules as the old screen: verdicts only after submission, from the server's review.
  const isCorrect = submitted ? scoreQuestion(question) : null;
  const multi = question.question_type === "MULTI_SELECT";
  const single = question.question_type === "MCQ" || question.question_type === "TRUE_FALSE";

  // AI Speaking Reviewer: its own card (behind the ai_speaking feature, nothing without it)
  if (question.question_type === "SPEAKING") {
    return <SpeakingQuestionV2 question={question} index={index} answer={answer} marked={marked} onChange={onChange} onMark={onMark} onNext={onNext}
      submitted={submitted} sittingStart={sittingStart} confirmStart={confirmStart} onPaused={onPaused} onResult={submitted ? onSpeakingResult : undefined} />;
  }

  return (
    <Card
      className={cn(
        "flex flex-col gap-4 p-5 sm:p-6",
        submitted && isCorrect === true && "outline outline-[1.5px] -outline-offset-[1.5px] outline-ui-good",
        submitted && isCorrect === false && "outline outline-[1.5px] -outline-offset-[1.5px] outline-ui-bad",
      )}
    >
      <div className="flex items-start gap-3">
        <span
          className={cn(
            "flex h-9 w-9 flex-none items-center justify-center rounded-xl text-sm font-bold",
            !submitted && "bg-ui-primary text-ui-on-primary",
            submitted && isCorrect === true && "bg-ui-good-bg text-ui-good",
            submitted && isCorrect === false && "bg-ui-bad-bg text-ui-bad",
            submitted && isCorrect !== true && isCorrect !== false && "bg-ui-sunken text-ui-ink-soft",
          )}
        >
          {submitted && isCorrect === true ? <CheckCircle className="h-4 w-4" />
            : submitted && isCorrect === false ? <XCircle className="h-4 w-4" />
              : index + 1}
        </span>
        <div className="min-w-0 flex-1">
          <p className="m-0 text-[15.5px] font-semibold leading-relaxed text-ui-ink"><span dir="auto">{question.text}</span></p>
          <p className="m-0 mt-1 text-[13px] font-semibold text-ui-accent-ink">
            {submitted && question.marks_awarded !== undefined
              ? t("quiz.marksOf", { awarded: Number(question.marks_awarded), total: Number(question.marks) })
              : t("quiz.marks", { n: Number(question.marks) })}
          </p>
          {multi && (
            <p className="m-0 mt-1 text-[13px] text-ui-ink-muted">
              {question.max_selections ? t("quiz.chooseUpTo", { n: question.max_selections }) : t("quiz.chooseMany")}
            </p>
          )}
        </div>
        {!submitted && (
          <button
            type="button"
            onClick={onMark}
            title={marked ? t("quiz.unmark") : t("quiz.mark")}
            aria-label={marked ? t("quiz.unmark") : t("quiz.mark")}
            aria-pressed={marked}
            className={cn(
              "flex h-11 w-11 flex-none cursor-pointer items-center justify-center rounded-xl transition-colors",
              "focus-visible:outline-2 focus-visible:outline-ui-primary-ink",
              marked ? "bg-ui-tint-accent text-ui-accent-ink" : "bg-ui-sunken text-ui-ink-soft hover:text-ui-accent-ink",
            )}
          >
            {marked ? <BookmarkCheck className="h-5 w-5" /> : <Bookmark className="h-5 w-5" />}
          </button>
        )}
      </div>

      {question.image && (
        <div className="overflow-hidden rounded-2xl border border-ui-line bg-ui-sunken">
          <QuestionPhoto src={mediaUrl(question.image)!} alt={question.image_alt || t("quiz.questionImage")} className="max-h-96 w-full object-contain"
            renew={renewPhoto && (() => renewPhoto(question.id))} />
        </div>
      )}

      {(single || multi) && (
        <div className="flex flex-col gap-2.5">
          {question.choices.map((choice) => {
            const sel = answer?.selectedIds.includes(choice.id) ?? false;
            const correct = submitted && choice.is_correct === true;
            const wrong = submitted && sel && (choice.is_correct === false || (choice.is_correct === undefined && isCorrect === false));
            const maxReached = multi && !submitted && !sel && question.max_selections !== null
              && question.max_selections !== undefined && (answer?.selectedIds.length ?? 0) >= question.max_selections;
            return (
              <button
                key={choice.id}
                type="button"
                disabled={submitted || maxReached}
                onClick={() => {
                  if (single) { onChange({ selectedIds: [choice.id], text: "" }); return; }
                  const current = answer?.selectedIds ?? [];
                  onChange({ selectedIds: current.includes(choice.id) ? current.filter((id) => id !== choice.id) : [...current, choice.id], text: "" });
                }}
                className={cn(
                  "flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-2xl px-4 py-3 text-start text-[15px] font-medium transition-colors",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-primary-ink",
                  choiceClass({ selected: sel, correct, wrong }),
                  (submitted || maxReached) && "cursor-default",
                )}
              >
                {correct ? <CheckCircle className="h-5 w-5 flex-none" />
                  : wrong ? <XCircle className="h-5 w-5 flex-none" />
                    : (
                      <span className={cn(
                        "flex h-5 w-5 flex-none items-center justify-center border-2",
                        multi ? "rounded-md" : "rounded-full",
                        sel ? "border-ui-primary bg-ui-primary" : "border-ui-line-strong",
                      )}>
                        {sel && <span className={cn("h-2 w-2 bg-ui-on-primary", multi ? "rounded-sm" : "rounded-full")} />}
                      </span>
                    )}
                <span dir="auto">{choice.text}</span>
              </button>
            );
          })}
        </div>
      )}

      {question.question_type === "SHORT_ANSWER" && (
        <div className="flex flex-col gap-2">
          <textarea
            disabled={submitted}
            // an English answer is written from the left; empty: the page's own direction, for the placeholder
            dir={answer?.text ? "auto" : undefined}
            value={answer?.text ?? ""}
            onChange={(e) => onChange({ selectedIds: [], text: e.target.value })}
            placeholder={t("quiz.answerPlaceholder")}
            rows={3}
            className="w-full resize-none rounded-2xl border border-ui-line-strong bg-ui-card px-4 py-3 text-[15px] text-ui-ink placeholder:text-ui-ink-muted focus:border-ui-primary-ink focus:outline-none disabled:cursor-default disabled:opacity-60"
          />
          {submitted && (
            <div className="flex items-start gap-2 rounded-xl bg-ui-sunken px-3 py-2 text-[13px] text-ui-ink-soft">
              <AlertCircle className="mt-0.5 h-4 w-4 flex-none" />
              <span>{t("quiz.manualReview")}</span>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

// ── In the exam ───────────────────────────────────────────────────────────────

export function ExamActiveV2({
  title, isExam, questions, answers, marked, currentIdx, onNavigate, onAnswer, onMark, onPaused, sittingStart, confirmStart, onTrySubmit,
  submitError, locked, serverError, sendAction, submitting, timerFmt, timeLeft,
}: {
  title: string;
  isExam: boolean;
  questions: Question[];
  answers: Record<number, ExamAnswer>;
  marked: Record<number, boolean>;
  currentIdx: number;
  onNavigate: (idx: number) => void;
  onAnswer: (questionId: number, a: ExamAnswer) => void;
  onMark: (questionId: number) => void;
  onPaused?: (questionId: number, on: boolean) => void;
  /** the server's start of the sitting being answered */
  sittingStart?: string | null;
  /** resolves once the server confirmed that start (asks again if the call failed): a recording is sent only after it */
  confirmStart?: () => Promise<boolean>;
  onTrySubmit: () => void;
  submitError: number[] | null;
  /** the time is up: the question can be read, not answered */
  locked?: boolean;
  serverError: string | null;
  /** beside that message: send now, or the link to the results */
  sendAction?: ReactNode;
  submitting: boolean;
  timerFmt: string | null;
  timeLeft: number | null;
}) {
  const { t } = useTranslation();
  const answeredCount = questions.filter((q) => isQuestionAnswered(q, answers[q.id])).length;
  const remaining = questions.length - answeredCount;
  const markedCount = Object.values(marked).filter(Boolean).length;
  const current = questions[currentIdx];
  const last = currentIdx >= questions.length - 1;
  const allAnswered = answeredCount === questions.length;

  return (
    <div
      className="flex select-none flex-col gap-5"
      onCopy={(e) => e.preventDefault()}
      onCut={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Exam bar: what, how far, how long */}
      <Card className="sticky top-0 z-10 flex flex-col gap-3 px-5 py-4 shadow-ui">
        <div data-watermark-clear className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="m-0 line-clamp-1 font-ui-display text-[17px] font-bold text-ui-ink"><span dir="auto">{title}</span></h1>
            <p className="m-0 mt-0.5 text-[13px] text-ui-ink-muted">
              {t("quiz.answeredOf", { count: answeredCount, total: questions.length })}
            </p>
          </div>
          <div className="flex flex-none items-center gap-2.5">
            {timerFmt && (
              <Chip tone={timeLeft !== null && timeLeft < 120 ? "bad" : "neutral"} className="px-3 py-1.5 text-[15px] font-bold">
                <Clock aria-hidden="true" className="h-4 w-4" />
                <span dir="ltr" className="tabular-nums">{timerFmt}</span>
              </Chip>
            )}
            <Chip tone={isExam ? "bad" : "primary"}>{isExam ? t("quiz.typeExam") : t("quiz.typeQuiz")}</Chip>
          </div>
        </div>
        <ProgressBar value={answeredCount} max={questions.length || 1}
          label={t("quiz.answeredOf", { count: answeredCount, total: questions.length })} />
      </Card>

      {(serverError || submitting) && (
        <div role="status" className={cn("rounded-2xl px-4 py-3 text-[14px]", serverError ? "bg-ui-bad-bg text-ui-bad" : "bg-ui-sunken text-ui-ink-soft")}>
          {serverError ?? t("quiz.grading")} {sendAction}
        </div>
      )}

      {submitError && submitError.length > 0 && (
        <div role="alert" className="flex items-start gap-2.5 rounded-2xl bg-ui-bad-bg px-4 py-3 text-[14px] text-ui-bad">
          <AlertCircle className="mt-0.5 h-5 w-5 flex-none" />
          <div>
            <p className="m-0 font-bold">{t("quiz.mustAnswerAll")}</p>
            <p className="m-0 mt-0.5 text-[13px]">{t("quiz.unansweredList", { list: submitError.join(t("common.listSeparator")) })}</p>
          </div>
        </div>
      )}

      <div className="flex flex-col items-start gap-5 lg:flex-row">
        <div className="flex w-full min-w-0 flex-1 flex-col gap-4">
          {current && (
            <div data-exam-question inert={locked}>
            <QuestionCardV2
              key={current.id}
              question={current}
              index={currentIdx}
              answer={answers[current.id]}
              submitted={false}
              marked={!!marked[current.id]}
              onChange={(a) => onAnswer(current.id, a)}
              onMark={() => onMark(current.id)}
              onPaused={onPaused}
              sittingStart={sittingStart}
              confirmStart={confirmStart}
              onNext={last ? undefined : () => onNavigate(Math.min(questions.length - 1, currentIdx + 1))}
            />
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            <Button variant="outline" onClick={() => onNavigate(Math.max(0, currentIdx - 1))} disabled={currentIdx === 0}>
              <ChevronRight aria-hidden="true" className="h-4 w-4 ltr:rotate-180" /> {t("quiz.prev")}
            </Button>
            {last ? (
              <Button onClick={onTrySubmit}>
                {t("quiz.submitShort")} <CheckCircle aria-hidden="true" className="h-4 w-4" />
              </Button>
            ) : (
              <Button variant="outline" onClick={() => onNavigate(Math.min(questions.length - 1, currentIdx + 1))}>
                {t("quiz.next")} <ChevronLeft aria-hidden="true" className="h-4 w-4 ltr:rotate-180" />
              </Button>
            )}
          </div>
        </div>

        {/* Question map: every question, its state, and the submit */}
        <Card className="flex w-full flex-none flex-col gap-3 p-4 lg:sticky lg:top-28 lg:w-72">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-bold text-ui-ink">{t("quiz.questions")}</span>
            <span dir="ltr" className="text-[13px] font-bold tabular-nums text-ui-ink-soft">{answeredCount}/{questions.length}</span>
          </div>
          <div className="grid grid-cols-6 gap-2 lg:grid-cols-5">
            {questions.map((q, i) => {
              const answered = isQuestionAnswered(q, answers[q.id]);
              const isMarked = !!marked[q.id];
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => onNavigate(i)}
                  aria-label={t("quiz.goTo", { n: i + 1 })}
                  aria-current={i === currentIdx ? "step" : undefined}
                  className={cn(
                    "flex aspect-square min-h-10 cursor-pointer items-center justify-center rounded-xl text-[13px] font-bold transition-colors",
                    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-primary-ink",
                    isMarked ? "bg-ui-tint-accent text-ui-accent-ink"
                      : answered ? "bg-ui-primary text-ui-on-primary"
                        : "bg-ui-sunken text-ui-ink-soft hover:text-ui-ink",
                    i === currentIdx && "outline-2 outline-offset-2 outline-ui-primary-ink",
                  )}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
          <p className={cn("m-0 text-center text-[12.5px] font-medium", remaining > 0 ? "text-ui-ink-muted" : "text-ui-good")}>
            {remaining > 0 ? t("quiz.remaining", { count: remaining }) : t("quiz.allAnswered")}
          </p>
          <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 border-t border-ui-line pt-2.5 text-[11.5px] text-ui-ink-muted">
            <span className="flex items-center gap-1.5"><span className="h-3.5 w-3.5 flex-none rounded-md bg-ui-sunken outline outline-1 outline-ui-line-strong" />{t("quiz.legend.unanswered")}</span>
            <span className="flex items-center gap-1.5"><span className="h-3.5 w-3.5 flex-none rounded-md bg-ui-primary" />{t("quiz.legend.answered")}</span>
            <span className="flex items-center gap-1.5"><span className="h-3.5 w-3.5 flex-none rounded-md bg-ui-tint-accent outline outline-1 outline-ui-accent" />{t("quiz.legend.review")}</span>
            <span className="flex items-center gap-1.5"><span className="h-3.5 w-3.5 flex-none rounded-md outline-2 outline-ui-primary-ink" />{t("quiz.legend.current")}</span>
          </div>
          {markedCount > 0 && (
            <div className="flex items-center justify-between rounded-xl bg-ui-tint-accent px-3 py-2 text-[12.5px] text-ui-accent-ink">
              <span className="flex items-center gap-1.5"><Bookmark aria-hidden="true" className="h-3.5 w-3.5" />{t("quiz.markedForReview")}</span>
              <b>{markedCount}</b>
            </div>
          )}
          <Button variant={allAnswered ? "primary" : "outline"} onClick={onTrySubmit} className="w-full">
            <CheckCircle aria-hidden="true" className="h-4 w-4" /> {t("quiz.submit")}
          </Button>
        </Card>
      </div>
    </div>
  );
}

// ── After the submit ──────────────────────────────────────────────────────────

export function ExamResultV2({ title, correct, total, final, scoreLine, rewriteCount, courseId, onRetry }: {
  title: string;
  correct: number;
  total: number;
  /** the final grade, when it already covers every question (Speaking answers marked by the AI): marks, not a count */
  final?: { pct: number; awarded: number; total: number } | null;
  scoreLine: ReactNode;
  rewriteCount: number;
  courseId: number;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const pct = final ? Math.round(final.pct) : total > 0 ? Math.round((correct / total) * 100) : 0;
  const tone = pct >= 70 ? "text-ui-good" : pct >= 50 ? "text-ui-warn" : "text-ui-bad";
  const circumference = 2 * Math.PI * 42;
  return (
    <Card className="mx-auto flex w-full max-w-[560px] flex-col items-center gap-5 px-6 py-8 text-center">
      <h1 data-watermark-clear className="m-0 font-ui-display text-[22px] font-bold leading-snug text-ui-ink"><span dir="auto">{title}</span></h1>
      {scoreLine}
      <div className="relative h-36 w-36">
        <svg className="h-full w-full -rotate-90" viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="42" fill="none" stroke="currentColor" strokeWidth="8" className="text-ui-line" />
          <circle cx="50" cy="50" r="42" fill="none" stroke="currentColor" strokeWidth="8" strokeLinecap="round"
            strokeDasharray={circumference} strokeDashoffset={circumference * (1 - pct / 100)}
            className={tone} style={{ transition: "stroke-dashoffset 1s ease" }} />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span dir="ltr" className={cn("font-ui-display text-3xl font-bold", tone)}>{pct}%</span>
          <span dir="ltr" className="text-[13px] text-ui-ink-muted">{final ? `${final.awarded}/${final.total}` : `${correct}/${total}`}</span>
        </div>
      </div>
      <div>
        <p className={cn("m-0 text-lg font-bold", tone)}>
          {pct >= 70 ? t("quiz.result.excellent") : pct >= 50 ? t("quiz.result.good") : t("quiz.result.review")}
        </p>
        {rewriteCount > 0 && <p className="m-0 mt-2 text-[13px] text-ui-ink-muted">{t("quiz.rewrite", { count: rewriteCount })}</p>}
      </div>
      <div className="flex w-full flex-wrap gap-3">
        <Button variant="outline" onClick={onRetry} className="flex-1">{t("quiz.retry")}</Button>
        <Link to={`/courses/${courseId}`} className={buttonClass("primary", "flex-1")}>{t("lecture.backToCourse")}</Link>
      </div>
    </Card>
  );
}
