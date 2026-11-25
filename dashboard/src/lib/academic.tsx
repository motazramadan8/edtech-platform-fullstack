/** Shared display helpers for exam review and the student profile. */
import type { ReviewStatus } from "@/services/academicApi";
import { t, uiLocale } from "@/i18n";

export function formatDate(value: string | null | undefined, withTime = true): string {
  if (!value) return "—";
  return new Date(value).toLocaleString(uiLocale(), withTime
    ? { dateStyle: "medium", timeStyle: "short" }
    : { dateStyle: "medium" });
}

export function pctBadge(pct: number | null | undefined) {
  if (pct === null || pct === undefined) return <span className="badge badge-dim">—</span>;
  const cls = pct >= 80 ? "badge-green" : pct >= 50 ? "badge-amber" : "badge-red";
  return <span className={`badge ${cls}`}>{Math.round(pct)}%</span>;
}

export function reviewStatusBadge(status: ReviewStatus) {
  const map = {
    PENDING: { cls: "badge-amber", label: t("examReview.statusPending") },
    REVIEWED: { cls: "badge-green", label: t("examReview.statusReviewed") },
    AUTO: { cls: "badge-blue", label: t("examReview.statusAuto") },
  } as const;
  const { cls, label } = map[status] ?? map.AUTO;
  return <span className={`badge ${cls}`}>{label}</span>;
}

