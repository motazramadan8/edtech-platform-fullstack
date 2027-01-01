/**
 * The redesigned question editor (staff_ui_v2), drawn inside an inspector panel. It saves exactly as the current
 * editor (QuestionEditor in ../QuestionBankPage.tsx, which the studio and the current screens keep using): an
 * optional new topic first (createTopic), then saveQuestion with the same body, field for field.
 */
import { useImperativeHandle, useState, type Ref } from "react";
import { Plus, Trash2 } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Alert, Btn, Field, Input, Muted, Select, Textarea } from "@/components/kit/ui";
import { apiErrorMessage, imageErrorMessage, useCreateTopicMutation, useListTopicsQuery, useSaveQuestionMutation } from "@/services/libraryApi";
import type { BankChoice, BankQuestion, QuestionType } from "@/types/library";
import { DIFFICULTIES, TYPE_KEYS, topicLabel } from "./labels";
import { WriteAction } from "@/components/WriteAction";
import { QuestionImageField } from "./QuestionImageField";
import { imageBody, NO_IMAGE_CHANGE, type ImageChange } from "./imageChange";
import { SpeakingBadge, SpeakingBottom, SpeakingTop } from "@/pages/speaking/SpeakingFields";
import { speakingBody, speakingDraft, speakingProblem, speakingTotal } from "@/pages/speaking/speakingDraft";
import { useSpeakingEnabled } from "@/pages/speaking/useSpeakingEnabled";

/** Saves the form from outside it (the Speaking page has its Save button at the top). */
export interface QuestionFormHandle { submit: () => Promise<void> }

export function QuestionForm({ question, onClose, onSaved, onSpeaking, speakingOnly, onReferenceText, afterSave, ref }: {
  question: BankQuestion | null;
  onClose: () => void;
  onSaved?: (q: BankQuestion) => void;
  /** Speaking questions have a page of their own: choosing that type goes there */
  onSpeaking?: () => void;
  /** that page: the type is fixed, the page draws the buttons */
  speakingOnly?: boolean;
  onReferenceText?: (text: string) => void;
  /** more to save with the question, before the form closes */
  afterSave?: (q: BankQuestion) => Promise<void>;
  ref?: Ref<QuestionFormHandle>;
}) {
  const [type, setType] = useState<QuestionType>(question?.question_type ?? (speakingOnly ? "SPEAKING" : "MCQ"));
  const [text, setText] = useState(question?.text ?? "");
  const [difficulty, setDifficulty] = useState(question?.difficulty ?? "MEDIUM");
  const [marks, setMarks] = useState(question?.default_marks ?? "1");
  const [expected, setExpected] = useState(String(question?.expected_time_seconds ?? ""));
  const [topic, setTopic] = useState(question?.topic ? String(question.topic) : "");
  const [newTopic, setNewTopic] = useState("");
  const [maxSel, setMaxSel] = useState(String(question?.max_selections ?? ""));
  const [choices, setChoices] = useState<BankChoice[]>(question?.choices ?? [{ text: "", is_correct: true }, { text: "", is_correct: false }]);
  const [speaking, setSpeaking] = useState(() => speakingDraft(question));
  const [error, setError] = useState<string | null>(null);
  const [image, setImage] = useState<ImageChange>(NO_IMAGE_CHANGE);
  const [alt, setAlt] = useState(question?.image_alt ?? "");
  const [savedAlt, setSavedAlt] = useState(alt);
  const [imageError, setImageError] = useState<string | null>(null);
  // a new question that was saved while something after it failed: Save again changes it, never adds a second one
  const [savedId, setSavedId] = useState(question?.id);
  const speakingOn = useSpeakingEnabled();
  // a Speaking question is offered while the feature is on (and stays editable if one already exists)
  const typeKeys: QuestionType[] = speakingOn || type === "SPEAKING" ? [...TYPE_KEYS, "SPEAKING"] : TYPE_KEYS;
  const { data: topics = [] } = useListTopicsQuery();
  const [save, { isLoading }] = useSaveQuestionMutation();
  const [createTopic] = useCreateTopicMutation();
  const single = type === "MCQ" || type === "TRUE_FALSE";
  const isSpeaking = type === "SPEAKING";

  function changeType(next: QuestionType) {
    if (next === "SPEAKING" && onSpeaking) { onSpeaking(); return; }
    setType(next);
    // the same two choices as the current editor
    if (next === "TRUE_FALSE") setChoices([{ text: "صح", is_correct: true }, { text: "خطأ", is_correct: false }]);
  }

  function toggleCorrect(i: number) {
    setChoices(choices.map((c, j) => single ? { ...c, is_correct: j === i } : j === i ? { ...c, is_correct: !c.is_correct } : c));
  }

  async function submit() {
    setError(null);
    setImageError(null);
    if (isSpeaking) {
      const problem = speakingProblem(speaking);
      if (problem) { setError(problem); return; }
    }
    let topicId = topic ? Number(topic) : null;
    try {
      if (newTopic.trim()) topicId = (await createTopic(newTopic.trim()).unwrap()).id;
      const body: Record<string, unknown> = {
        question_type: type, text, difficulty, default_marks: marks, topic: topicId,
        expected_time_seconds: expected ? Number(expected) : null,
        max_selections: type === "MULTI_SELECT" && maxSel ? Number(maxSel) : null,
        choices: type === "SHORT_ANSWER" || isSpeaking ? [] : choices.map((c, i) => ({ ...c, order: i })),
      };
      if (isSpeaking) {
        body.default_marks = String(speakingTotal(speaking));
        body.expected_time_seconds = null;
        body.speaking = speakingBody(speaking);
      }
      const nextAlt = alt.trim();
      const altChanged = !image.removed && nextAlt !== savedAlt;   // removing the photo clears it on the server
      if (altChanged) body.image_alt = nextAlt;
      let saved = await save({ id: savedId, body }).unwrap();
      setSavedId(saved.id);
      if (altChanged) setSavedAlt(nextAlt);
      // the photo goes in its own multipart request: a failure keeps the editor open and Save again changes this question
      if (image.file || image.removed) {
        try { saved = await save({ id: saved.id, body: imageBody(image.file) }).unwrap(); setImage(NO_IMAGE_CHANGE); }
        catch (e) { setImageError(imageErrorMessage(e)); setError(t("questionImage.saveFailed")); return; }
      }
      await afterSave?.(saved);
      onSaved?.(saved);
      onClose();
    } catch (e) { setError(apiErrorMessage(e)); }
  }

  useImperativeHandle(ref, () => ({ submit }));

  return (
    <div className="flex flex-col gap-4" data-question-form>
      {question && question.usage_count > 1 && (
        <p role="note" className="m-0 rounded-xl bg-ui-warn-bg px-3 py-2 text-[13px] text-ui-warn">
          {t("questionBankV2.sharedEdit", { count: question.usage_count })}
        </p>
      )}
      <Alert message={error} />
      <Field label={t("questionBank.type")}>
        <Select value={type} disabled={speakingOnly} onChange={(e) => changeType(e.target.value as QuestionType)}>
          {typeKeys.map((k) => <option key={k} value={k}>{t(`questionBankV2.type.${k}`)}</option>)}
        </Select>
      </Field>
      {isSpeaking && <SpeakingBadge />}
      <Field label={t("questionBank.question")}>
        <Textarea rows={3} dir="auto" value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      {isSpeaking ? (
        <SpeakingTop draft={speaking} onChange={(d) => { setSpeaking(d); if (d.reference_text !== speaking.reference_text) onReferenceText?.(d.reference_text); }} difficulty={difficulty} onDifficulty={(v) => setDifficulty(v as typeof difficulty)}
          difficulties={DIFFICULTIES.map((d) => ({ value: d, label: t(`questionBank.${d.toLowerCase()}`) }))} />
      ) : (
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t("questionBank.difficulty")}>
          <Select value={difficulty} onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}>
            {DIFFICULTIES.map((d) => <option key={d} value={d}>{t(`questionBank.${d.toLowerCase()}`)}</option>)}
          </Select>
        </Field>
        <Field label={t("questionBank.defaultMarks")}>
          <Input type="number" min="0.01" step="0.5" value={marks} onChange={(e) => setMarks(e.target.value)} />
        </Field>
        <Field label={t("questionBank.expectedTimeSec")}>
          <Input type="number" min={0} value={expected} onChange={(e) => setExpected(e.target.value)} />
        </Field>
      </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("questionBank.topic")}>
          <Select value={topic} onChange={(e) => setTopic(e.target.value)}>
            <option value="">—</option>
            {topics.filter((x) => x.is_active !== false || String(x.id) === topic).map((x) => <option key={x.id} value={x.id}>{topicLabel(x)}</option>)}
          </Select>
        </Field>
        <Field label={t("questionBank.orNewTopic")}>
          <Input value={newTopic} onChange={(e) => setNewTopic(e.target.value)} />
        </Field>
      </div>
      <QuestionImageField questionId={question?.id} url={question?.image_url} change={image} onChange={setImage}
        alt={alt} onAlt={setAlt} error={imageError} />
      {type === "MULTI_SELECT" && (
        <Field label={t("questionBank.maxSelectionsOptional")}>
          <Input type="number" min={1} value={maxSel} onChange={(e) => setMaxSel(e.target.value)} />
        </Field>
      )}
      {isSpeaking ? <SpeakingBottom draft={speaking} onChange={setSpeaking}/> : type !== "SHORT_ANSWER" ? (
        <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
          <legend className="mb-2 p-0 text-[13px] font-semibold text-ui-ink-soft">
            {single ? t("questionBankV2.choicesOne") : t("questionBankV2.choicesMany")}
          </legend>
          {choices.map((c, i) => (
            <div key={i} data-choice className={cn("flex items-center gap-2 rounded-xl border px-2.5 py-1.5",
              c.is_correct ? "border-ui-good bg-ui-good-bg" : "border-ui-line")}>
              <input type={single ? "radio" : "checkbox"} checked={c.is_correct} onChange={() => toggleCorrect(i)}
                aria-label={t("questionBankV2.choiceCorrect", { n: i + 1 })} className="size-4 shrink-0 accent-ui-good" />
              <Input value={c.text} dir="auto" disabled={type === "TRUE_FALSE"} aria-label={t("questionBankV2.choiceText", { n: i + 1 })}
                onChange={(e) => setChoices(choices.map((x, j) => j === i ? { ...x, text: e.target.value } : x))} className="h-9" />
              {type !== "TRUE_FALSE" && (
                <WriteAction><Btn size="icon" tone="danger" onClick={() => setChoices(choices.filter((_, j) => j !== i))} aria-label={t("questionBank.removeChoice")}>
                  <Trash2 size={14} aria-hidden="true" />
                </Btn></WriteAction>
              )}
            </div>
          ))}
          {type !== "TRUE_FALSE" && (
            <div><WriteAction><Btn size="sm" onClick={() => setChoices([...choices, { text: "", is_correct: false }])}>
              <Plus size={14} aria-hidden="true" /> {t("questionBank.addChoice")}
            </Btn></WriteAction></div>
          )}
        </fieldset>
      ) : <Muted>{t("questionBank.shortAnswerQuestionsAreNot")}</Muted>}
      {!speakingOnly && <div className={cn("flex flex-wrap gap-2", isSpeaking && "justify-end border-t border-ui-line pt-4")}>
        {isSpeaking && <Btn onClick={onClose}>{t("questionBankV2.cancel")}</Btn>}
        <WriteAction><Btn tone="primary" disabled={isLoading} onClick={submit}>{isLoading ? t("questionBankV2.saving") : t("questionBankV2.save")}</Btn></WriteAction>
        {!isSpeaking && <Btn onClick={onClose}>{t("questionBankV2.cancel")}</Btn>}
      </div>}
    </div>
  );
}
