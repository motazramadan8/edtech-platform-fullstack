import { CheckCircle2, Clock3, XCircle } from "lucide-react";
import { Empty, ErrorBox, Panel } from "@/components/lib/ui";
import { useGetStudentInteractiveResultsQuery } from "@/services/studioApi";
import { fmtTime } from "@/pages/studio/time";
import { t } from "@/i18n";
import { formatDate } from "@/lib/dates";

/** "Interactive questions": every in-video answer this student gave. Separate from exams; no exam total changes. */
export function InteractiveResultsTab({ userId }: { userId: number }) {
  const { data, isLoading, isError } = useGetStudentInteractiveResultsQuery(userId);
  if (isLoading) return <Empty>{t("studio.loading")}</Empty>;
  if (isError || !data) return <ErrorBox message={t("studio.loadFailed")} />;
  const s = data.summary;
  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, marginBottom: 16 }}>
        {[
          [t("studio.statQuestions"), s.checkpoints], [t("studio.statCompleted"), s.completed],
          [t("studio.statFirstTry"), s.first_try_correct], [t("studio.statAttempts"), s.attempts], [t("studio.statPending"), s.pending_review],
        ].map(([label, value]) => (
          <div key={String(label)} className="ce-card" style={{ padding: 14 }}>
            <p style={{ fontSize: 11, color: "var(--text-500)", textTransform: "uppercase", letterSpacing: 0.8 }}>{label}</p>
            <p style={{ fontSize: 20, fontWeight: 700 }}>{value}</p>
          </div>
        ))}
      </div>
      {!data.lectures.length && <Empty>{t("studio.noStudentAnswers")}</Empty>}
      {data.lectures.map((l) => (
        <Panel key={l.lecture_id} title={l.course_title ? `${l.lecture_title} · ${l.course_title}` : l.lecture_title}>
          {l.items.map((it) => (
            <div key={it.checkpoint_id} className="ce-row" style={{ padding: "10px 4px" }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <span className="badge badge-gold" dir="ltr" style={{ fontVariantNumeric: "tabular-nums" }}>{fmtTime(it.at_seconds)}</span>
                <span style={{ flex: 1, fontSize: 13 }}>{it.question_text}</span>
                <span className="badge badge-dim">{it.on_wrong === "retry" ? t("studio.policyRetry") : t("studio.policyContinue")}</span>
                {it.first_try_correct && <span className="badge badge-green">{t("studio.firstTry")}</span>}
              </div>
              <ol style={{ margin: "8px 0 0", paddingInlineStart: 18, display: "grid", gap: 4 }}>
                {it.attempts.map((a) => {
                  const picked = a.choices.filter((c) => a.selected_choice_ids.includes(c.id)).map((c) => c.text).join(", ");
                  return (
                    <li key={a.attempt_number} style={{ fontSize: 12, color: "var(--text-300)", display: "flex", gap: 6, alignItems: "center" }}>
                      {a.is_correct === null ? <Clock3 size={13} style={{ color: "var(--blue-400)" }} /> : a.is_correct ? <CheckCircle2 size={13} style={{ color: "var(--green)" }} /> : <XCircle size={13} style={{ color: "var(--red)" }} />}
                      <span>{t("studio.attemptN", { n: a.attempt_number })}: {a.text_answer || picked || "—"}</span>
                      <span style={{ color: "var(--text-500)" }}>· {formatDate(a.created_at, { time: true })}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </Panel>
      ))}
    </div>
  );
}
