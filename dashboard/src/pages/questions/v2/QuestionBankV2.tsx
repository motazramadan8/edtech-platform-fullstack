/**
 * The redesigned question bank (docs/design/redesign.md §3.2 row 4), shown for staff_ui_v2 = 'v2' only
 * (QuestionBankPage picks it). A kit table with search and filters, and the editor in an inspector panel.
 *
 * Presentation only: the same list, topic, save and delete calls with the same arguments as the current page, and
 * the same per-action permissions (courses.add_question, courses.change_question, courses.delete_question; a
 * question the server marks can_edit = false stays read-only). The question bank is shared core
 * (docs/design/all-modules-behind-flags.md §8.1): nothing here depends on the exam screens.
 */
import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { t } from "@/i18n";
import { useConfirm } from "@/lib/confirm";
import { pageSizeParam, usePage, usePageSize } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { StaffSurface } from "@/components/StaffSurface";
import {
  Alert, Btn, Chip, InspectorPanel, Muted, SearchInput, Select, StaffTopBar, Table, TablePager, type Column,
} from "@/components/kit/ui";
import { apiErrorMessage, useDeleteQuestionMutation, useListQuestionsQuery, useListTopicsQuery } from "@/services/libraryApi";
import type { BankQuestion } from "@/types/library";
import { useNavigate } from "react-router-dom";
import { usePronunciationGuide } from "@/pages/speaking/usePronunciationGuide";
import { useSpeakingEnabled } from "@/pages/speaking/useSpeakingEnabled";
import { QuestionForm } from "./QuestionForm";
import { DIFFICULTIES, TYPE_KEYS, topicLabel } from "./labels";
import { WriteAction } from "@/components/WriteAction";

const DIFFICULTY_TONE = { EASY: "good", MEDIUM: "neutral", HARD: "warn" } as const;

export function QuestionBankV2() {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [pageSize, setPageSize] = usePageSize();
  const [page, setPage] = usePage(`${JSON.stringify(filters)}|${pageSize}`);
  const { can } = usePermissions();
  const [editing, setEditing] = useState<BankQuestion | "new" | null>(null);
  const navigate = useNavigate();
  // with the pronunciation guide on, a Speaking question is edited on its own page (SpeakingQuestionPage)
  const ownPage = usePronunciationGuide();
  const [error, setError] = useState<string | null>(null);
  const { data, isLoading, isFetching } = useListQuestionsQuery({ ...filters, page, page_size: pageSizeParam(pageSize) });
  const { data: topics = [] } = useListTopicsQuery();
  const [del] = useDeleteQuestionMutation();
  const confirm = useConfirm();
  const set = (k: string, v: string) => { setFilters({ ...filters, [k]: v || undefined } as Record<string, string>); };
  const typeKeys = useSpeakingEnabled() ? [...TYPE_KEYS, "SPEAKING" as const] : TYPE_KEYS; // Speaking only while ai_speaking is on
  const canChange = can("courses.change_question");
  const canDelete = can("courses.delete_question");

  async function remove(q: BankQuestion) {
    if (!(await confirm({ title: t("questionBank.deleteThisQuestion"), message: t("questionBank.itWillBeRemovedFrom"), tone: "danger", confirmLabel: t("questionBank.delete") }))) return;
    try {
      await del(q.id).unwrap();
      if (editing !== "new" && editing?.id === q.id) setEditing(null);
    } catch (e) { setError(apiErrorMessage(e)); }
  }

  const columns: Column<BankQuestion>[] = [
    {
      key: "text", header: t("questionBank.question"), className: "min-w-[200px]",
      cell: (q) => (
        <div className="flex flex-col gap-1">
          <span dir="auto" data-question-text className="line-clamp-2 font-medium">{q.text}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ui-ink-muted">
            {q.topic_name && <bdi>{q.topic_name}</bdi>}
            <span>{t("questionBankV2.usedInCount", { count: q.usage_count })}</span>
            {q.issues.length > 0 && <span title={q.issues.join(" ")}><Chip tone="bad" dot>{t("questionBank.needsFixing")}</Chip></span>}
          </span>
        </div>
      ),
    },
    { key: "type", header: t("questionBank.type"), cell: (q) => <Chip tone="primary">{t(`questionBankV2.type.${q.question_type}`)}</Chip> },
    {
      key: "difficulty", header: t("questionBank.difficulty"),
      cell: (q) => <Chip tone={DIFFICULTY_TONE[q.difficulty] ?? "neutral"}>{t(`questionBank.${q.difficulty.toLowerCase()}`)}</Chip>,
    },
    { key: "marks", header: t("questionBankV2.marks"), align: "end", cell: (q) => q.default_marks },
    {
      key: "actions", header: <span className="sr-only">{t("questionBankV2.actions")}</span>, align: "end",
      cell: (q) => (
        <div className="flex justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
          {canChange && (
            <WriteAction><Btn size="icon" data-action="edit" disabled={!q.can_edit} onClick={() => ownPage && q.question_type === "SPEAKING" ? navigate(`/question-bank/speaking/${q.id}`) : setEditing(q)} aria-label={t("questionBank.edit")}>
              <Pencil size={14} aria-hidden="true" />
            </Btn></WriteAction>
          )}
          {canDelete && (
            <WriteAction><Btn size="icon" tone="danger" disabled={!q.can_edit} onClick={() => remove(q)} aria-label={t("questionBank.delete")}>
              <Trash2 size={14} aria-hidden="true" />
            </Btn></WriteAction>
          )}
        </div>
      ),
    },
  ];

  const empty = isLoading ? t("questionBank.loading") : t("questionBank.noQuestionsMatch");

  return (
    <StaffSurface className="flex flex-1 flex-col">
      <div data-staff-ui="v2" data-screen="question-bank-v2" className="flex flex-1 flex-col">
        <StaffTopBar title={t("questionBank.questionBank")} eyebrow={t("questionBank.reusableQuestionsMarksAreSet")}
          actions={can("courses.add_question") ? (
            <WriteAction><Btn tone="primary" onClick={() => setEditing("new")}><Plus size={16} aria-hidden="true" /> {t("questionBank.newQuestion")}</Btn></WriteAction>
          ) : undefined} />
        <div className="flex flex-col gap-4 px-7 py-6">
          <Alert message={error} />
          <div className={cn("grid items-start gap-5", editing && "xl:grid-cols-[minmax(0,1fr)_400px]")}>
            <div className="flex min-w-0 flex-col gap-3">
              <div role="search" className="flex flex-wrap gap-2">
                <SearchInput label={t("questionBank.searchText")} onChange={(e) => set("search", e.target.value)} className="min-w-[220px] flex-1" />
                <Select aria-label={t("questionBank.type")} className="w-auto" onChange={(e) => set("question_type", e.target.value)}>
                  <option value="">{t("questionBank.allTypes")}</option>
                  {typeKeys.map((k) => <option key={k} value={k}>{t(`questionBankV2.type.${k}`)}</option>)}
                </Select>
                <Select aria-label={t("questionBank.difficulty")} className="w-auto" onChange={(e) => set("difficulty", e.target.value)}>
                  <option value="">{t("questionBank.anyDifficulty")}</option>
                  {DIFFICULTIES.map((d) => <option key={d} value={d}>{t(`questionBank.${d.toLowerCase()}`)}</option>)}
                </Select>
                <Select aria-label={t("questionBank.topic")} className="w-auto max-w-[220px]" onChange={(e) => set("topic", e.target.value)}>
                  <option value="">{t("questionBank.allTopics")}</option>
                  {topics.map((topic) => <option key={topic.id} value={topic.id}>{topicLabel(topic)}</option>)}
                </Select>
              </div>
              {data && <Muted>{t("questionBankV2.count", { count: data.count })}</Muted>}
              <Table caption={t("questionBank.questionBank")} columns={columns} rows={data?.results ?? []} rowKey={(q) => q.id}
                stickyHeader busy={isFetching && !isLoading} empty={empty}
                selectedKey={editing && editing !== "new" ? editing.id : null} />
              {data && <TablePager page={data.page ?? page} total={data.count} onChange={setPage} busy={isFetching}
                pageSize={pageSize} onPageSizeChange={setPageSize} />}
            </div>
            {editing && (
              <InspectorPanel title={editing === "new" ? t("questionBank.newQuestion") : t("questionBankV2.editQuestion")}
                onClose={() => setEditing(null)} className="xl:sticky xl:top-20">
                <QuestionForm key={editing === "new" ? "new" : editing.id} question={editing === "new" ? null : editing} onClose={() => setEditing(null)}
                  onSpeaking={ownPage && editing === "new" ? () => navigate("/question-bank/speaking/new") : undefined} />
              </InspectorPanel>
            )}
          </div>
        </div>
      </div>
    </StaffSurface>
  );
}
