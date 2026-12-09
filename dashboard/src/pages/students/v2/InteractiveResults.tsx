/** The profile's "Interactive questions" tab on the kit: the same request and content as InteractiveResultsTab.tsx. */
import { CheckCircle2, Clock3, XCircle } from "lucide-react";
import { Alert, Card, CardTitle, Chip, Muted } from "@/components/kit/ui";
import { EmptyState, StatTile } from "@/components/kit/list";
import { t } from "@/i18n";
import { formatDate } from "@/lib/dates";
import { fmtTime } from "@/pages/studio/time";
import { useGetStudentInteractiveResultsQuery } from "@/services/studioApi";

export function InteractiveResults({ userId }: { userId: number }) {
  const { data, isLoading, isError } = useGetStudentInteractiveResultsQuery(userId);
  if (isLoading) return <Muted>{t("studio.loading")}</Muted>;
  if (isError || !data) return <Alert message={t("studio.loadFailed")} />;
  const s = data.summary;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
        {[
          [t("studio.statQuestions"), s.checkpoints], [t("studio.statCompleted"), s.completed],
          [t("studio.statFirstTry"), s.first_try_correct], [t("studio.statAttempts"), s.attempts], [t("studio.statPending"), s.pending_review],
        ].map(([label, value]) => <StatTile key={String(label)} label={label} value={value} />)}
      </div>
      {!data.lectures.length && <Card><EmptyState title={t("studio.noStudentAnswers")} /></Card>}
      {data.lectures.map((l) => (
        <Card key={l.lecture_id}>
          <CardTitle>{l.course_title ? `${l.lecture_title} · ${l.course_title}` : l.lecture_title}</CardTitle>
          <ul className="m-0 flex list-none flex-col divide-y divide-ui-line p-0">
            {l.items.map((it) => (
              <li key={it.checkpoint_id} className="px-5 py-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <Chip tone="accent"><span dir="ltr" className="tabular-nums">{fmtTime(it.at_seconds)}</span></Chip>
                  <span className="min-w-0 flex-1 text-sm text-ui-ink" dir="auto">{it.question_text}</span>
                  <Chip>{it.on_wrong === "retry" ? t("studio.policyRetry") : t("studio.policyContinue")}</Chip>
                  {it.first_try_correct && <Chip tone="good">{t("studio.firstTry")}</Chip>}
                </div>
                <ol className="m-0 mt-2 flex flex-col gap-1 ps-5">
                  {it.attempts.map((a) => {
                    const picked = a.choices.filter((c) => a.selected_choice_ids.includes(c.id)).map((c) => c.text).join(", ");
                    return (
                      <li key={a.attempt_number} className="flex items-center gap-1.5 text-[13px] text-ui-ink-soft">
                        {a.is_correct === null ? <Clock3 size={14} className="text-ui-primary-ink" aria-hidden="true" />
                          : a.is_correct ? <CheckCircle2 size={14} className="text-ui-good" aria-hidden="true" />
                            : <XCircle size={14} className="text-ui-bad" aria-hidden="true" />}
                        <span>{t("studio.attemptN", { n: a.attempt_number })}: {a.text_answer || picked || "—"}</span>
                        <span className="text-ui-ink-muted">· {formatDate(a.created_at, { time: true })}</span>
                      </li>
                    );
                  })}
                </ol>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
