import { useState, useEffect, useCallback } from "react";
import { useParams, Link } from "react-router-dom";
import {
  ArrowRight,
  Clock,
  ClipboardList,
  CheckCircle,
  XCircle,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  BookOpen,
} from "lucide-react";
import {
  useGetAssessmentDirectQuery,
  useGetCourseQuery,
} from "@/services/coursesApi";
import { DashboardLayout } from "@/components/dashboard/DashboardLayout";
import type { Question } from "@/types/api";

// ── Types ──────────────────────────────────────────────────────────────────────

type Phase = "start" | "active" | "submitted";

interface Answer {
  selectedIds: number[];
  text: string;
}

// ── Score helpers ──────────────────────────────────────────────────────────────

function scoreQuestion(
  q: Question,
  answer: Answer | undefined,
): boolean | null {
  if (!answer) return null;
  if (q.question_type === "REWRITE") return null;

  if (q.question_type === "CHOICES" || q.question_type === "TRUE_FALSE") {
    const correct = q.choices.find((c) => c.is_correct);
    return correct?.id === answer.selectedIds[0];
  }

  if (q.question_type === "MULTI_CHOICES") {
    const correctIds = new Set(
      q.choices.filter((c) => c.is_correct).map((c) => c.id),
    );
    const selected = new Set(answer.selectedIds);
    return (
      correctIds.size === selected.size &&
      [...selected].every((id) => correctIds.has(id))
    );
  }

  return null;
}

function computeScore(questions: Question[], answers: Record<number, Answer>) {
  let correct = 0;
  let total = 0;
  for (const q of questions) {
    if (q.question_type === "REWRITE") continue;
    total++;
    if (scoreQuestion(q, answers[q.id]) === true) correct++;
  }
  return { correct, total };
}

// ── Timer ─────────────────────────────────────────────────────────────────────

function useTimer(seconds: number | null, active: boolean) {
  const [left, setLeft] = useState<number | null>(seconds);

  useEffect(() => {
    if (seconds !== null) setLeft(seconds);
  }, [seconds]);

  useEffect(() => {
    if (!active || left === null) return;
    if (left <= 0) return;
    const id = setInterval(
      () => setLeft((v) => (v !== null ? v - 1 : null)),
      1000,
    );
    return () => clearInterval(id);
  }, [active, left]);

  const fmt =
    left !== null
      ? `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`
      : null;

  return { left, fmt, expired: left !== null && left <= 0 };
}

// ── Question Components ────────────────────────────────────────────────────────

function ChoiceOption({
  id,
  text,
  selected,
  correct,
  wrong,
  disabled,
  onSelect,
}: {
  id: number;
  text: string;
  selected: boolean;
  correct?: boolean;
  wrong?: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  let cls =
    "border border-border bg-card text-foreground hover:border-astral hover:bg-astral/5";
  if (selected && !correct && !wrong)
    cls = "border-astral bg-astral/10 text-astral";
  if (correct)
    cls =
      "border-green-500 bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-400";
  if (wrong)
    cls =
      "border-red-400 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-400";

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSelect}
      className={`w-full text-right px-4 py-3 rounded-xl text-sm font-medium transition-all duration-150 cursor-pointer flex items-center gap-3 ${cls} ${disabled ? "cursor-default" : ""}`}
    >
      {correct && <CheckCircle className="w-4 h-4 flex-shrink-0" />}
      {wrong && <XCircle className="w-4 h-4 flex-shrink-0" />}
      {!correct && !wrong && (
        <span
          className={`w-5 h-5 rounded-full border-2 flex-shrink-0 flex items-center justify-center ${
            selected ? "border-astral bg-astral" : "border-border"
          }`}
        >
          {selected && <span className="w-2 h-2 rounded-full bg-white" />}
        </span>
      )}
      {text}
    </button>
  );
}

function QuestionCard({
  question,
  index,
  answer,
  submitted,
  onChange,
}: {
  question: Question;
  index: number;
  answer: Answer | undefined;
  submitted: boolean;
  onChange: (a: Answer) => void;
}) {
  const isCorrect = submitted ? scoreQuestion(question, answer) : null;
  const hasAnswer =
    answer && (answer.selectedIds.length > 0 || answer.text.trim() !== "");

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
        <div className="flex-1">
          <p className="text-sm font-semibold text-foreground leading-relaxed">
            {question.text}
          </p>
          {question.question_type === "MULTI_CHOICES" && (
            <p className="text-xs text-muted-foreground mt-1">
              اختر{" "}
              {question.max_selections
                ? `حتى ${question.max_selections}`
                : "أكثر من إجابة"}
            </p>
          )}
        </div>
      </div>

      {/* CHOICES / TRUE_FALSE */}
      {(question.question_type === "CHOICES" ||
        question.question_type === "TRUE_FALSE") && (
        <div className="space-y-2">
          {question.choices.map((choice) => {
            const sel = answer?.selectedIds.includes(choice.id) ?? false;
            const showCorrect = submitted && choice.is_correct;
            const showWrong = submitted && sel && !choice.is_correct;
            return (
              <ChoiceOption
                key={choice.id}
                id={choice.id}
                text={choice.text}
                selected={sel}
                correct={showCorrect}
                wrong={showWrong}
                disabled={submitted}
                onSelect={() =>
                  onChange({ selectedIds: [choice.id], text: "" })
                }
              />
            );
          })}
        </div>
      )}

      {/* MULTI_CHOICES */}
      {question.question_type === "MULTI_CHOICES" && (
        <div className="space-y-2">
          {question.choices.map((choice) => {
            const sel = answer?.selectedIds.includes(choice.id) ?? false;
            const showCorrect = submitted && choice.is_correct;
            const showWrong = submitted && sel && !choice.is_correct;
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
                className={`w-full text-right px-4 py-3 rounded-xl text-sm font-medium transition-all duration-150 flex items-center gap-3 cursor-pointer ${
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
                {choice.text}
              </button>
            );
          })}
        </div>
      )}

      {/* REWRITE */}
      {question.question_type === "REWRITE" && (
        <div className="space-y-2">
          <textarea
            disabled={submitted}
            value={answer?.text ?? ""}
            onChange={(e) =>
              onChange({ selectedIds: [], text: e.target.value })
            }
            placeholder="اكتب إجابتك هنا..."
            rows={3}
            className="w-full rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:ring-2 focus:ring-astral/50 focus:border-astral transition-colors duration-150 disabled:opacity-60 disabled:cursor-default"
          />
          {submitted && (
            <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-accent text-xs text-muted-foreground">
              <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              <span>يتطلب هذا السؤال مراجعة يدوية من المعلم</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Start Screen ───────────────────────────────────────────────────────────────

function StartScreen({
  title,
  type,
  questionCount,
  timeLimit,
  onStart,
}: {
  title: string;
  type: string;
  questionCount: number;
  timeLimit: number | null;
  onStart: () => void;
}) {
  const isExam = type === "EXAM";
  return (
    <div className="flex flex-col items-center justify-center py-12 px-4 max-w-md mx-auto text-center space-y-6">
      <div
        className={`w-20 h-20 rounded-2xl flex items-center justify-center ${
          isExam ? "bg-red-100 dark:bg-red-950/50" : "bg-astral/10"
        }`}
      >
        <ClipboardList
          className={`w-10 h-10 ${isExam ? "text-red-600 dark:text-red-400" : "text-astral"}`}
        />
      </div>

      <div>
        <span
          className={`text-xs font-bold px-3 py-1 rounded-full ${
            isExam
              ? "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-400"
              : "bg-astral/10 text-astral"
          }`}
        >
          {isExam ? "امتحان" : "اختبار قصير"}
        </span>
        <h1 className="text-xl font-bold text-foreground mt-3 leading-snug">
          {title}
        </h1>
      </div>

      <div className="flex items-center gap-6 text-sm">
        <div className="flex flex-col items-center gap-1">
          <span className="text-2xl font-bold text-foreground">
            {questionCount}
          </span>
          <span className="text-muted-foreground text-xs">سؤال</span>
        </div>
        {timeLimit && (
          <>
            <div className="w-px h-10 bg-border" />
            <div className="flex flex-col items-center gap-1">
              <span className="text-2xl font-bold text-foreground">
                {timeLimit}
              </span>
              <span className="text-muted-foreground text-xs">دقيقة</span>
            </div>
          </>
        )}
      </div>

      {timeLimit && (
        <p className="text-xs text-muted-foreground bg-accent px-4 py-2 rounded-xl">
          سيبدأ المؤقت فور الضغط على زر البدء
        </p>
      )}

      <button
        onClick={onStart}
        className="w-full py-3.5 rounded-xl bg-atlantic text-concrete-white font-bold text-base hover:bg-astral transition-colors duration-200 cursor-pointer shadow-md shadow-atlantic/20"
      >
        ابدأ الاختبار
      </button>
    </div>
  );
}

// ── Results Screen ─────────────────────────────────────────────────────────────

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
  const circumference = 2 * Math.PI * 42;
  const color =
    pct >= 70 ? "text-green-500" : pct >= 50 ? "text-gold" : "text-red-500";
  const strokeColor = pct >= 70 ? "#22c55e" : pct >= 50 ? "#c9922a" : "#ef4444";

  return (
    <div className="flex flex-col items-center py-10 px-4 max-w-sm mx-auto text-center space-y-6">
      {/* Circular score */}
      <div className="relative w-36 h-36">
        <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
          <circle
            cx="50"
            cy="50"
            r="42"
            fill="none"
            stroke="currentColor"
            strokeWidth="8"
            className="text-accent"
          />
          <circle
            cx="50"
            cy="50"
            r="42"
            fill="none"
            stroke={strokeColor}
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - pct / 100)}
            style={{ transition: "stroke-dashoffset 1s ease" }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className={`text-3xl font-bold ${color}`}>{pct}%</span>
          <span className="text-xs text-muted-foreground">
            {correct}/{total}
          </span>
        </div>
      </div>

      <div>
        <p className={`text-lg font-bold ${color}`}>
          {pct >= 70
            ? "أحسنت! نتيجة ممتازة"
            : pct >= 50
              ? "جيد! يمكنك التحسن"
              : "تحتاج لمزيد من المراجعة"}
        </p>
        {rewriteCount > 0 && (
          <p className="text-xs text-muted-foreground mt-2">
            * {rewriteCount}{" "}
            {rewriteCount === 1 ? "سؤال إعادة كتابة" : "أسئلة إعادة كتابة"}{" "}
            تحتاج مراجعة يدوية
          </p>
        )}
      </div>

      <div className="flex gap-3 w-full">
        <button
          onClick={onRetry}
          className="flex-1 py-2.5 rounded-xl border border-border text-sm font-medium text-foreground hover:bg-accent transition-colors duration-150 cursor-pointer"
        >
          إعادة المحاولة
        </button>
        <Link
          to={`/courses/${courseId}`}
          className="flex-1 py-2.5 rounded-xl bg-atlantic text-concrete-white text-sm font-bold hover:bg-astral transition-colors duration-200 cursor-pointer text-center"
        >
          العودة للكورس
        </Link>
      </div>
    </div>
  );
}

// ── Main Page ──────────────────────────────────────────────────────────────────

export default function AssessmentPage() {
  const { courseId, assessmentId } = useParams<{
    courseId: string;
    assessmentId: string;
  }>();
  const cId = Number(courseId);
  const aId = Number(assessmentId);

  const { data: course } = useGetCourseQuery(cId);
  const {
    data: assessment,
    isLoading,
    isError,
  } = useGetAssessmentDirectQuery({
    courseId: cId,
    assessmentId: aId,
  });

  const [phase, setPhase] = useState<Phase>("start");
  const [answers, setAnswers] = useState<Record<number, Answer>>({});
  const [currentIdx, setCurrentIdx] = useState(0);

  const timeLimitSeconds = assessment?.time_limit
    ? assessment.time_limit * 60
    : null;
  const {
    left: timeLeft,
    fmt: timerFmt,
    expired,
  } = useTimer(
    phase === "active" ? timeLimitSeconds : null,
    phase === "active",
  );

  // Auto-submit when timer expires
  const handleSubmit = useCallback(() => setPhase("submitted"), []);
  useEffect(() => {
    if (expired && phase === "active") handleSubmit();
  }, [expired, phase, handleSubmit]);

  function handleStart() {
    setPhase("active");
    setCurrentIdx(0);
    setAnswers({});
  }

  function handleRetry() {
    setPhase("start");
    setAnswers({});
    setCurrentIdx(0);
  }

  if (isLoading) {
    return (
      <DashboardLayout>
        <div className="space-y-4 animate-pulse max-w-2xl mx-auto">
          <div className="h-8 w-1/2 bg-accent rounded-xl" />
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-32 bg-accent rounded-2xl" />
          ))}
        </div>
      </DashboardLayout>
    );
  }

  if (isError || !assessment) {
    return (
      <DashboardLayout>
        <div className="flex flex-col items-center justify-center py-24 border border-dashed border-border rounded-2xl text-muted-foreground">
          <BookOpen className="w-12 h-12 mb-4 opacity-30" />
          <p className="font-medium">الاختبار غير موجود</p>
          <Link
            to={`/courses/${cId}`}
            className="mt-3 text-sm text-gold hover:underline cursor-pointer"
          >
            العودة للكورس
          </Link>
        </div>
      </DashboardLayout>
    );
  }

  const questions = assessment.questions ?? [];
  const { correct, total } = computeScore(questions, answers);
  const rewriteCount = questions.filter(
    (q) => q.question_type === "REWRITE",
  ).length;
  const answeredCount = Object.keys(answers).length;
  const isExam = assessment.assessment_type === "EXAM";

  const currentQuestion = questions[currentIdx];

  return (
    <DashboardLayout>
      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-sm text-muted-foreground mb-5 flex-wrap">
        <Link
          to="/courses"
          className="hover:text-gold transition-colors duration-150 flex items-center gap-1 cursor-pointer"
        >
          <ArrowRight className="w-4 h-4" />
          الكورسات
        </Link>
        <span className="opacity-40">/</span>
        <Link
          to={`/courses/${cId}`}
          className="hover:text-gold transition-colors duration-150 cursor-pointer truncate max-w-40"
        >
          {course?.title ?? "..."}
        </Link>
        <span className="opacity-40">/</span>
        <span className="text-foreground font-medium truncate max-w-48">
          {assessment.title}
        </span>
      </nav>

      {/* START SCREEN */}
      {phase === "start" && (
        <StartScreen
          title={assessment.title}
          type={assessment.assessment_type}
          questionCount={questions.length}
          timeLimit={assessment.time_limit}
          onStart={handleStart}
        />
      )}

      {/* RESULTS SCREEN */}
      {phase === "submitted" && (
        <>
          <ResultsScreen
            correct={correct}
            total={total}
            rewriteCount={rewriteCount}
            courseId={cId}
            onRetry={handleRetry}
          />
          {/* Review */}
          <div className="mt-8 space-y-4 max-w-2xl mx-auto">
            <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-gold" /> مراجعة الإجابات
            </h2>
            {questions.map((q, i) => (
              <QuestionCard
                key={q.id}
                question={q}
                index={i}
                answer={answers[q.id]}
                submitted={true}
                onChange={() => {}}
              />
            ))}
          </div>
        </>
      )}

      {/* ACTIVE QUIZ */}
      {phase === "active" && (
        <div className="max-w-2xl mx-auto space-y-5">
          {/* Sticky header */}
          <div className="sticky top-0 z-10 bg-background/95 backdrop-blur-sm border-b border-border pb-3 pt-1 -mx-1 px-1">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-bold text-foreground text-sm line-clamp-1">
                  {assessment.title}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {answeredCount} / {questions.length} سؤال تمت الإجابة
                </p>
              </div>
              <div className="flex items-center gap-3 flex-shrink-0">
                {timerFmt && (
                  <span
                    className={`flex items-center gap-1.5 text-sm font-mono font-bold px-3 py-1.5 rounded-xl ${
                      timeLeft !== null && timeLeft < 120
                        ? "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-400"
                        : "bg-accent text-foreground"
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    {timerFmt}
                  </span>
                )}
                <span
                  className={`text-xs px-2.5 py-1 rounded-full font-bold ${
                    isExam
                      ? "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-400"
                      : "bg-astral/10 text-astral"
                  }`}
                >
                  {isExam ? "امتحان" : "اختبار"}
                </span>
              </div>
            </div>

            {/* Progress bar */}
            <div className="mt-3 h-1.5 bg-accent rounded-full overflow-hidden">
              <div
                className="h-full bg-astral rounded-full transition-all duration-300"
                style={{
                  width: `${questions.length > 0 ? (answeredCount / questions.length) * 100 : 0}%`,
                }}
              />
            </div>
          </div>

          {/* Current question */}
          {currentQuestion && (
            <QuestionCard
              key={currentQuestion.id}
              question={currentQuestion}
              index={currentIdx}
              answer={answers[currentQuestion.id]}
              submitted={false}
              onChange={(a) =>
                setAnswers((prev) => ({ ...prev, [currentQuestion.id]: a }))
              }
            />
          )}

          {/* Navigation */}
          <div className="flex items-center justify-between gap-3">
            <button
              onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
              disabled={currentIdx === 0}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border text-sm font-medium text-foreground hover:bg-accent transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" /> السابق
            </button>

            {/* Question dots */}
            <div className="flex items-center gap-1.5 flex-wrap justify-center flex-1">
              {questions.map((q, i) => (
                <button
                  key={q.id}
                  onClick={() => setCurrentIdx(i)}
                  className={`w-7 h-7 rounded-lg text-xs font-bold transition-all duration-150 cursor-pointer ${
                    i === currentIdx
                      ? "bg-atlantic text-concrete-white scale-110"
                      : answers[q.id]?.selectedIds.length || answers[q.id]?.text
                        ? "bg-astral/20 text-astral"
                        : "bg-accent text-muted-foreground hover:bg-accent/80"
                  }`}
                >
                  {i + 1}
                </button>
              ))}
            </div>

            {currentIdx < questions.length - 1 ? (
              <button
                onClick={() =>
                  setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))
                }
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border text-sm font-medium text-foreground hover:bg-accent transition-colors cursor-pointer"
              >
                التالي <ChevronLeft className="w-4 h-4" />
              </button>
            ) : (
              <button
                onClick={handleSubmit}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-atlantic text-concrete-white text-sm font-bold hover:bg-astral transition-colors duration-200 cursor-pointer shadow-md shadow-atlantic/20"
              >
                إنهاء <CheckCircle className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Submit from any question */}
          {currentIdx < questions.length - 1 && (
            <div className="flex justify-center pt-2">
              <button
                onClick={handleSubmit}
                className="text-sm text-muted-foreground hover:text-foreground transition-colors cursor-pointer underline underline-offset-2"
              >
                إنهاء الاختبار مبكراً
              </button>
            </div>
          )}
        </div>
      )}
    </DashboardLayout>
  );
}
