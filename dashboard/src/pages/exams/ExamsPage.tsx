import { useState } from "react";
import {
  Plus, Trash2, ChevronDown, ChevronRight, Eye, EyeOff, FileText,
  HelpCircle, Check, X, Pencil, Clock,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { TopBar } from "@/components/layout/TopBar";
import {
  useGetCoursesQuery, useGetCourseModulesQuery,
  useGetAllAssessmentsQuery, useCreateAssessmentMutation, useUpdateAssessmentMutation, useDeleteAssessmentMutation,
  useGetAssessmentQuestionsQuery, useCreateQuestionMutation, useUpdateQuestionMutation, useDeleteQuestionMutation,
  useCreateChoiceMutation, useUpdateChoiceMutation, useDeleteChoiceMutation,
} from "@/services/coursesApi";
import type { Assessment, Question, QuestionChoice } from "@/types";
import { useConfirm } from "@/lib/confirm";
import { Pager } from "@/components/lib/Pagination";
import { usePage } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import { t } from "@/i18n";
import { ExamsTabs } from "./ExamReviewStudentsPage";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { Empty, ErrorBox } from "@/components/lib/ui";
import { apiErrorMessage } from "@/services/libraryApi";
import { ExamsManageV2 } from "./v2/ExamsManageV2";
import { WriteAction } from "@/components/WriteAction";
import { useReadOnly } from "@/lib/suspension";

const Q_TYPES: { value: Question["question_type"]; label: string }[] = [
  { value: "MCQ", label: t("exams.multipleChoiceMcq") },
  { value: "MULTI_SELECT", label: t("exams.multiSelect") },
  { value: "TRUE_FALSE", label: t("exams.trueFalse") },
  { value: "SHORT_ANSWER", label: t("exams.shortAnswer") },
];

/* ── Choice row ─────────────────────────────────────────── */
function ChoiceRow({
  choice,
  onUpdate,
  onDelete,
}: {
  choice: QuestionChoice;
  onUpdate: (data: { id: number } & Partial<QuestionChoice>) => unknown;
  onDelete: (id: number) => unknown;
}) {
  const readOnly = useReadOnly();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(choice.text);

  async function save() {
    await onUpdate({ id: choice.id, text });
    setEditing(false);
  }

  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 8,
      padding: "6px 10px", borderRadius: 6,
      background: choice.is_correct ? "rgba(16,185,129,0.07)" : "rgba(255,255,255,0.02)",
      border: `1px solid ${choice.is_correct ? "rgba(16,185,129,0.2)" : "#1A2E48"}`,
      marginBottom: 4,
    }}>
      <WriteAction><button
        title={choice.is_correct ? "Mark as wrong" : "Mark as correct"}
        onClick={() => onUpdate({ id: choice.id, is_correct: !choice.is_correct })}
        style={{
          width: 18, height: 18, borderRadius: 4, border: "none", cursor: "pointer", flexShrink: 0,
          background: choice.is_correct ? "#10B981" : "#1A2E48",
          display: "flex", alignItems: "center", justifyContent: "center",
        }}
      >
        {choice.is_correct && <Check size={10} style={{ color: "white" }} />}
      </button></WriteAction>

      {editing ? (
        <>
          <input
            autoFocus
            className="ce-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !readOnly) save(); if (e.key === "Escape") setEditing(false); }}
            style={{ flex: 1, padding: "3px 8px", fontSize: 12 }}
          />
          <WriteAction><button onClick={save} style={{ background: "none", border: "none", cursor: "pointer", color: "#10B981", display: "flex" }}>
            <Check size={13} />
          </button></WriteAction>
          <button onClick={() => setEditing(false)} style={{ background: "none", border: "none", cursor: "pointer", color: "#4A6480", display: "flex" }}>
            <X size={13} />
          </button>
        </>
      ) : (
        <>
          <span style={{ flex: 1, fontSize: 12, color: choice.is_correct ? "#34D399" : "#8FA8CC" }}>
            {choice.text}
          </span>
          <WriteAction><button onClick={() => setEditing(true)} style={{ background: "none", border: "none", cursor: "pointer", color: "#4A6480", display: "flex", padding: "2px" }}>
            <Pencil size={11} />
          </button></WriteAction>
          <WriteAction><button onClick={() => onDelete(choice.id)} style={{ background: "none", border: "none", cursor: "pointer", color: "#FCA5A5", display: "flex", padding: "2px" }}>
            <Trash2 size={11} />
          </button></WriteAction>
        </>
      )}
    </div>
  );
}

/* ── Question block ──────────────────────────────────────── */
function QuestionBlock({
  question,
  index,
  onUpdate,
  onDelete,
}: {
  question: Question;
  index: number;
  onUpdate: (data: { id: number } & Partial<Question>) => unknown;
  onDelete: (id: number) => unknown;
}) {
  const readOnly = useReadOnly();
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(question.text);
  const [addChoiceText, setAddChoiceText] = useState("");

  const [createChoice] = useCreateChoiceMutation();
  const [updateChoice] = useUpdateChoiceMutation();
  const [deleteChoice] = useDeleteChoiceMutation();
  const confirm = useConfirm();
  // A refused choice change (e.g. the server's answer-key lock once students answered) shows the server's message.
  const [choiceError, setChoiceError] = useState<string | null>(null);
  const runChoice = (req: { unwrap: () => Promise<unknown> }) =>
    req.unwrap().then(() => setChoiceError(null), (e) => setChoiceError(apiErrorMessage(e)));

  const hasChoices = question.question_type !== "SHORT_ANSWER";

  async function saveEdit() {
    await onUpdate({ id: question.id, text: editText });
    setEditing(false);
  }

  async function addChoice() {
    if (!addChoiceText.trim()) return;
    await runChoice(createChoice({ question: question.id, text: addChoiceText, is_correct: false, order: (question.choices?.length ?? 0) }));
    setAddChoiceText("");
  }

  async function addTrueFalse() {
    await runChoice(createChoice({ question: question.id, text: t("exams.true"), is_correct: true, order: 0 }));
    await runChoice(createChoice({ question: question.id, text: t("exams.false"), is_correct: false, order: 1 }));
  }

  const qTypeBadge = ({
    MCQ: { label: "MCQ", color: "#3A8FE0" },
    MULTI_SELECT: { label: t("exams.multiSelect"), color: "#A78BFA" },
    TRUE_FALSE: { label: "T/F", color: "#10B981" },
    SHORT_ANSWER: { label: t("exams.shortAnswer"), color: "#C99020" },
  } as Record<string, { label: string; color: string }>)[question.question_type]
    ?? { label: question.question_type || "Unknown", color: "#8FA8CC" };

  return (
    <div style={{
      borderRadius: 10, background: "#0F1E34", border: "1px solid #1A2E48",
      marginBottom: 8, overflow: "hidden",
    }}>
      {/* Question header */}
      <div
        style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "12px 14px", cursor: "pointer" }}
        onClick={() => setExpanded(!expanded)}
      >
        <div style={{
          width: 24, height: 24, borderRadius: 6, flexShrink: 0,
          background: "rgba(26,95,160,0.15)", display: "flex", alignItems: "center",
          justifyContent: "center", fontSize: 11, fontWeight: 700, color: "#3A8FE0",
        }}>
          {index + 1}
        </div>

        {editing ? (
          <div style={{ flex: 1, display: "flex", gap: 6, alignItems: "center" }} onClick={(e) => e.stopPropagation()}>
            <input
              autoFocus
              className="ce-input"
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !readOnly) saveEdit(); if (e.key === "Escape") setEditing(false); }}
              style={{ flex: 1, fontSize: 13, padding: "5px 10px" }}
            />
            <WriteAction><button onClick={saveEdit} style={{ background: "none", border: "none", cursor: "pointer", color: "#10B981", display: "flex" }}>
              <Check size={14} />
            </button></WriteAction>
            <button onClick={() => setEditing(false)} style={{ background: "none", border: "none", cursor: "pointer", color: "#4A6480", display: "flex" }}>
              <X size={14} />
            </button>
          </div>
        ) : (
          <span style={{ flex: 1, fontSize: 13, color: "#EDF2FA", lineHeight: 1.5 }}>{question.text}</span>
        )}

        <span style={{
          fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 10, flexShrink: 0,
          background: `${qTypeBadge.color}18`, color: qTypeBadge.color,
          border: `1px solid ${qTypeBadge.color}30`,
        }}>
          {qTypeBadge.label}
        </span>
        <span style={{ fontSize: 11, color: "#4A6480", flexShrink: 0 }}>
          {question.choices?.length ?? 0} {t("exams.choices")}
        </span>

        <div style={{ display: "flex", gap: 4 }} onClick={(e) => e.stopPropagation()}>
          <WriteAction><button
            onClick={() => { setEditing(true); setEditText(question.text); setExpanded(true); }}
            style={{ padding: "3px 6px", borderRadius: 5, border: "none", background: "rgba(26,95,160,0.15)", color: "#3A8FE0", cursor: "pointer" }}
          >
            <Pencil size={11} />
          </button></WriteAction>
          <WriteAction><button
            onClick={async () => { if (await confirm({ title: t("exams.deleteThisQuestion"), tone: "danger", confirmLabel: t("exams.delete") })) onDelete(question.id); }}
            style={{ padding: "3px 6px", borderRadius: 5, border: "none", background: "rgba(239,68,68,0.1)", color: "#FCA5A5", cursor: "pointer" }}
          >
            <Trash2 size={11} />
          </button></WriteAction>
        </div>

        <div style={{ color: "#2E5080", flexShrink: 0 }}>
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </div>
      </div>

      {/* Choices */}
      {expanded && hasChoices && (
        <div style={{ padding: "0 14px 14px", borderTop: "1px solid #1A2E48", paddingTop: 10 }}>
          {(question.choices ?? []).map((c) => (
            <ChoiceRow
              key={c.id}
              choice={c}
              onUpdate={(data) => runChoice(updateChoice(data))}
              onDelete={(id) => runChoice(deleteChoice(id))}
            />
          ))}
          <ErrorBox message={choiceError} />

          {question.question_type === "TRUE_FALSE" && (question.choices?.length ?? 0) === 0 ? (
            <WriteAction><button
              className="btn-secondary"
              style={{ fontSize: 11, marginTop: 6 }}
              onClick={addTrueFalse}
            >
              <Plus size={11} /> {t("exams.autoAddTrueFalseChoices")}
            </button></WriteAction>
          ) : (
            <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
              <input
                className="ce-input"
                value={addChoiceText}
                onChange={(e) => setAddChoiceText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !readOnly && addChoice()}
                placeholder={t("exams.newChoiceText")}
                style={{ flex: 1, padding: "5px 10px", fontSize: 12 }}
              />
              <WriteAction><button className="btn-secondary" style={{ padding: "0 12px", fontSize: 11 }} onClick={addChoice}>
                <Plus size={11} /> {t("exams.add")}
              </button></WriteAction>
            </div>
          )}
        </div>
      )}

      {expanded && !hasChoices && (
        <div style={{ padding: "10px 14px 14px", borderTop: "1px solid #1A2E48" }}>
          <span style={{ fontSize: 12, color: "#4A6480" }}>{t("exams.shortAnswerStudentsTypeA")}</span>
        </div>
      )}
    </div>
  );
}

/* ── Assessment questions panel ──────────────────────────── */
function AssessmentQuestionsPanel({
  assessment,
  onClose,
}: {
  assessment: Assessment;
  onClose: () => void;
}) {
  const { data: questions = [], isLoading } = useGetAssessmentQuestionsQuery(assessment.id);
  const [createQuestion] = useCreateQuestionMutation();
  const [updateQuestion] = useUpdateQuestionMutation();
  const [deleteQuestion] = useDeleteQuestionMutation();

  const [showAddQ, setShowAddQ] = useState(false);
  const [qForm, setQForm] = useState({ text: "", question_type: "MCQ" as Question["question_type"] });

  async function handleAddQuestion() {
    if (!qForm.text.trim()) return;
    await createQuestion({ assessment: assessment.id, text: qForm.text, question_type: qForm.question_type, order: questions.length });
    setQForm({ text: "", question_type: "MCQ" });
    setShowAddQ(false);
  }

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 50, display: "flex" }}>
      <div style={{ flex: 1, background: "rgba(0,0,0,0.65)", backdropFilter: "blur(4px)" }} onClick={onClose} />
      <div style={{
        width: 580, height: "100%", overflowY: "auto",
        background: "#0C1728", borderInlineStart: "1px solid #1A2E48",
        display: "flex", flexDirection: "column",
      }}>
        {/* Header */}
        <div style={{
          padding: "18px 20px 14px", borderBottom: "1px solid #1A2E48",
          position: "sticky", top: 0, background: "#0C1728", zIndex: 1,
        }}>
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                <span className={`badge ${assessment.assessment_type === "EXAM" ? "badge-red" : "badge-blue"}`}>
                  {assessment.assessment_type}
                </span>
                {assessment.time_limit && (
                  <span style={{ fontSize: 11, color: "#4A6480", display: "flex", alignItems: "center", gap: 4 }}>
                    <Clock size={11} /> {assessment.time_limit} {t("exams.min")}
                  </span>
                )}
              </div>
              <h2 style={{ fontSize: 15, fontFamily: "'Marion', Georgia, serif", fontWeight: 700, color: "#EDF2FA" }}>
                {assessment.title}
              </h2>
              <div style={{ fontSize: 11, color: "#4A6480", marginTop: 3 }}>
                {assessment.course_title} › {assessment.module_title}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <WriteAction><button className="btn-primary" style={{ padding: "7px 14px", fontSize: 11 }} onClick={() => setShowAddQ(true)}>
                <Plus size={12} /> {t("exams.addQuestion")}
              </button></WriteAction>
              <button className="btn-secondary" style={{ padding: "7px 10px" }} onClick={onClose}>
                <X size={13} />
              </button>
            </div>
          </div>
        </div>

        <div style={{ padding: "16px" }}>
          {/* Add question form */}
          {showAddQ && (
            <div style={{ marginBottom: 14, padding: 14, borderRadius: 10, background: "rgba(26,95,160,0.07)", border: "1px solid rgba(26,95,160,0.2)" }}>
              <p style={{ fontSize: 11, color: "#3A8FE0", marginBottom: 10, fontWeight: 600 }}>{t("exams.newQuestion")}</p>
              <textarea
                autoFocus
                className="ce-input"
                value={qForm.text}
                onChange={(e) => setQForm({ ...qForm, text: e.target.value })}
                placeholder={t("exams.questionText")}
                style={{ width: "100%", resize: "vertical", minHeight: 60, marginBottom: 8, fontSize: 13 }}
              />
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <select
                  className="ce-input"
                  value={qForm.question_type}
                  onChange={(e) => setQForm({ ...qForm, question_type: e.target.value as Question["question_type"] })}
                  style={{ flex: 1 }}
                >
                  {Q_TYPES.map((qt) => <option key={qt.value} value={qt.value}>{qt.label}</option>)}
                </select>
                <WriteAction><button className="btn-primary" style={{ padding: "0 16px", height: 38 }} onClick={handleAddQuestion}>
                  {t("exams.add")}
                </button></WriteAction>
                <button className="btn-secondary" style={{ padding: "0 10px", height: 38 }} onClick={() => setShowAddQ(false)}>
                  <X size={13} />
                </button>
              </div>
            </div>
          )}

          {/* Questions list */}
          {isLoading ? (
            <div style={{ textAlign: "center", padding: "40px", color: "#4A6480" }}>{t("exams.loadingQuestions")}</div>
          ) : questions.length === 0 ? (
            <div style={{ textAlign: "center", padding: "48px 20px", color: "#4A6480" }}>
              <HelpCircle size={28} style={{ margin: "0 auto 10px", opacity: 0.3, display: "block" }} />
              <p style={{ fontSize: 13 }}>{t("exams.noQuestionsYetAddThe")}</p>
            </div>
          ) : questions.map((q, i) => (
            <QuestionBlock
              key={q.id}
              question={q}
              index={i}
              onUpdate={(data) => updateQuestion(data)}
              onDelete={(id) => deleteQuestion(id)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/* ── Create assessment form ──────────────────────────────── */
function CreateAssessmentForm({ onClose }: { onClose: () => void }) {
  const { data: courses = [] } = useGetCoursesQuery();
  const [selectedCourse, setSelectedCourse] = useState<number | "">("");
  const { data: modules = [], isFetching: modulesFetching } = useGetCourseModulesQuery(selectedCourse as number, { skip: !selectedCourse });
  const [createAssessment] = useCreateAssessmentMutation();

  const [form, setForm] = useState({
    module: "" as number | "",
    title: "",
    description: "",
    assessment_type: "QUIZ" as "QUIZ" | "EXAM",
    time_limit: "",
  });

  async function handleCreate() {
    if (!form.module || !form.title.trim()) return;
    await createAssessment({
      module: form.module as number,
      title: form.title,
      description: form.description,
      assessment_type: form.assessment_type,
      time_limit: form.time_limit ? parseInt(form.time_limit) : null,
      order: 0,
      is_active: true,
    });
    onClose();
  }

  return (
    <div style={{ marginBottom: 20, padding: 20, borderRadius: 12, background: "#0F1E34", border: "1px solid #1A2E48" }}>
      <h3 style={{ fontSize: 14, fontWeight: 600, color: "#EDF2FA", marginBottom: 16 }}>{t("exams.newAssessment")}</h3>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
        <div>
          <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#4A6480", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 6 }}>
            {t("exams.course")}
          </label>
          <select
            className="ce-input"
            value={selectedCourse}
            onChange={(e) => { setSelectedCourse(Number(e.target.value) || ""); setForm({ ...form, module: "" }); }}
          >
            <option value="">{t("exams.selectCourse")}</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </div>
        <div>
          <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#4A6480", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 6 }}>
            {t("exams.module")}{" "}{modulesFetching && <span style={{ color: "#3A8FE0", fontWeight: 400, textTransform: "none" }}>{t("exams.loading")}</span>}
          </label>
          <select
            className="ce-input"
            value={form.module}
            onChange={(e) => setForm({ ...form, module: Number(e.target.value) || "" })}
            disabled={!selectedCourse || modulesFetching}
            style={{ opacity: !selectedCourse ? 0.45 : 1, cursor: !selectedCourse ? "not-allowed" : "pointer" }}
          >
            <option value="">{!selectedCourse ? "Select a course first..." : modules.length === 0 ? "No modules found" : "Select module..."}</option>
            {modules.map((m) => <option key={m.id} value={m.id}>{m.parent ? "↳ " : ""}{m.title}</option>)}
          </select>
        </div>
      </div>

      <div style={{ marginBottom: 12 }}>
        <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#4A6480", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 6 }}>
          {t("exams.title")}
        </label>
        <input
          className="ce-input"
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
          placeholder={t("exams.assessmentTitle")}
          autoFocus
        />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, marginBottom: 16 }}>
        <div>
          <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#4A6480", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 6 }}>
            {t("exams.type")}
          </label>
          <select
            className="ce-input"
            value={form.assessment_type}
            onChange={(e) => setForm({ ...form, assessment_type: e.target.value as "QUIZ" | "EXAM" })}
          >
            <option value="QUIZ">{t("exams.quiz")}</option>
            <option value="EXAM">{t("exams.exam")}</option>
          </select>
        </div>
        <div>
          <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#4A6480", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 6 }}>
            {t("exams.timeLimitMin")}
          </label>
          <input
            className="ce-input"
            type="number"
            min="1"
            value={form.time_limit}
            onChange={(e) => setForm({ ...form, time_limit: e.target.value })}
            placeholder={t("exams.noLimit")}
          />
        </div>
        <div>
          <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#4A6480", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 6 }}>
            {t("exams.description")}
          </label>
          <input
            className="ce-input"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder={t("exams.optional")}
          />
        </div>
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        <WriteAction><button className="btn-primary" onClick={handleCreate} disabled={!form.module || !form.title.trim()}>
          <Plus size={13} /> {t("exams.createAssessment")}
        </button></WriteAction>
        <button className="btn-secondary" onClick={onClose}>{t("exams.cancel")}</button>
      </div>
    </div>
  );
}

/* ── Main page ───────────────────────────────────────────── */
/**
 * The staff_ui_v2 switch (docs/design/redesign.md §3.2, §6.2): the redesigned screen for 'v2', the current one
 * otherwise. Until the server config answers, a loading line: never the current screen first and then the new one.
 */
export function ExamsPage() {
  const version = useStaffUiVersion();
  if (version === "loading") return <div aria-busy="true"><Empty>{t("exams.loadingAssessments")}</Empty></div>;
  if (version === "v2") return <ExamsManageV2 />;
  return <ExamsV1 />;
}

function ExamsV1() {
  const [searchParams] = useSearchParams();
  const highlightId = searchParams.get("highlight") ? parseInt(searchParams.get("highlight")!) : null;

  const { data: courses = [] } = useGetCoursesQuery();
  const [courseFilter, setCourseFilter] = useState<number | "">("");
  const [typeFilter, setTypeFilter] = useState<"" | "EXAM" | "QUIZ">("");
  const [selectedAssessment, setSelectedAssessment] = useState<Assessment | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const [page, setPage] = usePage(`${courseFilter}|${typeFilter}`);
  const { data, isLoading } = useGetAllAssessmentsQuery({
    course: courseFilter || undefined,
    type: typeFilter || undefined,
    page,
  });
  const assessments = data?.results ?? [];

  const [updateAssessment] = useUpdateAssessmentMutation();
  const [deleteAssessment] = useDeleteAssessmentMutation();
  const confirm = useConfirm();
  const { can } = usePermissions();

  // ?highlight=<id> opens that assessment once it is in the list (adjusted while rendering, not in an effect).
  const [appliedHighlight, setAppliedHighlight] = useState<number | null>(null);
  if (highlightId && highlightId !== appliedHighlight && assessments.length > 0 && !selectedAssessment) {
    const target = assessments.find((a) => a.id === highlightId);
    if (target) {
      setAppliedHighlight(highlightId);
      setSelectedAssessment(target);
    }
  }

  return (
    <div>
      <TopBar title={t("exams.examsQuizzes")} subtitle={t("exams.createAndManageAssessmentsAcross")} />
      <div style={{ padding: "28px" }}>
        <ExamsTabs />

        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20, flexWrap: "wrap", gap: 12 }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            {/* Type filter */}
            <div style={{ display: "flex", borderRadius: 10, border: "1px solid #1A2E48", overflow: "hidden" }}>
              {(["", "EXAM", "QUIZ"] as const).map((ty) => (
                <button
                  key={ty}
                  onClick={() => setTypeFilter(ty)}
                  style={{
                    padding: "7px 14px", fontSize: 12, fontWeight: 600, border: "none",
                    cursor: "pointer", fontFamily: "'Alexandria', sans-serif",
                    background: typeFilter === ty ? "linear-gradient(135deg, #1A5FA0, #0E3D75)" : "transparent",
                    color: typeFilter === ty ? "white" : "#4A6480",
                    transition: "all 0.2s",
                  }}
                >
                  {ty ? t(`exams.kind.${ty}`) : t("exams.all")}
                </button>
              ))}
            </div>

            {/* Course filter */}
            <select
              className="ce-input"
              value={courseFilter}
              onChange={(e) => setCourseFilter(Number(e.target.value) || "")}
              style={{ minWidth: 180 }}
            >
              <option value="">{t("exams.allCourses")}</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>

            <span style={{ fontSize: 12, color: "#4A6480" }}>{data?.count ?? 0} {t("exams.assessments")}</span>
          </div>

          {can("courses.add_assessment") && (
            <WriteAction><button className="btn-primary" onClick={() => setShowCreate(true)}>
              <Plus size={14} /> {t("exams.newAssessment")}
            </button></WriteAction>
          )}
        </div>

        {/* Create form */}
        {showCreate && <CreateAssessmentForm onClose={() => setShowCreate(false)} />}

        {/* Assessment list */}
        {isLoading ? (
          <div style={{ textAlign: "center", padding: "60px", color: "#4A6480" }}>{t("exams.loadingAssessments")}</div>
        ) : assessments.length === 0 ? (
          <div className="ce-card" style={{ textAlign: "center", padding: "60px 20px", color: "#4A6480" }}>
            <FileText size={36} style={{ margin: "0 auto 12px", opacity: 0.25, display: "block" }} />
            <p style={{ fontSize: 14 }}>{t("exams.noAssessmentsFoundCreateYour")}</p>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {assessments.map((a) => (
              <div
                key={a.id}
                style={{
                  display: "flex", alignItems: "center", gap: 14,
                  padding: "14px 18px", borderRadius: 12,
                  background: "#0F1E34", border: "1px solid #1A2E48",
                  transition: "all 0.18s",
                }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = "#243D5E"; e.currentTarget.style.background = "#152640"; }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = "#1A2E48"; e.currentTarget.style.background = "#0F1E34"; }}
              >
                {/* Type icon */}
                <div style={{
                  width: 38, height: 38, borderRadius: 10, flexShrink: 0,
                  background: a.assessment_type === "EXAM" ? "rgba(239,68,68,0.12)" : "rgba(26,95,160,0.15)",
                  border: `1px solid ${a.assessment_type === "EXAM" ? "rgba(239,68,68,0.2)" : "rgba(26,95,160,0.25)"}`,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  color: a.assessment_type === "EXAM" ? "#FCA5A5" : "#3A8FE0",
                }}>
                  <FileText size={16} />
                </div>

                {/* Info */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: "#EDF2FA" }}>{a.title}</div>
                  <div style={{ fontSize: 11, color: "#4A6480", marginTop: 2 }}>
                    {a.course_title} › {a.module_title}
                  </div>
                </div>

                {/* Meta */}
                {a.time_limit && (
                  <span style={{ fontSize: 11, color: "#4A6480", display: "flex", alignItems: "center", gap: 4, whiteSpace: "nowrap" }}>
                    <Clock size={11} /> {a.time_limit}m
                  </span>
                )}
                <span style={{ fontSize: 11, color: "#4A6480", whiteSpace: "nowrap" }}>
                  {a.question_count ?? 0} {t("exams.questions")}
                </span>
                <span className={`badge ${a.assessment_type === "EXAM" ? "badge-red" : "badge-blue"}`}>
                  {a.assessment_type}
                </span>
                <span className={`badge ${a.is_active ? "badge-green" : "badge-dim"}`}>
                  {a.is_active ? "Active" : "Hidden"}
                </span>

                {/* Actions */}
                <div style={{ display: "flex", gap: 6 }} onClick={(e) => e.stopPropagation()}>
                  <button
                    className="btn-secondary"
                    style={{ padding: "6px 12px", fontSize: 11 }}
                    onClick={() => setSelectedAssessment(a)}
                  >
                    <HelpCircle size={12} /> {t("exams.questions2")}
                  </button>
                  {can("courses.change_assessment") && <WriteAction><button
                    style={{ padding: "6px", borderRadius: 6, border: "none", background: "transparent", color: "#4A6480", cursor: "pointer" }}
                    onClick={() => updateAssessment({ id: a.id, is_active: !a.is_active })}
                    title={a.is_active ? "Hide" : "Show"}
                  >
                    {a.is_active ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button></WriteAction>}
                  {can("courses.delete_assessment") && <WriteAction><button
                    style={{ padding: "6px", borderRadius: 6, border: "none", background: "transparent", color: "#4A6480", cursor: "pointer" }}
                    onClick={async () => { if (await confirm({ title: `Delete “${a.title}”?`, tone: "danger", confirmLabel: t("exams.delete") })) deleteAssessment(a.id); }}
                  >
                    <Trash2 size={14} />
                  </button></WriteAction>}
                </div>
              </div>
            ))}
            {data && (
              <div className="ce-card" style={{ overflow: "hidden" }}>
                <Pager page={data.page ?? page} total={data.count} onChange={setPage} label={t("exams.assessments")} />
              </div>
            )}
          </div>
        )}
      </div>

      {selectedAssessment && (
        <AssessmentQuestionsPanel
          assessment={selectedAssessment}
          onClose={() => setSelectedAssessment(null)}
        />
      )}
    </div>
  );
}
