/** Assessment editor: questions from the bank with assessment-specific marks and order. */
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { Empty, ErrorBox, Modal, Panel } from "@/components/lib/ui";
import {
  apiErrorMessage, useAddAssessmentQuestionMutation, useGetAssessmentQuery, useListQuestionsQuery,
  useRemoveAssessmentQuestionMutation, useReorderAssessmentQuestionsMutation, useUpdateAssessmentQuestionMutation,
} from "@/services/libraryApi";
import { QuestionEditor } from "@/pages/questions/QuestionBankPage";
import { t } from "@/i18n";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { AssessmentEditorV2 } from "./v2/AssessmentEditorV2";
import { WriteAction } from "@/components/WriteAction";
import { useReadOnly } from "@/lib/suspension";

/**
 * The staff_ui_v2 switch (docs/design/redesign.md §3.2, §6.2): the redesigned editor for 'v2', the current one
 * otherwise. Until the server config answers, a loading line: never the current screen first and then the new one.
 */
export function AssessmentEditorPage() {
  const version = useStaffUiVersion();
  if (version === "loading") return <div aria-busy="true"><Empty>{t("assessmentEditor.loading")}</Empty></div>;
  if (version === "v2") return <AssessmentEditorV2 />;
  return <AssessmentEditorV1 />;
}

function AssessmentEditorV1() {
  const id = Number(useParams().assessmentId);
  const { data, isLoading, isError } = useGetAssessmentQuery(id);
  const [picking, setPicking] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updateLink] = useUpdateAssessmentQuestionMutation();
  const readOnly = useReadOnly();
  const [removeLink] = useRemoveAssessmentQuestionMutation();
  const [reorder] = useReorderAssessmentQuestionsMutation();
  const [add] = useAddAssessmentQuestionMutation();

  const links = data?.questions ?? [];
  const wrap = (p: { unwrap: () => Promise<unknown> }) => { setError(null); p.unwrap().catch((e) => setError(apiErrorMessage(e))); };

  function swap(i: number, j: number) {
    const ids = links.map((l) => l.id);
    [ids[i], ids[j]] = [ids[j], ids[i]];
    wrap(reorder({ assessment: id, ordered_ids: ids }));
  }

  return (
    <div>
      <TopBar title={data ? `Assessment — ${data.title}` : "Assessment"} subtitle={t("assessmentEditor.questionsMarksAndOrder")} />
      <div style={{ padding: 28 }}>
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <Link to="/library" className="btn-secondary">{t("assessmentEditor.library")}</Link>
        </div>
        <ErrorBox message={error} />
        {isLoading && <Empty>{t("assessmentEditor.loading")}</Empty>}
        {isError && <ErrorBox message={t("assessmentEditor.assessmentNotFoundOrAccess")} />}
        {data && (
          <Panel
            title={`${links.length} questions · total ${data.total_marks} marks · ${data.time_limit ? `${data.time_limit} min` : "no time limit"}`}
            actions={<>
              <WriteAction><button className="btn-secondary" onClick={() => setCreating(true)}><Plus size={13} /> {t("assessmentEditor.newQuestion")}</button></WriteAction>
              <WriteAction><button className="btn-primary" onClick={() => setPicking(true)}><Plus size={13} /> {t("assessmentEditor.addFromBank")}</button></WriteAction>
            </>}
          >
            {data.attempt_count > 0 && <p style={{ fontSize: 12, color: "var(--legacy-warn-ink, #FCD34D)", marginBottom: 10 }}>{data.attempt_count} {t("assessmentEditor.attemptsExistChangesApplyTo")}</p>}
            {links.length === 0 && <Empty>{t("assessmentEditor.noQuestionsYet")}</Empty>}
            {links.map((l, i) => (
              <div key={l.id} className="ce-row" style={{ display: "flex", gap: 8, alignItems: "center", padding: "10px 6px" }}>
                <span style={{ width: 24, color: "var(--text-500)", fontSize: 12 }}>{i + 1}.</span>
                <span style={{ flex: 1, fontSize: 13 }}>{l.question_text}</span>
                {l.issues.length > 0 && <span className="badge badge-red" title={l.issues.join(" ")}>{t("assessmentEditor.needsFixing")}</span>}
                <span className="badge badge-blue">{l.question_type}</span>
                <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12 }}>
                  {t("assessmentEditor.marks")}
                  <input className="ce-input" type="number" min="0.01" step="0.5" defaultValue={l.marks} style={{ width: 80, padding: "4px 8px" }} disabled={readOnly}
                    onBlur={(e) => !readOnly && e.target.value !== l.marks && wrap(updateLink({ id: l.id, marks: e.target.value }))} />
                </label>
                <WriteAction><button className="btn-secondary" disabled={i === 0} onClick={() => swap(i, i - 1)} aria-label={t("assessmentEditor.up")}><ArrowUp size={12} /></button></WriteAction>
                <WriteAction><button className="btn-secondary" disabled={i === links.length - 1} onClick={() => swap(i, i + 1)} aria-label={t("assessmentEditor.down")}><ArrowDown size={12} /></button></WriteAction>
                <WriteAction><button className="btn-danger" onClick={() => wrap(removeLink(l.id))} aria-label={t("assessmentEditor.removeFromAssessment")} title={t("assessmentEditor.removeFromThisAssessmentStays")}><Trash2 size={12} /></button></WriteAction>
              </div>
            ))}
          </Panel>
        )}
      </div>
      {picking && <BankPicker assessmentId={id} onClose={() => setPicking(false)} />}
      {creating && <QuestionEditor question={null} onClose={() => setCreating(false)}
        onSaved={(q) => wrap(add({ assessment: id, question: q.id }))} />}
    </div>
  );
}

function BankPicker({ assessmentId, onClose }: { assessmentId: number; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const [marks, setMarks] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const { data, isFetching } = useListQuestionsQuery({ search, exclude_assessment: assessmentId, is_active: "true" });
  const [add] = useAddAssessmentQuestionMutation();
  return (
    <Modal title={t("assessmentEditor.addQuestionsFromTheBank")} onClose={onClose}>
      <ErrorBox message={error} />
      <input className="ce-input" placeholder={t("assessmentEditor.search")} value={search} onChange={(e) => setSearch(e.target.value)} style={{ marginBottom: 10 }} />
      {isFetching && <Empty>{t("assessmentEditor.searching")}</Empty>}
      {data?.results.length === 0 && <Empty>{t("assessmentEditor.noMoreQuestionsToAdd")}</Empty>}
      {data?.results.map((q) => (
        <div key={q.id} className="ce-row" style={{ display: "flex", gap: 8, alignItems: "center", padding: "8px 4px" }}>
          <span style={{ flex: 1, fontSize: 13 }}>{q.text}</span>
          <span className="badge badge-blue">{q.question_type}</span>
          <input className="ce-input" type="number" min="0.01" step="0.5" placeholder={q.default_marks} value={marks[q.id] ?? ""} style={{ width: 80, padding: "4px 8px" }} onChange={(e) => setMarks({ ...marks, [q.id]: e.target.value })} aria-label={t("assessmentEditor.marks2")} />
          <WriteAction><button className="btn-primary" disabled={q.issues.length > 0} title={q.issues.join(" ")}
            onClick={() => add({ assessment: assessmentId, question: q.id, marks: marks[q.id] || undefined }).unwrap().catch((e) => setError(apiErrorMessage(e)))}>{t("assessmentEditor.add")}</button></WriteAction>
        </div>
      ))}
    </Modal>
  );
}
