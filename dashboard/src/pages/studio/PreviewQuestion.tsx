import { useState } from "react";
import { CheckCircle2, RotateCcw, XCircle } from "lucide-react";
import type { StudioCheckpoint } from "@/services/studioApi";
import { t } from "@/i18n";
import { QuestionPhoto } from "@/components/lib/QuestionPhoto";

/**
 * "Preview as student": the question as the student sees it, graded here from the staff data (nothing is sent or
 * stored; the answer endpoint refuses staff). Same flow: no skip, `retry` asks again, `continue` shows the answer.
 */
export function PreviewQuestion({ checkpoint, onDone, renewPhoto }: {
  checkpoint: StudioCheckpoint;
  onDone: () => void;
  renewPhoto?: () => Promise<string | null | undefined>;
}) {
  const q = checkpoint.question;
  const multi = q.question_type === "MULTI_SELECT";
  const short = q.question_type === "SHORT_ANSWER";
  const [selected, setSelected] = useState<number[]>([]);
  const [text, setText] = useState("");
  const [verdict, setVerdict] = useState<null | "correct" | "wrong" | "pending">(null);
  const limit = multi ? q.max_selections ?? q.choices.length : 1;
  const correct = new Set(q.choices.filter((c) => c.is_correct).map((c) => c.id));

  function submit() {
    if (short) { setVerdict("pending"); return; }
    const ok = selected.length === correct.size && selected.every((id) => correct.has(id));
    setVerdict(ok ? "correct" : "wrong");
  }
  const completed = verdict === "correct" || verdict === "pending" || (verdict === "wrong" && checkpoint.on_wrong === "continue");
  const reveal = verdict === "wrong" && checkpoint.on_wrong === "continue";

  return (
    <div role="dialog" aria-modal="true" aria-label={t("studio.previewQuestion")} className="ce-card-raised" style={{ width: "100%", maxWidth: 520, padding: 18 }} dir="auto">
      <p style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.8, textTransform: "uppercase", color: "var(--gold-500)", marginBottom: 4 }}>{t("studio.previewQuestion")}</p>
      <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>{q.text}</h3>
      {q.image_url && <QuestionPhoto src={q.image_url} alt={q.image_alt || t("questionImage.altFallback")} className="mb-3 max-h-40 w-full rounded-xl object-contain" renew={renewPhoto} />}
      {short ? (
        <textarea className="ce-input" rows={3} value={text} disabled={!!verdict} onChange={(e) => setText(e.target.value)} aria-label={t("studio.answer")} />
      ) : (
        <div style={{ display: "grid", gap: 6 }}>
          {q.choices.map((c) => {
            const picked = selected.includes(c.id);
            const show = reveal && c.is_correct;
            return (
              <button key={c.id} type="button" role={multi ? "checkbox" : "radio"} aria-checked={picked} disabled={!!verdict}
                onClick={() => setSelected((s) => (!multi ? [c.id] : s.includes(c.id) ? s.filter((x) => x !== c.id) : s.length >= limit ? s : [...s, c.id]))}
                className="btn-secondary"
                style={{ justifyContent: "space-between", textAlign: "start", borderColor: show ? "var(--green)" : picked ? "var(--gold-500)" : undefined }}>
                <span>{c.text}</span>
                {show && <CheckCircle2 size={14} style={{ color: "var(--green)" }} />}
              </button>
            );
          })}
        </div>
      )}
      {verdict && (
        <div role="status" style={{ marginTop: 12, padding: 10, borderRadius: 10, fontSize: 13, display: "flex", gap: 8,
          background: verdict === "correct" ? "rgba(16,185,129,0.12)" : verdict === "pending" ? "rgba(58,143,224,0.12)" : "rgba(239,68,68,0.12)" }}>
          {verdict === "correct" ? <CheckCircle2 size={16} style={{ color: "var(--green)" }} /> : verdict === "wrong" ? <XCircle size={16} style={{ color: "var(--red)" }} /> : null}
          <div>
            <strong>{verdict === "correct" ? t("studio.verdictCorrect") : verdict === "pending" ? t("studio.verdictPending") : checkpoint.on_wrong === "retry" ? t("studio.verdictWrongRetry") : t("studio.verdictWrong")}</strong>
            {verdict === "correct" && checkpoint.feedback_correct && <p style={{ marginTop: 4 }}>{checkpoint.feedback_correct}</p>}
            {verdict === "wrong" && checkpoint.feedback_wrong && <p style={{ marginTop: 4 }}>{checkpoint.feedback_wrong}</p>}
          </div>
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
        {!verdict && <button type="button" className="btn-primary" disabled={short ? !text.trim() : !selected.length} onClick={submit}>{t("studio.submitAnswer")}</button>}
        {verdict === "wrong" && !completed && <button type="button" className="btn-primary" onClick={() => { setVerdict(null); setSelected([]); }}><RotateCcw size={13} /> {t("studio.tryAgain")}</button>}
        {completed && <button type="button" className="btn-primary" onClick={onDone}>{t("studio.continue")}</button>}
      </div>
    </div>
  );
}
