import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { ErrorBox } from "@/components/lib/ui";
import { useSaveStudioChaptersMutation, studioErrorMessage, type StudioChapter } from "@/services/studioApi";
import { t } from "@/i18n";
import { fmtTime, parseTime } from "./time";
import { WriteAction } from "@/components/WriteAction";

interface Row { key: number; title: string; time: string }

/** Edit all chapters, then save them as one set (the server checks: first at 0:00, ≥ 5 s each, inside the video). */
export function ChapterEditor({ lectureId, chapters, current, canEdit }: { lectureId: number; chapters: StudioChapter[]; current: number; canEdit: boolean }) {
  const [rows, setRows] = useState<Row[]>(() => chapters.map((c, i) => ({ key: i, title: c.title, time: fmtTime(c.start_seconds) })));
  const [save, { isLoading }] = useSaveStudioChaptersMutation();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const nextKey = () => Math.max(0, ...rows.map((r) => r.key)) + 1;

  function add(at: number) {
    setSaved(false);
    setRows((r) => [...r, { key: nextKey(), title: "", time: fmtTime(at) }]);
  }

  async function submit() {
    setError(null);
    const out: StudioChapter[] = [];
    for (const r of rows) {
      const s = parseTime(r.time);
      if (s === null) { setError(t("studio.badTime", { value: r.time })); return; }
      out.push({ title: r.title.trim(), start_seconds: s });
    }
    try {
      const res = await save({ id: lectureId, chapters: out }).unwrap();
      setRows(res.map((c, i) => ({ key: i, title: c.title, time: fmtTime(c.start_seconds) })));
      setSaved(true);
    } catch (e) { setError(studioErrorMessage(e, t("studio.saveFailed"))); }
  }

  return (
    <div>
      <ErrorBox message={error} />
      {rows.length === 0 && <p style={{ fontSize: 12, color: "var(--text-500)", marginBottom: 10 }}>{t("studio.noChapters")}</p>}
      <div style={{ display: "grid", gap: 8 }}>
        {rows.map((r) => (
          <div key={r.key} style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input className="ce-input" dir="ltr" style={{ width: 76, fontVariantNumeric: "tabular-nums" }} value={r.time} disabled={!canEdit}
              aria-label={t("studio.chapterStart")} onChange={(e) => { setSaved(false); setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, time: e.target.value } : x))); }} />
            <input className="ce-input" style={{ flex: 1 }} value={r.title} maxLength={120} disabled={!canEdit} placeholder={t("studio.chapterTitle")}
              aria-label={t("studio.chapterTitle")} onChange={(e) => { setSaved(false); setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, title: e.target.value } : x))); }} />
            {canEdit && (
              <WriteAction><button type="button" className="btn-danger" aria-label={t("studio.removeChapter")} onClick={() => { setSaved(false); setRows((rs) => rs.filter((x) => x.key !== r.key)); }}>
                <Trash2 size={12} />
              </button></WriteAction>
            )}
          </div>
        ))}
      </div>
      {canEdit && (
        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
          <WriteAction><button type="button" className="btn-secondary" onClick={() => add(rows.length ? current : 0)}><Plus size={12} /> {t("studio.addChapterHere", { time: fmtTime(rows.length ? current : 0) })}</button></WriteAction>
          <WriteAction><button type="button" className="btn-primary" disabled={isLoading} onClick={submit}>{isLoading ? t("studio.saving") : t("studio.saveChapters")}</button></WriteAction>
          {saved && <span role="status" style={{ fontSize: 12, color: "var(--green)", alignSelf: "center" }}>{t("studio.saved")}</span>}
        </div>
      )}
    </div>
  );
}
