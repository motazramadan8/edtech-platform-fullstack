/** Kit versions of the exam screens' badges (lib/academic.tsx pctBadge and reviewStatusBadge): same thresholds,
 *  same labels, token colours. */
import { t } from "@/i18n";
import { Chip, type ChipTone } from "@/components/kit/ui";
import type { ReviewStatus } from "@/services/academicApi";

export function PctChip({ pct }: { pct: number | null | undefined }) {
  if (pct === null || pct === undefined) return <Chip>—</Chip>;
  const tone: ChipTone = pct >= 80 ? "good" : pct >= 50 ? "warn" : "bad";
  return <Chip tone={tone}>{Math.round(pct)}%</Chip>;
}

const STATUS: Record<ReviewStatus, { tone: ChipTone; label: () => string }> = {
  PENDING: { tone: "warn", label: () => t("examReview.statusPending") },
  REVIEWED: { tone: "good", label: () => t("examReview.statusReviewed") },
  AUTO: { tone: "primary", label: () => t("examReview.statusAuto") },
};

/** §12: the server marked the submission late (SEC-3: after the time limit + grace). */
export function LateChip({ late, reason }: { late?: boolean; reason?: "time" | "no_start" | null }) {
  if (!late) return null;
  return <span data-late title={t(reason === "no_start" ? "examReview.lateNoStart" : "examReview.lateHint")}><Chip tone="bad">{t("examReview.late")}</Chip></span>;
}

export function ReviewStatusChip({ status }: { status: ReviewStatus }) {
  const s = STATUS[status] ?? STATUS.AUTO;
  return <Chip tone={s.tone} dot>{s.label()}</Chip>;
}
