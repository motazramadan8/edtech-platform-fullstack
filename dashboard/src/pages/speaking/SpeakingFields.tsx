/**
 * The Speaking part of the question editor (screen 56, staff_ui_v2): reference text, max attempts, the recording
 * limit, the points per criterion with their total, and the live "≈ N seconds per attempt" estimate with the
 * course total. QuestionForm draws it in place of the choices when the type is Speaking (offered only while the
 * signed feature `ai_speaking` is on).
 */
import { Sparkles } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Chip, Field, Input, Select, Textarea } from "@/components/kit/ui";
import { FOCUS } from "@/components/kit/styles";
import { useGetSpeakingEstimateQuery, useGetSpeakingLocalesQuery, useGetSpeakingSettingsQuery, CRITERIA } from "@/services/speakingApi";
import { attemptSeconds, readingSeconds, wordCount } from "./estimate";
import { FALLBACK_LANGUAGES, isRtlLanguage } from "./languages";
import { useSpeakingEnabled } from "./useSpeakingEnabled";
import {
  ATTEMPT_OPTIONS, DEFAULT_RECORDING_SECONDS, MAX_RECORDING_SECONDS, MIN_RECORDING_SECONDS, num, speakingTotal, type SpeakingDraft,
} from "./speakingDraft";

function Ltr({ children, className }: { children: React.ReactNode; className?: string }) {
  return <bdi dir="ltr" className={cn("tabular-nums", className)}>{children}</bdi>;
}

function PointsBox({ value, label, onChange }: { value: string; label: string; onChange: (v: string) => void }) {
  return (
    <div className="flex h-[38px] w-[108px] shrink-0 items-center gap-2 rounded-xl border border-ui-line-strong bg-ui-card px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ui-primary-ink">
      <input type="number" min={0} step="0.5" inputMode="decimal" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}
        className="min-w-0 flex-1 border-0 bg-transparent p-0 text-sm font-medium tabular-nums text-ui-ink outline-none" />
      <span className="text-[12.5px] text-ui-ink-muted">{t("aiSpeaking.points")}</span>
    </div>
  );
}

function useDraftMath(draft: SpeakingDraft) {
  const maxSec = num(draft.max_recording_seconds) || DEFAULT_RECORDING_SECONDS;
  const attempts = num(draft.max_attempts);
  const words = wordCount(draft.reference_text);
  const reading = readingSeconds(draft.reference_text);
  const perAttempt = attemptSeconds(draft.reference_text, maxSec);
  return { maxSec, attempts, words, reading, perAttempt, perQuestion: perAttempt * attempts, total: speakingTotal(draft) };
}

/** Used while the list has not loaded (or failed): the academy's languages, so the teacher is never blocked. */
/** «لغة السؤال»: the language the question is assessed in, listed with native names. */
function LanguageField({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  const { data } = useGetSpeakingLocalesQuery();
  const options = data?.results?.length ? data.results : FALLBACK_LANGUAGES;
  const shown = options.some((o) => o.code === value) ? options : [{ code: value, native_name: value }, ...options];
  return (
    <Field label={t("aiSpeaking.language")} hint={t("aiSpeaking.languageHint")}>
      <Select value={value} onChange={(e) => onChange(e.target.value)} data-language>
        {shown.map((o) => <option key={o.code} value={o.code}>{o.native_name}</option>)}
      </Select>
    </Field>
  );
}

/** Reference text, max attempts, and the difficulty / marks / recording-limit row (before the topic row). */
export function SpeakingTop({ draft, onChange, difficulty, onDifficulty, difficulties }: {
  draft: SpeakingDraft;
  onChange: (d: SpeakingDraft) => void;
  difficulty: string;
  onDifficulty: (v: string) => void;
  difficulties: { value: string; label: string }[];
}) {
  const set = (patch: Partial<SpeakingDraft>) => onChange({ ...draft, ...patch });
  const { maxSec, words, reading, total } = useDraftMath(draft);
  const fits = reading <= maxSec;
  return (
    <>
      <LanguageField value={draft.language} onChange={(language) => set({ language })} />

      <Field label={t("aiSpeaking.referenceText")}
        hint={words ? t(fits ? "aiSpeaking.referenceFits" : "aiSpeaking.referenceLong", { words, seconds: reading, max: maxSec }) : t("aiSpeaking.referenceEmpty")}>
        <Textarea rows={3} dir={isRtlLanguage(draft.language) ? "rtl" : "ltr"} lang={draft.language.split("-")[0]} value={draft.reference_text} maxLength={2000} className="min-h-[70px]"
          onChange={(e) => set({ reference_text: e.target.value })} />
      </Field>

      <div className="flex items-center gap-3.5 rounded-xl border-[1.5px] border-ui-primary-ink bg-ui-card px-4 py-3.5">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-bold text-ui-ink">{t("aiSpeaking.maxAttempts")}</span>
          <span className="text-xs leading-relaxed text-ui-ink-muted">{t("aiSpeaking.maxAttemptsHint")}</span>
        </div>
        <Select aria-label={t("aiSpeaking.maxAttempts")} value={draft.max_attempts} onChange={(e) => set({ max_attempts: e.target.value })}
          className="w-[92px] text-[15px] font-semibold tabular-nums">
          {ATTEMPT_OPTIONS.map((n) => <option key={n} value={n}>{n}</option>)}
        </Select>
      </div>

      <div className="grid grid-cols-3 items-end gap-3">
        <Field label={t("questionBank.difficulty")}>
          <Select value={difficulty} onChange={(e) => onDifficulty(e.target.value)}>
            {difficulties.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
          </Select>
        </Field>
        <Field label={t("questionBankV2.marks")}>
          <Input readOnly tabIndex={-1} dir="ltr" value={total.toFixed(2)} className="bg-ui-sunken font-medium tabular-nums text-ui-ink-muted" />
        </Field>
        <Field label={t("aiSpeaking.maxRecording")}>
          <Input type="number" min={MIN_RECORDING_SECONDS} max={MAX_RECORDING_SECONDS} dir="ltr" value={draft.max_recording_seconds}
            className="font-medium tabular-nums" onChange={(e) => set({ max_recording_seconds: e.target.value })} />
        </Field>
      </div>
    </>
  );
}

/** Points per criterion with the total, the live time estimate with the course total, and where it can be used. */
export function SpeakingBottom({ draft, onChange, courseId }: {
  draft: SpeakingDraft;
  onChange: (d: SpeakingDraft) => void;
  /** the course the question is used in, when the editor knows one (the question bank has none: no course line) */
  courseId?: number;
}) {
  const enabled = useSpeakingEnabled();
  const { data: course } = useGetSpeakingEstimateQuery(courseId ?? 0, { skip: !enabled || !courseId });
  const { data: settings } = useGetSpeakingSettingsQuery(undefined, { skip: !enabled });
  const { attempts, perAttempt, perQuestion, total } = useDraftMath(draft);
  return (
    <>
      <fieldset className="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0">
        <legend className="mb-2.5 p-0 text-[13px] font-semibold text-ui-ink-soft">{t("aiSpeaking.criteriaTitle")}</legend>
        {CRITERIA.map((c) => (
          <div key={c} data-criterion={c} className="flex items-center gap-3 rounded-xl border border-ui-line px-3 py-2.5">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[13.5px] font-semibold text-ui-ink">{t(`aiSpeaking.criterion.${c}`)}</span>
              <span className="text-xs text-ui-ink-muted">{t(`aiSpeaking.criterionHint.${c}`)}</span>
            </div>
            <PointsBox value={draft.points[c]} label={t("aiSpeaking.pointsFor", { criterion: t(`aiSpeaking.criterion.${c}`) })}
              onChange={(v) => onChange({ ...draft, points: { ...draft.points, [c]: v } })} />
          </div>
        ))}
        <div className="flex items-center gap-2.5 px-1 py-0.5">
          <span className="text-[13.5px] font-bold text-ui-ink">{t("aiSpeaking.questionTotal")}</span>
          <span className="ms-auto" data-total>
            <Chip tone="primary"><Ltr className="text-[12.5px] font-bold">{total}</Ltr> {t("aiSpeaking.points")}</Chip>
          </span>
        </div>
      </fieldset>

      <div className="flex flex-col gap-2.5 rounded-xl bg-ui-tint-primary px-4 py-3.5" data-estimate>
        <div className="flex items-center gap-2">
          <span className="text-[13.5px] font-bold text-ui-primary-ink">{t("aiSpeaking.estimateTitle")}</span>
          <Chip tone="primary" dot>{t("aiSpeaking.live")}</Chip>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[13.5px] text-ui-ink">
          {t("aiSpeaking.eachAttempt")} <Ltr className="font-bold">≈{perAttempt} {t("aiSpeaking.secShort")}</Ltr>
          <span className="text-ui-ink-muted">·</span>
          {t("aiSpeaking.attemptsCount", { count: attempts })} <Ltr className="font-bold">≈{perQuestion} {t("aiSpeaking.secShort")}</Ltr>
        </div>
        {course && (
          <div className="flex flex-wrap items-center gap-2 border-t border-ui-line-strong pt-2.5 text-[13.5px] text-ui-ink">
            {t("aiSpeaking.courseQuestions", { count: course.questions })} <span className="text-ui-ink-muted rtl:rotate-180">→</span>
            <Ltr className="font-bold">≈ {course.minutes_per_student} {t("aiSpeaking.minShort")}</Ltr> {t("aiSpeaking.perStudent")}
          </div>
        )}
        <span className="text-xs leading-relaxed text-ui-ink-muted">{t("aiSpeaking.allowanceNote", { minutes: settings?.default_student_minutes ?? 20 })}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-semibold text-ui-ink-soft">{t("aiSpeaking.useItIn")}</span>
        <Chip tone="primary">{t("aiSpeaking.useExams")}</Chip>
        <Chip tone="primary">{t("aiSpeaking.useQuizzes")}</Chip>
        <Chip tone="primary">{t("aiSpeaking.useInVideo")}</Chip>
      </div>
    </>
  );
}

/** The "Reviewed by AI Speaking Reviewer" badge under the Type select. */
export function SpeakingBadge() {
  return (
    <div className="-mt-2">
      <span className={cn("inline-flex items-center gap-1.5 rounded-md bg-ui-tint-primary px-2.5 py-[3px] text-xs font-semibold text-ui-primary-ink", FOCUS)}>
        <Sparkles size={12} aria-hidden="true" /> {t("aiSpeaking.reviewedBy")}
      </span>
    </div>
  );
}
