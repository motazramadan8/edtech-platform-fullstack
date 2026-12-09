/** Question bank: questions independent of assessments; reused with per-assessment marks. */
import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { Empty, ErrorBox, Field, Modal, Panel } from "@/components/lib/ui";
import {
  apiErrorMessage, useCreateTopicMutation, useDeleteQuestionMutation, useListQuestionsQuery, useListTopicsQuery,
  useSaveQuestionMutation,
} from "@/services/libraryApi";
import type { BankChoice, BankQuestion, QuestionType } from "@/types/library";
import { QUESTION_TYPES } from "@/types/library";
import { useConfirm } from "@/lib/confirm";
import { Pager } from "@/components/lib/Pagination";
import { usePermissions } from "@/lib/permissions";
import { currentLanguage, t } from "@/i18n";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { QuestionBankV2 } from "./v2/QuestionBankV2";
import { WriteAction } from "@/components/WriteAction";

/** Topic name in the UI language (Arabic name when set), managed in Settings → Question topics. */
function topicLabel(topic: { name: string; name_ar?: string }): string {
  return currentLanguage() === "ar" && topic.name_ar ? topic.name_ar : topic.name;
}

/**
 * The staff_ui_v2 switch (docs/design/redesign.md §3.2, §6.2): the redesigned question bank for 'v2', the current
 * one otherwise. Until the server config answers, a loading line: never the current screen first and then the new one.
 */
export function QuestionBankPage() {
  const version = useStaffUiVersion();
  if (version === "loading") return <div aria-busy="true"><Empty>{t("questionBank.loading")}</Empty></div>;
  if (version === "v2") return <QuestionBankV2 />;
  return <QuestionBankV1 />;
}

function QuestionBankV1() {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const { can } = usePermissions();
  const [editing, setEditing] = useState<BankQuestion | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data, isLoading } = useListQuestionsQuery({ ...filters, page });
  const { data: topics = [] } = useListTopicsQuery();
  const [del] = useDeleteQuestionMutation();
  const confirm = useConfirm();
  const set = (k: string, v: string) => { setFilters({ ...filters, [k]: v || undefined } as Record<string, string>); setPage(1); };

  return (
    <div>
      <TopBar title={t("questionBank.questionBank")} subtitle={t("questionBank.reusableQuestionsMarksAreSet")} />
      <div style={{ padding: 28 }}>
        <ErrorBox message={error} />
        <Panel actions={can("courses.add_question") ? <WriteAction><button className="btn-primary" onClick={() => setEditing("new")}><Plus size={13} /> {t("questionBank.newQuestion")}</button></WriteAction> : undefined}>
          <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 1fr", gap: 8, marginBottom: 12 }}>
            <input className="ce-input" placeholder={t("questionBank.searchText")} onChange={(e) => set("search", e.target.value)} />
            <select className="ce-input" onChange={(e) => set("question_type", e.target.value)}><option value="">{t("questionBank.allTypes")}</option>{QUESTION_TYPES.map((qt) => <option key={qt.value} value={qt.value}>{qt.label}</option>)}</select>
            <select className="ce-input" onChange={(e) => set("difficulty", e.target.value)}><option value="">{t("questionBank.anyDifficulty")}</option><option value="EASY">{t("questionBank.easy")}</option><option value="MEDIUM">{t("questionBank.medium")}</option><option value="HARD">{t("questionBank.hard")}</option></select>
            <select className="ce-input" onChange={(e) => set("topic", e.target.value)}><option value="">{t("questionBank.allTopics")}</option>{topics.map((topic) => <option key={topic.id} value={topic.id}>{topicLabel(topic)}</option>)}</select>
          </div>
          {isLoading && <Empty>{t("questionBank.loading")}</Empty>}
          {data?.results.length === 0 && <Empty>{t("questionBank.noQuestionsMatch")}</Empty>}
          {data?.results.map((q) => (
            <div key={q.id} className="ce-row" style={{ display: "flex", gap: 8, alignItems: "center", padding: "10px 6px" }}>
              <span style={{ flex: 1, fontSize: 13 }}>{q.text}</span>
              {q.issues.length > 0 && <span className="badge badge-red" title={q.issues.join(" ")}>{t("questionBank.needsFixing")}</span>}
              <span className="badge badge-blue">{q.question_type}</span>
              <span className="badge badge-dim">{q.difficulty}</span>
              {q.topic_name && <span className="badge badge-dim">{q.topic_name}</span>}
              <span className="badge badge-gold">{q.default_marks} {t("questionBank.default")}</span>
              <span className="badge badge-dim">{t("questionBank.in")}{" "}{q.usage_count} {t("questionBank.assessments")}</span>
              {can("courses.change_question") && <WriteAction><button className="btn-secondary" disabled={!q.can_edit} onClick={() => setEditing(q)} aria-label={t("questionBank.edit")}><Pencil size={12} /></button></WriteAction>}
              {can("courses.delete_question") && <WriteAction><button className="btn-danger" disabled={!q.can_edit} aria-label={t("questionBank.delete")} onClick={async () => (await confirm({ title: t("questionBank.deleteThisQuestion"), message: t("questionBank.itWillBeRemovedFrom"), tone: "danger", confirmLabel: t("questionBank.delete") })) && del(q.id).unwrap().catch((e) => setError(apiErrorMessage(e)))}><Trash2 size={12} /></button></WriteAction>}
            </div>
          ))}
          {data && <Pager page={page} total={data.count} onChange={setPage} label={t("questionBank.questions")} />}
        </Panel>
      </div>
      {editing && <QuestionEditor question={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function QuestionEditor({ question, onClose, onSaved }: { question: BankQuestion | null; onClose: () => void; onSaved?: (q: BankQuestion) => void }) {
  const [type, setType] = useState<QuestionType>(question?.question_type ?? "MCQ");
  const [text, setText] = useState(question?.text ?? "");
  const [difficulty, setDifficulty] = useState(question?.difficulty ?? "MEDIUM");
  const [marks, setMarks] = useState(question?.default_marks ?? "1");
  const [expected, setExpected] = useState(String(question?.expected_time_seconds ?? ""));
  const [topic, setTopic] = useState(question?.topic ? String(question.topic) : "");
  const [newTopic, setNewTopic] = useState("");
  const [maxSel, setMaxSel] = useState(String(question?.max_selections ?? ""));
  const [choices, setChoices] = useState<BankChoice[]>(question?.choices ?? [{ text: "", is_correct: true }, { text: "", is_correct: false }]);
  const [error, setError] = useState<string | null>(null);
  const { data: topics = [] } = useListTopicsQuery();
  const [save, { isLoading }] = useSaveQuestionMutation();
  const [createTopic] = useCreateTopicMutation();
  const single = type === "MCQ" || type === "TRUE_FALSE";

  function changeType(next: QuestionType) {
    setType(next);
    if (next === "TRUE_FALSE") setChoices([{ text: "صح", is_correct: true }, { text: "خطأ", is_correct: false }]);
  }

  function toggleCorrect(i: number) {
    setChoices(choices.map((c, j) => single ? { ...c, is_correct: j === i } : j === i ? { ...c, is_correct: !c.is_correct } : c));
  }

  async function submit() {
    setError(null);
    let topicId = topic ? Number(topic) : null;
    try {
      if (newTopic.trim()) topicId = (await createTopic(newTopic.trim()).unwrap()).id;
      const body: Record<string, unknown> = {
        question_type: type, text, difficulty, default_marks: marks, topic: topicId,
        expected_time_seconds: expected ? Number(expected) : null,
        max_selections: type === "MULTI_SELECT" && maxSel ? Number(maxSel) : null,
        choices: type === "SHORT_ANSWER" ? [] : choices.map((c, i) => ({ ...c, order: i })),
      };
      const saved = await save({ id: question?.id, body }).unwrap();
      onSaved?.(saved);
      onClose();
    } catch (e) { setError(apiErrorMessage(e)); }
  }

  return (
    <Modal title={question ? t("questionBank.editQuestion") : t("questionBank.newQuestion")} onClose={onClose}>
      {question && question.usage_count > 1 && <p style={{ fontSize: 12, color: "var(--legacy-warn-ink, #FCD34D)", marginBottom: 12 }}>{t("questionBank.usedIn")}{" "}{question.usage_count} {t("questionBank.assessmentsEditsApplyToAll")}</p>}
      <ErrorBox message={error} />
      <div style={{ display: "grid", gap: 12 }}>
        <Field label={t("questionBank.type")}><select className="ce-input" value={type} onChange={(e) => changeType(e.target.value as QuestionType)}>{QUESTION_TYPES.map((qt) => <option key={qt.value} value={qt.value}>{qt.label}</option>)}</select></Field>
        <Field label={t("questionBank.question")}><textarea className="ce-input" rows={3} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
          <Field label={t("questionBank.difficulty")}><select className="ce-input" value={difficulty} onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}><option value="EASY">{t("questionBank.easy")}</option><option value="MEDIUM">{t("questionBank.medium")}</option><option value="HARD">{t("questionBank.hard")}</option></select></Field>
          <Field label={t("questionBank.defaultMarks")}><input className="ce-input" type="number" min="0.01" step="0.5" value={marks} onChange={(e) => setMarks(e.target.value)} /></Field>
          <Field label={t("questionBank.expectedTimeSec")}><input className="ce-input" type="number" min={0} value={expected} onChange={(e) => setExpected(e.target.value)} /></Field>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <Field label={t("questionBank.topic")}><select className="ce-input" value={topic} onChange={(e) => setTopic(e.target.value)}><option value="">—</option>{topics.filter((x) => x.is_active !== false || String(x.id) === topic).map((x) => <option key={x.id} value={x.id}>{topicLabel(x)}</option>)}</select></Field>
          <Field label={t("questionBank.orNewTopic")}><input className="ce-input" value={newTopic} onChange={(e) => setNewTopic(e.target.value)} /></Field>
        </div>
        {type === "MULTI_SELECT" && <Field label={t("questionBank.maxSelectionsOptional")}><input className="ce-input" type="number" min={1} value={maxSel} onChange={(e) => setMaxSel(e.target.value)} /></Field>}
        {type !== "SHORT_ANSWER" ? (
          <Field label={single ? t("questionBank.choicesSingle") : t("questionBank.choicesMulti")}>
            {choices.map((c, i) => (
              <div key={i} style={{ display: "flex", gap: 8, marginBottom: 6, alignItems: "center" }}>
                <input type={single ? "radio" : "checkbox"} checked={c.is_correct} onChange={() => toggleCorrect(i)} aria-label={t("questionBank.correct")} />
                <input className="ce-input" value={c.text} disabled={type === "TRUE_FALSE"} onChange={(e) => setChoices(choices.map((x, j) => j === i ? { ...x, text: e.target.value } : x))} />
                {type !== "TRUE_FALSE" && <WriteAction><button className="btn-danger" onClick={() => setChoices(choices.filter((_, j) => j !== i))} aria-label={t("questionBank.removeChoice")}><Trash2 size={12} /></button></WriteAction>}
              </div>
            ))}
            {type !== "TRUE_FALSE" && <WriteAction><button className="btn-secondary" onClick={() => setChoices([...choices, { text: "", is_correct: false }])}><Plus size={12} /> {t("questionBank.addChoice")}</button></WriteAction>}
          </Field>
        ) : <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("questionBank.shortAnswerQuestionsAreNot")}</p>}
        <div><WriteAction><button className="btn-primary" disabled={isLoading} onClick={submit}>{isLoading ? t("questionBank.saving") : t("questionBank.saveQuestion")}</button></WriteAction></div>
      </div>
    </Modal>
  );
}
