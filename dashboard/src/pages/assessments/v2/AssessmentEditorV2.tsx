/**
 * The redesigned assessment editor (docs/design/redesign.md §3.2 row 4), shown for staff_ui_v2 = 'v2' only
 * (AssessmentEditorPage picks it): the assessment's questions in a kit table (marks, order, remove), and an
 * inspector that adds questions from the bank or writes a new one into the bank.
 *
 * Presentation only: the same queries and mutations with the same arguments as the current editor (marks saved on
 * blur when changed, order by swapping neighbours, a new question linked once saved), and the same gate: the
 * route's library area, with no extra checks of its own, as today.
 */
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowDown, ArrowRight, ArrowUp, Clock, Plus, Trash2 } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { StaffSurface } from "@/components/StaffSurface";
import { btnClass, FOCUS } from "@/components/kit/styles";
import {
  Alert, Btn, Chip, Input, InspectorPanel, Muted, SearchInput, StaffTopBar, Table, type Column,
} from "@/components/kit/ui";
import {
  apiErrorMessage, useAddAssessmentQuestionMutation, useGetAssessmentQuery, useListQuestionsQuery,
  useRemoveAssessmentQuestionMutation, useReorderAssessmentQuestionsMutation, useUpdateAssessmentQuestionMutation,
} from "@/services/libraryApi";
import type { AssessmentQuestionLink } from "@/types/library";
import { QuestionForm } from "@/pages/questions/v2/QuestionForm";
import { WriteAction } from "@/components/WriteAction";
import { useReadOnly } from "@/lib/suspension";
import { useConfirm } from "@/lib/confirm";

type Side = "picker" | "new" | null;

export function AssessmentEditorV2() {
  const id = Number(useParams().assessmentId);
  const { data, isLoading, isError } = useGetAssessmentQuery(id);
  const [side, setSide] = useState<Side>(null);
  const [error, setError] = useState<string | null>(null);
  const [updateLink] = useUpdateAssessmentQuestionMutation();
  const readOnly = useReadOnly();
  const confirm = useConfirm();
  const [removeLink] = useRemoveAssessmentQuestionMutation();
  const [reorder] = useReorderAssessmentQuestionsMutation();
  const [add] = useAddAssessmentQuestionMutation();

  const links = data?.questions ?? [];
  const wrap = (p: { unwrap: () => Promise<unknown> }) => { setError(null); p.unwrap().catch((e) => setError(apiErrorMessage(e))); };

  async function remove(l: AssessmentQuestionLink) {
    // the question stays in the bank, but students' attempts may already hold it: ask first, as the other deletes do
    if (!(await confirm({
      title: t("assessmentEditor.removeConfirmTitle"), message: t("assessmentEditor.removeConfirmMessage"),
      tone: "danger", confirmLabel: t("assessmentEditor.removeConfirmLabel"),
    }))) return;
    wrap(removeLink(l.id));
  }

  function swap(i: number, j: number) {
    const ids = links.map((l) => l.id);
    [ids[i], ids[j]] = [ids[j], ids[i]];
    wrap(reorder({ assessment: id, ordered_ids: ids }));
  }

  const columns: Column<AssessmentQuestionLink>[] = [
    { key: "n", header: "#", className: "w-10 text-ui-ink-muted", cell: (l) => links.indexOf(l) + 1 },
    {
      key: "text", header: t("questionBank.question"), className: "min-w-[240px]",
      cell: (l) => (
        <div className="flex flex-col gap-1">
          <span dir="auto" className="line-clamp-2 font-medium">{l.question_text}</span>
          {l.issues.length > 0 && <span title={l.issues.join(" ")}><Chip tone="bad" dot>{t("assessmentEditor.needsFixing")}</Chip></span>}
        </div>
      ),
    },
    { key: "type", header: t("questionBank.type"), cell: (l) => <Chip tone="primary">{t(`questionBankV2.type.${l.question_type}`)}</Chip> },
    {
      key: "marks", header: t("assessmentEditor.marks2"), align: "end",
      cell: (l) => (
        <Input type="number" min="0.01" step="0.5" defaultValue={l.marks} aria-label={t("questionBankV2.marksFor", { n: links.indexOf(l) + 1 })}
          className="h-9 w-24 text-end" disabled={readOnly} onBlur={(e) => !readOnly && e.target.value !== l.marks && wrap(updateLink({ id: l.id, marks: e.target.value }))} />
      ),
    },
    {
      key: "actions", header: <span className="sr-only">{t("questionBankV2.actions")}</span>, align: "end",
      cell: (l) => {
        const i = links.indexOf(l);
        return (
          <div className="flex justify-end gap-1.5">
            <WriteAction><Btn size="icon" disabled={i === 0} onClick={() => swap(i, i - 1)} aria-label={t("assessmentEditor.up")}><ArrowUp size={14} aria-hidden="true" /></Btn></WriteAction>
            <WriteAction><Btn size="icon" disabled={i === links.length - 1} onClick={() => swap(i, i + 1)} aria-label={t("assessmentEditor.down")}><ArrowDown size={14} aria-hidden="true" /></Btn></WriteAction>
            <WriteAction><Btn size="icon" tone="danger" onClick={() => remove(l)} aria-label={t("assessmentEditor.removeFromAssessment")}
              title={t("assessmentEditor.removeFromThisAssessmentStays")}><Trash2 size={14} aria-hidden="true" /></Btn></WriteAction>
          </div>
        );
      },
    },
  ];

  const back = (
    <Link to="/library" aria-label={t("questionBankV2.backToLibrary")} title={t("questionBankV2.backToLibrary")}
      className={cn("grid size-9 shrink-0 place-items-center rounded-lg border border-ui-line-strong text-ui-ink-soft hover:bg-ui-sunken", FOCUS)}>
      <ArrowRight size={16} aria-hidden="true" className="ltr:rotate-180" />
    </Link>
  );

  return (
    <StaffSurface className="flex flex-1 flex-col">
      <div data-staff-ui="v2" data-screen="assessment-editor-v2" className="flex flex-1 flex-col">
        <StaffTopBar back={back} eyebrow={t("assessmentEditor.questionsMarksAndOrder")}
          title={data ? data.title : t("questionBankV2.assessment")}
          actions={data && <>
            <WriteAction><Btn onClick={() => setSide("new")}><Plus size={16} aria-hidden="true" /> {t("assessmentEditor.newQuestion")}</Btn></WriteAction>
            <WriteAction><Btn tone="primary" data-action="add-from-bank" onClick={() => setSide("picker")}><Plus size={16} aria-hidden="true" /> {t("assessmentEditor.addFromBank")}</Btn></WriteAction>
          </>} />
        <div className="flex flex-col gap-4 px-7 py-6">
          <Alert message={error} />
          {isLoading && <Muted>{t("assessmentEditor.loading")}</Muted>}
          {isError && <Alert message={t("assessmentEditor.assessmentNotFoundOrAccess")} />}
          {data && (
            <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
              <div className="flex min-w-0 flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2" data-assessment-summary>
                  <Chip tone="primary">{t(`exams.kind.${data.assessment_type}`)}</Chip>
                  <Chip>{t("questionBankV2.questionCount", { count: links.length })}</Chip>
                  <Chip>{t("questionBankV2.totalMarks", { marks: data.total_marks })}</Chip>
                  <Chip><Clock size={12} aria-hidden="true" /> {data.time_limit ? t("questionBankV2.minutes", { count: data.time_limit }) : t("questionBankV2.noTimeLimit")}</Chip>
                </div>
                {data.attempt_count > 0 && (
                  <p role="note" className="m-0 rounded-xl bg-ui-warn-bg px-3 py-2 text-[13px] text-ui-warn">
                    {data.attempt_count} {t("assessmentEditor.attemptsExistChangesApplyTo")}
                  </p>
                )}
                <Table caption={t("assessmentEditor.questionsMarksAndOrder")} columns={columns} rows={links} rowKey={(l) => l.id}
                  stickyHeader empty={t("assessmentEditor.noQuestionsYet")} />
              </div>
              {side === "picker" && (
                <InspectorPanel title={t("assessmentEditor.addQuestionsFromTheBank")} onClose={() => setSide(null)} className="xl:sticky xl:top-20">
                  <BankPicker assessmentId={id} />
                </InspectorPanel>
              )}
              {side === "new" && (
                <InspectorPanel title={t("assessmentEditor.newQuestion")} onClose={() => setSide(null)} className="xl:sticky xl:top-20">
                  <QuestionForm question={null} onClose={() => setSide(null)} onSaved={(q) => wrap(add({ assessment: id, question: q.id }))} />
                </InspectorPanel>
              )}
              {side === null && (
                <aside aria-label={t("staffKit.inspector")} className="hidden rounded-2xl border border-dashed border-ui-line-strong px-6 py-10 text-center xl:block">
                  <Muted>{t("questionBankV2.addHint")}</Muted>
                  <Link to="/question-bank" className={cn(btnClass("quiet", "sm"), "mt-3")}>{t("questionBank.questionBank")}</Link>
                </aside>
              )}
            </div>
          )}
        </div>
      </div>
    </StaffSurface>
  );
}

/** The bank, without the questions already in this assessment: the same search and arguments as the current picker. */
function BankPicker({ assessmentId }: { assessmentId: number }) {
  const [search, setSearch] = useState("");
  const [marks, setMarks] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const { data, isFetching } = useListQuestionsQuery({ search, exclude_assessment: assessmentId, is_active: "true" });
  const [add] = useAddAssessmentQuestionMutation();
  return (
    <div className="flex flex-col gap-3" data-bank-picker>
      <Alert message={error} />
      <SearchInput label={t("assessmentEditor.search")} value={search} onChange={(e) => setSearch(e.target.value)} />
      {isFetching && <Muted>{t("assessmentEditor.searching")}</Muted>}
      {data?.results.length === 0 && <Muted>{t("assessmentEditor.noMoreQuestionsToAdd")}</Muted>}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {data?.results.map((q) => (
          <li key={q.id} className="flex flex-col gap-2 rounded-xl border border-ui-line p-3">
            <span dir="auto" className="text-sm text-ui-ink">{q.text}</span>
            <div className="flex flex-wrap items-center gap-2">
              <Chip tone="primary">{t(`questionBankV2.type.${q.question_type}`)}</Chip>
              {q.issues.length > 0 && <span title={q.issues.join(" ")}><Chip tone="bad" dot>{t("assessmentEditor.needsFixing")}</Chip></span>}
              <Input type="number" min="0.01" step="0.5" placeholder={q.default_marks} value={marks[q.id] ?? ""} aria-label={t("assessmentEditor.marks2")}
                onChange={(e) => setMarks({ ...marks, [q.id]: e.target.value })} className="ms-auto h-9 w-24" />
              <WriteAction><Btn size="sm" tone="primary" disabled={q.issues.length > 0} title={q.issues.join(" ")}
                onClick={() => add({ assessment: assessmentId, question: q.id, marks: marks[q.id] || undefined }).unwrap().catch((e) => setError(apiErrorMessage(e)))}>
                {t("assessmentEditor.add")}
              </Btn></WriteAction>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
