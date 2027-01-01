import { Check } from "lucide-react";
import type { StudioCheckpoint } from "@/services/studioApi";
import { useStaffTheme } from "@/lib/uiVersion";
import { t } from "@/i18n";
import { QuestionPhoto } from "@/components/lib/QuestionPhoto";
import { cn } from "@/lib/utils";
import { fmtTime } from "../time";

/**
 * A look at the selected question where it sits in the video, for the staff member editing it (the correct choice is
 * marked: staff already see it). Drawn over the studio preview only, never in the student player; it takes no
 * clicks and asks nothing ("preview as student" is the place to answer).
 */
export function QuestionCard({ checkpoint: cp, renewPhoto }: {
  checkpoint: StudioCheckpoint;
  renewPhoto?: () => Promise<string | null | undefined>;
}) {
  const { theme } = useStaffTheme();
  const choices = [...cp.question.choices].sort((a, b) => a.order - b.order);
  return (
    <div className="staff-v2 pointer-events-none absolute inset-x-0 bottom-5 flex justify-center px-4" data-staff-theme={theme}>
      <div role="note" aria-label={t("studio.previewQuestion")} data-testid="studio-v2-question-card"
        className="flex w-full max-w-[68%] flex-col gap-2.5 rounded-2xl bg-ui-card px-[18px] py-4 text-ui-ink shadow-ui">
        <span className="text-xs font-semibold text-ui-accent-ink">
          {t("studio.previewQuestion")} · <span dir="ltr" className="tabular-nums">{fmtTime(cp.at_seconds)}</span>
        </span>
        <b dir="auto" className="text-[15px]">{cp.question.text}</b>
        {cp.question.image_url && (
          <QuestionPhoto key={cp.question.id} src={cp.question.image_url} alt={cp.question.image_alt || t("questionImage.altFallback")} className="max-h-28 w-full rounded-lg object-contain" renew={renewPhoto} />
        )}
        {choices.length > 0 && (
          <div dir="auto" className="grid grid-cols-2 gap-2 text-sm">
            {choices.map((c) => (
              <span key={c.id} className={cn("flex items-center gap-2 rounded-lg border px-3 py-2",
                c.is_correct ? "border-[1.5px] border-ui-primary bg-ui-tint-primary font-semibold" : "border-ui-line-strong")}>
                {c.is_correct && <Check size={13} strokeWidth={3} className="shrink-0 text-ui-primary-ink" />}
                <span className="min-w-0 truncate">{c.text}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
