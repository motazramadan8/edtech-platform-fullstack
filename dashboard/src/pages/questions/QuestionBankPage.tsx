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

export function QuestionBankPage() {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<BankQuestion | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data, isLoading } = useListQuestionsQuery({ ...filters, page });
  const { data: topics = [] } = useListTopicsQuery();
  const [del] = useDeleteQuestionMutation();
  const confirm = useConfirm();
  const set = (k: string, v: string) => { setFilters({ ...filters, [k]: v || undefined } as Record<string, string>); setPage(1); };

  return (
    <div>
      <TopBar title="Question bank" subtitle="Reusable questions — marks are set per assessment" />
      <div style={{ padding: 28 }}>
        <ErrorBox message={error} />
        <Panel actions={<button className="btn-primary" onClick={() => setEditing("new")}><Plus size={13} /> New question</button>}>
          <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 1fr", gap: 8, marginBottom: 12 }}>
            <input className="ce-input" placeholder="Search text…" onChange={(e) => set("search", e.target.value)} />
            <select className="ce-input" onChange={(e) => set("question_type", e.target.value)}><option value="">All types</option>{QUESTION_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select>
            <select className="ce-input" onChange={(e) => set("difficulty", e.target.value)}><option value="">Any difficulty</option><option value="EASY">Easy</option><option value="MEDIUM">Medium</option><option value="HARD">Hard</option></select>
            <select className="ce-input" onChange={(e) => set("topic", e.target.value)}><option value="">All topics</option>{topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          </div>
          {isLoading && <Empty>Loading…</Empty>}
          {data?.results.length === 0 && <Empty>No questions match.</Empty>}
          {data?.results.map((q) => (
            <div key={q.id} className="ce-row" style={{ display: "flex", gap: 8, alignItems: "center", padding: "10px 6px" }}>
              <span style={{ flex: 1, fontSize: 13 }}>{q.text}</span>
              {q.issues.length > 0 && <span className="badge badge-red" title={q.issues.join(" ")}>needs fixing</span>}
              <span className="badge badge-blue">{q.question_type}</span>
              <span className="badge badge-dim">{q.difficulty}</span>
              {q.topic_name && <span className="badge badge-dim">{q.topic_name}</span>}
              <span className="badge badge-gold">{q.default_marks} default</span>
              <span className="badge badge-dim">in {q.usage_count} assessments</span>
              <button className="btn-secondary" disabled={!q.can_edit} onClick={() => setEditing(q)} aria-label="Edit"><Pencil size={12} /></button>
              <button className="btn-danger" disabled={!q.can_edit} aria-label="Delete" onClick={async () => (await confirm({ title: "Delete this question?", message: "It will be removed from the question bank permanently.", tone: "danger", confirmLabel: "Delete" })) && del(q.id).unwrap().catch((e) => setError(apiErrorMessage(e)))}><Trash2 size={12} /></button>
            </div>
          ))}
          {data && data.count > 20 && (
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <button className="btn-secondary" disabled={!data.previous} onClick={() => setPage(page - 1)}>Previous</button>
              <button className="btn-secondary" disabled={!data.next} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          )}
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

  function changeType(t: QuestionType) {
    setType(t);
    if (t === "TRUE_FALSE") setChoices([{ text: "صح", is_correct: true }, { text: "خطأ", is_correct: false }]);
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
    <Modal title={question ? "Edit question" : "New question"} onClose={onClose}>
      {question && question.usage_count > 1 && <p style={{ fontSize: 12, color: "#FCD34D", marginBottom: 12 }}>Used in {question.usage_count} assessments — edits apply to all of them (past attempts are not changed).</p>}
      <ErrorBox message={error} />
      <div style={{ display: "grid", gap: 12 }}>
        <Field label="Type"><select className="ce-input" value={type} onChange={(e) => changeType(e.target.value as QuestionType)}>{QUESTION_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>
        <Field label="Question"><textarea className="ce-input" rows={3} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
          <Field label="Difficulty"><select className="ce-input" value={difficulty} onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}><option value="EASY">Easy</option><option value="MEDIUM">Medium</option><option value="HARD">Hard</option></select></Field>
          <Field label="Default marks"><input className="ce-input" type="number" min="0.01" step="0.5" value={marks} onChange={(e) => setMarks(e.target.value)} /></Field>
          <Field label="Expected time (sec)"><input className="ce-input" type="number" min={0} value={expected} onChange={(e) => setExpected(e.target.value)} /></Field>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <Field label="Topic"><select className="ce-input" value={topic} onChange={(e) => setTopic(e.target.value)}><option value="">—</option>{topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
          <Field label="…or new topic"><input className="ce-input" value={newTopic} onChange={(e) => setNewTopic(e.target.value)} /></Field>
        </div>
        {type === "MULTI_SELECT" && <Field label="Max selections (optional)"><input className="ce-input" type="number" min={1} value={maxSel} onChange={(e) => setMaxSel(e.target.value)} /></Field>}
        {type !== "SHORT_ANSWER" ? (
          <Field label={single ? "Choices — mark the one correct answer" : "Choices — mark every correct answer"}>
            {choices.map((c, i) => (
              <div key={i} style={{ display: "flex", gap: 8, marginBottom: 6, alignItems: "center" }}>
                <input type={single ? "radio" : "checkbox"} checked={c.is_correct} onChange={() => toggleCorrect(i)} aria-label="Correct" />
                <input className="ce-input" value={c.text} disabled={type === "TRUE_FALSE"} onChange={(e) => setChoices(choices.map((x, j) => j === i ? { ...x, text: e.target.value } : x))} />
                {type !== "TRUE_FALSE" && <button className="btn-danger" onClick={() => setChoices(choices.filter((_, j) => j !== i))} aria-label="Remove choice"><Trash2 size={12} /></button>}
              </div>
            ))}
            {type !== "TRUE_FALSE" && <button className="btn-secondary" onClick={() => setChoices([...choices, { text: "", is_correct: false }])}><Plus size={12} /> Add choice</button>}
          </Field>
        ) : <p style={{ fontSize: 12, color: "var(--text-500)" }}>Short-answer questions are not auto-graded; their marks are excluded from the automatic score.</p>}
        <div><button className="btn-primary" disabled={isLoading} onClick={submit}>{isLoading ? "Saving…" : "Save question"}</button></div>
      </div>
    </Modal>
  );
}
