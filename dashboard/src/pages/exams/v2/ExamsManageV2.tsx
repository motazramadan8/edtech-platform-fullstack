/**
 * The redesigned exam management screen (/exams/manage, docs/design/redesign.md §3.2 row 4), shown for
 * staff_ui_v2 = 'v2' only (ExamsPage picks it): the assessments in a kit table with the type and course filters,
 * the create form, and an assessment's questions and choices in an inspector panel.
 *
 * Presentation only: the same queries and mutations with the same arguments as the current page (create, show /
 * hide and delete an assessment; add, edit and delete its questions; add, edit, mark correct and delete choices;
 * the true/false shortcut), the same per-action permissions (courses.add_assessment, courses.change_assessment,
 * courses.delete_assessment), and ?highlight=<id> still opens that assessment. Timing is shown as today: the
 * assessment's time limit.
 */
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Check, ChevronDown, Clock, Eye, EyeOff, HelpCircle, Pencil, Plus, Trash2, X } from "lucide-react";
import { t } from "@/i18n";
import { useConfirm } from "@/lib/confirm";
import { pageSizeParam, usePage, usePageSize } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { StaffSurface } from "@/components/StaffSurface";
import { FOCUS } from "@/components/kit/styles";
import {
  Alert, Btn, Card, CardTitle, Chip, Field, Input, InspectorPanel, Muted, Select, StaffTopBar, Table, TablePager, Textarea, type Column,
} from "@/components/kit/ui";
import {
  useGetCoursesQuery, useGetCourseModulesQuery,
  useGetAllAssessmentsQuery, useCreateAssessmentMutation, useUpdateAssessmentMutation, useDeleteAssessmentMutation,
  useGetAssessmentQuestionsQuery, useCreateQuestionMutation, useUpdateQuestionMutation, useDeleteQuestionMutation,
  useCreateChoiceMutation, useUpdateChoiceMutation, useDeleteChoiceMutation,
} from "@/services/coursesApi";
import { apiErrorMessage } from "@/services/libraryApi";
import type { Assessment, Question, QuestionChoice } from "@/types";
import { ExamsTabsV2 } from "./ExamsTabsV2";
import { WriteAction } from "@/components/WriteAction";
import { useReadOnly } from "@/lib/suspension";

const Q_TYPES: Question["question_type"][] = ["MCQ", "MULTI_SELECT", "TRUE_FALSE", "SHORT_ANSWER"];
const TYPE_LABEL: Record<Question["question_type"], () => string> = {
  MCQ: () => t("exams.multipleChoiceMcq"),
  MULTI_SELECT: () => t("exams.multiSelect"),
  TRUE_FALSE: () => t("exams.trueFalse"),
  SHORT_ANSWER: () => t("exams.shortAnswer"),
};
/** "Course › Module", whichever parts exist: an assessment with neither shows no line (no lone separator). */
const trail = (a: Pick<Assessment, "course_title" | "module_title">) => [a.course_title, a.module_title].filter(Boolean).join(" › ");
const kind = (type: Assessment["assessment_type"]) => t(`exams.kind.${type}`);

/* ── A choice ─────────────────────────────────────────────────────────── */
function ChoiceRow({ choice, onUpdate, onDelete }: {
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
    <li data-choice className={cn("flex items-center gap-2 rounded-xl border px-2.5 py-1.5",
      choice.is_correct ? "border-ui-good bg-ui-good-bg" : "border-ui-line")}>
      <WriteAction><button type="button" onClick={() => onUpdate({ id: choice.id, is_correct: !choice.is_correct })} aria-pressed={choice.is_correct}
        aria-label={choice.is_correct ? t("examsV2.markWrong") : t("examsV2.markCorrect")}
        className={cn("grid size-5 shrink-0 cursor-pointer place-items-center rounded-md border", FOCUS,
          choice.is_correct ? "border-ui-good bg-ui-good text-ui-on-primary" : "border-ui-line-strong bg-ui-card")}>
        {choice.is_correct && <Check size={12} aria-hidden="true" />}
      </button></WriteAction>
      {editing ? (
        <>
          <Input autoFocus dir="auto" value={text} onChange={(e) => setText(e.target.value)} aria-label={t("examsV2.choiceText")} className="h-8 flex-1"
            onKeyDown={(e) => { if (e.key === "Enter" && !readOnly) save(); if (e.key === "Escape") setEditing(false); }} />
          <WriteAction><Btn size="icon" className="size-8" onClick={save} aria-label={t("examsV2.save")}><Check size={14} aria-hidden="true" /></Btn></WriteAction>
          <Btn size="icon" className="size-8" onClick={() => setEditing(false)} aria-label={t("exams.cancel")}><X size={14} aria-hidden="true" /></Btn>
        </>
      ) : (
        <>
          <span dir="auto" className={cn("flex-1 text-[13.5px]", choice.is_correct ? "text-ui-good" : "text-ui-ink-soft")}>{choice.text}</span>
          <WriteAction><Btn size="icon" className="size-8" onClick={() => setEditing(true)} aria-label={t("examsV2.editChoice")}><Pencil size={13} aria-hidden="true" /></Btn></WriteAction>
          <WriteAction><Btn size="icon" tone="danger" className="size-8" onClick={() => onDelete(choice.id)} aria-label={t("examsV2.deleteChoice")}><Trash2 size={13} aria-hidden="true" /></Btn></WriteAction>
        </>
      )}
    </li>
  );
}

/* ── A question ───────────────────────────────────────────────────────── */
function QuestionBlock({ question, index, onUpdate, onDelete }: {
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

  return (
    <li data-question className="overflow-hidden rounded-xl border border-ui-line bg-ui-card">
      <div className="flex flex-wrap items-start gap-2.5 px-3.5 py-3">
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-ui-tint-primary text-xs font-bold text-ui-primary-ink">{index + 1}</span>
        {editing ? (
          <div className="flex flex-1 items-center gap-1.5">
            <Input autoFocus dir="auto" value={editText} onChange={(e) => setEditText(e.target.value)} aria-label={t("exams.questionText")} className="h-9 flex-1"
              onKeyDown={(e) => { if (e.key === "Enter" && !readOnly) saveEdit(); if (e.key === "Escape") setEditing(false); }} />
            <WriteAction><Btn size="icon" onClick={saveEdit} aria-label={t("examsV2.save")}><Check size={14} aria-hidden="true" /></Btn></WriteAction>
            <Btn size="icon" onClick={() => setEditing(false)} aria-label={t("exams.cancel")}><X size={14} aria-hidden="true" /></Btn>
          </div>
        ) : (
          <button type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}
            className={cn("flex flex-1 cursor-pointer items-start gap-2 border-0 bg-transparent p-0 text-start", FOCUS)}>
            <span dir="auto" className="flex-1 text-sm leading-relaxed text-ui-ink">{question.text}</span>
            <ChevronDown size={16} aria-hidden="true" className={cn("mt-0.5 shrink-0 text-ui-ink-muted transition-transform", !expanded && "ltr:-rotate-90 rtl:rotate-90")} />
          </button>
        )}
        <div className="flex w-full items-center gap-1 ps-8">
          <Chip tone="primary">{TYPE_LABEL[question.question_type]?.() ?? question.question_type}</Chip>
          <span className="me-auto text-xs text-ui-ink-muted">{question.choices?.length ?? 0} {t("exams.choices")}</span>
          <WriteAction><Btn size="icon" className="size-8" onClick={() => { setEditing(true); setEditText(question.text); setExpanded(true); }} aria-label={t("examsV2.editQuestion")}>
            <Pencil size={13} aria-hidden="true" />
          </Btn></WriteAction>
          <WriteAction><Btn size="icon" tone="danger" className="size-8" aria-label={t("exams.delete")}
            onClick={async () => { if (await confirm({ title: t("exams.deleteThisQuestion"), tone: "danger", confirmLabel: t("exams.delete") })) onDelete(question.id); }}>
            <Trash2 size={13} aria-hidden="true" />
          </Btn></WriteAction>
        </div>
      </div>

      {expanded && hasChoices && (
        <div className="flex flex-col gap-2 border-t border-ui-line px-3.5 py-3">
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {(question.choices ?? []).map((c) => (
              <ChoiceRow key={c.id} choice={c} onUpdate={(data) => runChoice(updateChoice(data))} onDelete={(id) => runChoice(deleteChoice(id))} />
            ))}
          </ul>
          <Alert message={choiceError} />
          {question.question_type === "TRUE_FALSE" && (question.choices?.length ?? 0) === 0 ? (
            <div><WriteAction><Btn size="sm" onClick={addTrueFalse}><Plus size={14} aria-hidden="true" /> {t("exams.autoAddTrueFalseChoices")}</Btn></WriteAction></div>
          ) : (
            <div className="flex gap-1.5">
              <Input dir="auto" value={addChoiceText} onChange={(e) => setAddChoiceText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !readOnly && addChoice()}
                placeholder={t("exams.newChoiceText")} aria-label={t("exams.newChoiceText")} className="h-9 flex-1" />
              <WriteAction><Btn size="sm" className="h-9" onClick={addChoice}><Plus size={14} aria-hidden="true" /> {t("exams.add")}</Btn></WriteAction>
            </div>
          )}
        </div>
      )}
      {expanded && !hasChoices && (
        <div className="border-t border-ui-line px-3.5 py-3"><Muted>{t("exams.shortAnswerStudentsTypeA")}</Muted></div>
      )}
    </li>
  );
}

/* ── An assessment's questions (inspector) ───────────────────────────── */
function AssessmentQuestions({ assessment, onClose }: { assessment: Assessment; onClose: () => void }) {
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
    <InspectorPanel title={assessment.title} onClose={onClose} className="xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-auto"
      actions={<WriteAction><Btn size="sm" tone="primary" onClick={() => setShowAddQ(true)}><Plus size={14} aria-hidden="true" /> {t("exams.addQuestion")}</Btn></WriteAction>}>
      <div className="flex flex-wrap items-center gap-2" data-assessment-meta>
        <Chip tone={assessment.assessment_type === "EXAM" ? "accent" : "primary"}>{kind(assessment.assessment_type)}</Chip>
        {assessment.time_limit && <Chip><Clock size={12} aria-hidden="true" /> {assessment.time_limit} {t("exams.min")}</Chip>}
        {trail(assessment) && <span dir="auto" className="text-xs text-ui-ink-muted">{trail(assessment)}</span>}
      </div>
      {showAddQ && (
        <div className="flex flex-col gap-2 rounded-xl border border-ui-primary-ink/40 bg-ui-tint-primary p-3" data-add-question>
          <Field label={t("exams.newQuestion")}>
            <Textarea autoFocus dir="auto" value={qForm.text} onChange={(e) => setQForm({ ...qForm, text: e.target.value })} placeholder={t("exams.questionText")} />
          </Field>
          <div className="flex gap-2">
            <Select value={qForm.question_type} aria-label={t("exams.type")} onChange={(e) => setQForm({ ...qForm, question_type: e.target.value as Question["question_type"] })} className="flex-1">
              {Q_TYPES.map((qt) => <option key={qt} value={qt}>{TYPE_LABEL[qt]()}</option>)}
            </Select>
            <WriteAction><Btn tone="primary" onClick={handleAddQuestion}>{t("exams.add")}</Btn></WriteAction>
            <Btn size="icon" className="size-10" onClick={() => setShowAddQ(false)} aria-label={t("exams.cancel")}><X size={15} aria-hidden="true" /></Btn>
          </div>
        </div>
      )}
      {isLoading ? <Muted>{t("exams.loadingQuestions")}</Muted> : questions.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-8 text-center">
          <HelpCircle size={28} aria-hidden="true" className="text-ui-ink-muted opacity-50" />
          <Muted>{t("exams.noQuestionsYetAddThe")}</Muted>
        </div>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {questions.map((q, i) => (
            <QuestionBlock key={q.id} question={q} index={i} onUpdate={(data) => updateQuestion(data)} onDelete={(id) => deleteQuestion(id)} />
          ))}
        </ol>
      )}
    </InspectorPanel>
  );
}

/* ── Create form ─────────────────────────────────────────────────────── */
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
    <div data-create-assessment><Card>
      <CardTitle>{t("exams.newAssessment")}</CardTitle>
      <div className="flex flex-col gap-3 p-5">
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={t("exams.course")}>
            <Select value={selectedCourse} onChange={(e) => { setSelectedCourse(Number(e.target.value) || ""); setForm({ ...form, module: "" }); }}>
              <option value="">{t("exams.selectCourse")}</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </Select>
          </Field>
          <Field label={t("exams.module")} hint={modulesFetching ? t("exams.loading") : undefined}>
            <Select value={form.module} onChange={(e) => setForm({ ...form, module: Number(e.target.value) || "" })} disabled={!selectedCourse || modulesFetching}>
              <option value="">{!selectedCourse ? t("examsV2.courseFirst") : modules.length === 0 ? t("examsV2.noModules") : t("examsV2.selectModule")}</option>
              {modules.map((m) => <option key={m.id} value={m.id}>{m.parent ? "↳ " : ""}{m.title}</option>)}
            </Select>
          </Field>
        </div>
        <Field label={t("exams.title")}>
          <Input autoFocus dir="auto" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={t("exams.assessmentTitle")} />
        </Field>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label={t("exams.type")}>
            <Select value={form.assessment_type} onChange={(e) => setForm({ ...form, assessment_type: e.target.value as "QUIZ" | "EXAM" })}>
              <option value="QUIZ">{t("exams.quiz")}</option>
              <option value="EXAM">{t("exams.exam")}</option>
            </Select>
          </Field>
          <Field label={t("exams.timeLimitMin")}>
            <Input type="number" min="1" value={form.time_limit} onChange={(e) => setForm({ ...form, time_limit: e.target.value })} placeholder={t("exams.noLimit")} />
          </Field>
          <Field label={t("exams.description")}>
            <Input dir="auto" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={t("exams.optional")} />
          </Field>
        </div>
        <div className="flex gap-2">
          <WriteAction><Btn tone="primary" onClick={handleCreate} disabled={!form.module || !form.title.trim()}><Plus size={16} aria-hidden="true" /> {t("exams.createAssessment")}</Btn></WriteAction>
          <Btn onClick={onClose}>{t("exams.cancel")}</Btn>
        </div>
      </div>
    </Card></div>
  );
}

/* ── Page ─────────────────────────────────────────────────────────────── */
export function ExamsManageV2() {
  const [searchParams] = useSearchParams();
  const highlightId = searchParams.get("highlight") ? parseInt(searchParams.get("highlight")!) : null;

  const { data: courses = [] } = useGetCoursesQuery();
  const [courseFilter, setCourseFilter] = useState<number | "">("");
  const [typeFilter, setTypeFilter] = useState<"" | "EXAM" | "QUIZ">("");
  const [selectedAssessment, setSelectedAssessment] = useState<Assessment | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const [pageSize, setPageSize] = usePageSize();
  const [page, setPage] = usePage(`${courseFilter}|${typeFilter}|${pageSize}`);
  const { data, isLoading, isFetching } = useGetAllAssessmentsQuery({
    course: courseFilter || undefined,
    type: typeFilter || undefined,
    page,
    page_size: pageSizeParam(pageSize),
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

  const columns: Column<Assessment>[] = [
    {
      key: "title", header: t("exams.title"), className: "min-w-[220px]",
      cell: (a) => (
        <div className="flex flex-col">
          <span dir="auto" data-assessment-title className="font-semibold">{a.title}</span>
          {trail(a) && <span dir="auto" className="text-xs text-ui-ink-muted">{trail(a)}</span>}
          <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-ui-ink-muted">
            {a.time_limit && <span className="inline-flex items-center gap-1"><Clock size={12} aria-hidden="true" /> {a.time_limit} {t("exams.min")}</span>}
            <span>{a.question_count ?? 0} {t("exams.questions")}</span>
          </span>
        </div>
      ),
    },
    { key: "type", header: t("exams.type"), cell: (a) => <Chip tone={a.assessment_type === "EXAM" ? "accent" : "primary"}>{kind(a.assessment_type)}</Chip> },
    { key: "status", header: t("examsV2.status"), cell: (a) => <Chip tone={a.is_active ? "good" : "neutral"} dot>{a.is_active ? t("examsV2.active") : t("examsV2.hidden")}</Chip> },
    {
      key: "actions", header: <span className="sr-only">{t("examsV2.actions")}</span>, align: "end",
      cell: (a) => (
        <div className="flex justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
          <Btn size="sm" data-action="questions" onClick={() => setSelectedAssessment(a)} aria-label={t("exams.questions2")} title={t("exams.questions2")}>
            <HelpCircle size={14} aria-hidden="true" /> <span className={cn(selectedAssessment && "sr-only")}>{t("exams.questions2")}</span>
          </Btn>
          {can("courses.change_assessment") && (
            <WriteAction><Btn size="icon" className="size-8" onClick={() => updateAssessment({ id: a.id, is_active: !a.is_active })}
              aria-label={a.is_active ? t("examsV2.hide") : t("examsV2.show")} title={a.is_active ? t("examsV2.hide") : t("examsV2.show")}>
              {a.is_active ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
            </Btn></WriteAction>
          )}
          {can("courses.delete_assessment") && (
            <WriteAction><Btn size="icon" tone="danger" className="size-8" aria-label={t("exams.delete")}
              onClick={async () => { if (await confirm({ title: t("examsV2.deleteAssessment", { title: a.title }), tone: "danger", confirmLabel: t("exams.delete") })) deleteAssessment(a.id); }}>
              <Trash2 size={14} aria-hidden="true" />
            </Btn></WriteAction>
          )}
        </div>
      ),
    },
  ];

  const empty = isLoading ? t("exams.loadingAssessments") : t("exams.noAssessmentsFoundCreateYour");

  return (
    <StaffSurface className="flex flex-1 flex-col">
      <div data-staff-ui="v2" data-screen="exams-manage-v2" className="flex flex-1 flex-col">
        <StaffTopBar title={t("exams.examsQuizzes")} eyebrow={t("exams.createAndManageAssessmentsAcross")}
          actions={can("courses.add_assessment") ? (
            <WriteAction><Btn tone="primary" data-action="new-assessment" onClick={() => setShowCreate(true)}><Plus size={16} aria-hidden="true" /> {t("exams.newAssessment")}</Btn></WriteAction>
          ) : undefined} />
        <div className="flex flex-col gap-4 px-7 py-6">
          <ExamsTabsV2 />
          <div className="flex flex-wrap items-center gap-3">
            <div role="group" aria-label={t("exams.type")} className="inline-flex gap-1 rounded-xl bg-ui-sunken p-1 text-[13px]">
              {(["", "EXAM", "QUIZ"] as const).map((ty) => (
                <button key={ty} type="button" aria-pressed={typeFilter === ty} onClick={() => setTypeFilter(ty)}
                  className={cn("cursor-pointer rounded-[9px] px-3.5 py-1.5", FOCUS,
                    typeFilter === ty ? "bg-ui-card font-semibold text-ui-ink shadow-sm" : "text-ui-ink-muted hover:text-ui-ink")}>
                  {ty ? kind(ty) : t("exams.all")}
                </button>
              ))}
            </div>
            <Select value={courseFilter} onChange={(e) => setCourseFilter(Number(e.target.value) || "")} aria-label={t("exams.course")} className="w-auto min-w-[200px]">
              <option value="">{t("exams.allCourses")}</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </Select>
            <Muted className="ms-auto">{data?.count ?? 0} {t("exams.assessments")}</Muted>
          </div>

          {showCreate && <CreateAssessmentForm onClose={() => setShowCreate(false)} />}

          <div className={cn("grid items-start gap-5", selectedAssessment && "xl:grid-cols-[minmax(0,1fr)_440px]")}>
            <div className="flex min-w-0 flex-col gap-3">
              <Table caption={t("exams.examsQuizzes")} columns={columns} rows={assessments} rowKey={(a) => a.id} stickyHeader
                busy={isFetching && !isLoading} empty={empty} selectedKey={selectedAssessment?.id ?? null} />
              {data && <TablePager page={data.page ?? page} total={data.count} onChange={setPage} busy={isFetching}
                pageSize={pageSize} onPageSizeChange={setPageSize} />}
            </div>
            {selectedAssessment && (
              <AssessmentQuestions key={selectedAssessment.id} assessment={selectedAssessment} onClose={() => setSelectedAssessment(null)} />
            )}
          </div>
        </div>
      </div>
    </StaffSurface>
  );
}
