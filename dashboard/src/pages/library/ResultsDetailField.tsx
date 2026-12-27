/**
 * When students and parents see the answer details of an exam (grade only before that): at once, from a date, or when
 * the teacher shows them; or everything at once except the correct answers. "Show now" opens them early and is saved at once. The server enforces all of it.
 */
import { useState } from "react";
import { ErrorBox, Field } from "@/components/lib/ui";
import { WriteAction } from "@/components/WriteAction";
import { t } from "@/i18n";
import { formatDate } from "@/lib/academic";
import { apiErrorMessage, useReleaseAssessmentDetailsMutation } from "@/services/libraryApi";
import type { LibraryAssessment, ResultsDetail } from "@/types/library";
import { toLocalInput, type ResultsDetailValue } from "./resultsDetail";

export function ResultsDetailField({ item, value, onChange }: {
  item: LibraryAssessment | null; value: ResultsDetailValue; onChange: (v: ResultsDetailValue) => void;
}) {
  const [release, { isLoading }] = useReleaseAssessmentDetailsMutation();
  const [releasedAt, setReleasedAt] = useState(item?.results_released_at ?? null);
  const [hidden, setHidden] = useState(!!item?.details_hidden);
  const [error, setError] = useState<string | null>(null);
  const saved = item?.results_detail ?? "IMMEDIATE";
  const unchanged = value.mode === saved && value.at === toLocalInput(item?.results_detail_at);

  async function showNow() {
    setError(null);
    try {
      const r = await release(item!.id).unwrap();
      setReleasedAt(r.results_released_at ?? null); setHidden(!!r.details_hidden);
    } catch (e) { setError(apiErrorMessage(e)); }
  }

  return (
    <div style={{ display: "grid", gap: 8 }} data-results-detail>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(210px, 100%), 1fr))", gap: 12 }}>
        <Field label={t("library.resultsDetail.label")}>
          <select className="ce-input" value={value.mode} onChange={(e) => onChange({ ...value, mode: e.target.value as ResultsDetail })}>
            <option value="IMMEDIATE">{t("library.resultsDetail.immediate")}</option>
            <option value="AFTER_DATE">{t("library.resultsDetail.afterDate")}</option>
            <option value="ON_RELEASE">{t("library.resultsDetail.onRelease")}</option>
            <option value="NO_ANSWERS">{t("library.resultsDetail.noAnswers")}</option>
          </select>
        </Field>
        {value.mode === "AFTER_DATE" && (
          <Field label={t("library.resultsDetail.date")}>
            <input className="ce-input" type="datetime-local" value={value.at} onChange={(e) => onChange({ ...value, at: e.target.value })} />
          </Field>
        )}
      </div>
      {value.mode !== "IMMEDIATE" && <p style={{ fontSize: 12, color: "var(--text-500)", margin: 0 }}>{t(value.mode === "NO_ANSWERS" ? "library.resultsDetail.noAnswersHint" : "library.resultsDetail.hint")}</p>}
      {(value.mode === "AFTER_DATE" || value.mode === "ON_RELEASE") && item?.max_attempts !== 1 && (
        <p style={{ fontSize: 12, color: "var(--text-500)", margin: 0 }}>{t("library.resultsDetail.retakes")}</p>
      )}
      {unchanged && hidden && (
        <div><WriteAction><button type="button" className="btn-secondary" disabled={isLoading} onClick={() => void showNow()}>{t("library.resultsDetail.showNow")}</button></WriteAction></div>
      )}
      {unchanged && releasedAt && (saved === "AFTER_DATE" || saved === "ON_RELEASE") && (
        <p role="status" style={{ fontSize: 12, color: "var(--text-500)", margin: 0 }}>{t("library.resultsDetail.shownSince", { date: formatDate(releasedAt) })}</p>
      )}
      <ErrorBox message={error} />
    </div>
  );
}
