import { useState } from "react";
import { Plus, Search } from "lucide-react";
import { ErrorBox, Field, Modal } from "@/components/lib/ui";
import { useListQuestionsQuery } from "@/services/libraryApi";
import {
  useCreateStudioCheckpointMutation, useUpdateStudioCheckpointMutation, studioErrorMessage, type StudioCheckpoint,
} from "@/services/studioApi";
import { QuestionEditor as BankQuestionEditor } from "@/pages/questions/QuestionBankPage";
import { t } from "@/i18n";
import { useCanCreateBankQuestion } from "./access";
import { fmtTime, parseTime } from "./time";
import { WriteAction } from "@/components/WriteAction";

const TYPE_LABEL: Record<string, string> = {
  MCQ: t("studio.qType.MCQ"), MULTI_SELECT: t("studio.qType.MULTI_SELECT"), TRUE_FALSE: t("studio.qType.TRUE_FALSE"), SHORT_ANSWER: t("studio.qType.SHORT_ANSWER"),
};

/** Place a question from the bank at minute:second, with its on-wrong policy and the feedback shown after answering. */
export function QuestionEditor({ lectureId, at, checkpoint, duration, onClose }: {
  lectureId: number; at: number; checkpoint: StudioCheckpoint | null; duration: number; onClose: () => void;
}) {
  const [time, setTime] = useState(fmtTime(checkpoint?.at_seconds ?? at));
  const [search, setSearch] = useState("");
  const [questionId, setQuestionId] = useState<number | null>(checkpoint?.question.id ?? null);
  const [questionType, setQuestionType] = useState<string>(checkpoint?.question.question_type ?? "");
  const [questionText, setQuestionText] = useState(checkpoint?.question.text ?? "");
  const [onWrong, setOnWrong] = useState<"continue" | "retry">(checkpoint?.on_wrong ?? "retry");
  const [fbCorrect, setFbCorrect] = useState(checkpoint?.feedback_correct ?? "");
  const [fbWrong, setFbWrong] = useState(checkpoint?.feedback_wrong ?? "");
  const [error, setError] = useState<string | null>(null);
  const [creatingQuestion, setCreatingQuestion] = useState(false);
  const canCreateQuestion = useCanCreateBankQuestion();
  const { data: bank, isFetching } = useListQuestionsQuery({ search: search || undefined, is_active: "true", exclude_type: "SPEAKING", page_size: 8 });
  const [create, { isLoading: creating }] = useCreateStudioCheckpointMutation();
  const [update, { isLoading: updating }] = useUpdateStudioCheckpointMutation();
  const short = questionType === "SHORT_ANSWER";
  const answered = (checkpoint?.attempts ?? 0) > 0;

  async function save() {
    setError(null);
    const s = parseTime(time);
    if (s === null || s >= duration) { setError(t("studio.badTime", { value: time })); return; }
    if (!questionId) { setError(t("studio.pickQuestion")); return; }
    const body = { at_seconds: s, question: questionId, on_wrong: short ? "continue" as const : onWrong, feedback_correct: fbCorrect, feedback_wrong: fbWrong };
    try {
      if (checkpoint) await update({ id: lectureId, cp: checkpoint.id, body }).unwrap();
      else await create({ id: lectureId, body }).unwrap();
      onClose();
    } catch (e) { setError(studioErrorMessage(e, t("studio.saveFailed"))); }
  }

  return (
    <>
    <Modal title={checkpoint ? t("studio.editQuestion") : t("studio.addQuestion")} onClose={onClose} width={720}>
      <ErrorBox message={error} />
      <div style={{ display: "grid", gridTemplateColumns: "140px 1fr", gap: 14, marginBottom: 14 }}>
        <Field label={t("studio.timeLabel")}>
          <input className="ce-input" dir="ltr" value={time} onChange={(e) => setTime(e.target.value)} placeholder="m:ss" style={{ fontVariantNumeric: "tabular-nums" }} />
        </Field>
        <Field label={t("studio.onWrong")} group>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {(["retry", "continue"] as const).map((p) => (
              <button key={p} type="button" aria-pressed={(short ? "continue" : onWrong) === p} disabled={answered || (short && p === "retry")}
                className={(short ? "continue" : onWrong) === p ? "btn-primary" : "btn-secondary"} onClick={() => setOnWrong(p)}>
                {p === "retry" ? t("studio.policyRetry") : t("studio.policyContinue")}
              </button>
            ))}
          </div>
          {short && <p style={{ fontSize: 11, color: "var(--text-500)", marginTop: 6 }}>{t("studio.shortAnswerContinue")}</p>}
          {answered && <p style={{ fontSize: 11, color: "var(--text-500)", marginTop: 6 }}>{t("studio.onWrongLocked")}</p>}
        </Field>
      </div>

      <Field label={t("studio.question")} group>
        {questionId && (
          <div className="ce-card" style={{ padding: 10, marginBottom: 8, display: "flex", gap: 8, alignItems: "center", borderColor: "var(--gold-600)" }}>
            <span className="badge badge-gold">{TYPE_LABEL[questionType] ?? questionType}</span>
            <span style={{ fontSize: 13, flex: 1 }}>{questionText}</span>
          </div>
        )}
        {answered ? (
          <p style={{ fontSize: 11, color: "var(--text-500)" }}>{t("studio.questionLocked")}</p>
        ) : (
          <>
            <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
              <div style={{ position: "relative", flex: 1 }}>
                <Search size={13} style={{ position: "absolute", insetInlineStart: 10, top: 11, color: "var(--text-500)" }} />
                <input className="ce-input" style={{ paddingInlineStart: 30 }} placeholder={t("studio.searchBank")} value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              {canCreateQuestion && (
                <WriteAction><button type="button" className="btn-secondary" onClick={() => setCreatingQuestion(true)}><Plus size={12} /> {t("studio.newBankQuestion")}</button></WriteAction>
              )}
            </div>
            <div role="listbox" aria-label={t("studio.questionBank")} style={{ display: "grid", gap: 6, maxHeight: 220, overflowY: "auto" }}>
              {isFetching && <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("studio.loading")}</p>}
              {bank?.results.map((q) => (
                <button key={q.id} type="button" role="option" aria-selected={q.id === questionId}
                  onClick={() => { setQuestionId(q.id); setQuestionType(q.question_type); setQuestionText(q.text); }}
                  className={q.id === questionId ? "btn-primary" : "btn-secondary"}
                  style={{ justifyContent: "flex-start", textAlign: "start", gap: 8 }}>
                  <span className="badge badge-dim">{TYPE_LABEL[q.question_type] ?? q.question_type}</span>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{q.text}</span>
                </button>
              ))}
              {bank && !bank.results.length && <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("studio.noQuestions")}</p>}
            </div>
          </>
        )}
      </Field>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginTop: 14 }}>
        <Field label={t("studio.feedbackCorrect")}>
          <textarea className="ce-input" rows={3} maxLength={2000} value={fbCorrect} onChange={(e) => setFbCorrect(e.target.value)} />
        </Field>
        <Field label={t("studio.feedbackWrong")}>
          <textarea className="ce-input" rows={3} maxLength={2000} value={fbWrong} onChange={(e) => setFbWrong(e.target.value)} />
        </Field>
      </div>
      <p style={{ fontSize: 11, color: "var(--text-500)", margin: "8px 0 14px" }}>{t("studio.feedbackHint")}</p>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button type="button" className="btn-secondary" onClick={onClose}>{t("studio.cancel")}</button>
        <WriteAction><button type="button" className="btn-primary" disabled={creating || updating} onClick={save}>{creating || updating ? t("studio.saving") : t("studio.saveQuestion")}</button></WriteAction>
      </div>
    </Modal>
    {/* a new bank question, written here and picked at once; it stays in the bank for reuse */}
    {creatingQuestion && (
      <BankQuestionEditor question={null} onClose={() => setCreatingQuestion(false)}
        onSaved={(q) => { if (q.id) { setQuestionId(q.id); setQuestionType(q.question_type); setQuestionText(q.text); setError(null); } }} />
    )}
    </>
  );
}
