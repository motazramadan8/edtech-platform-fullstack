/** Shared display helpers for exam review and the student profile. */
import type { ReviewStatus } from "@/services/academicApi";
import { t } from "@/i18n";
import { formatDate as formatDateIn } from "@/lib/dates";

/** A date in the UI language with Latin digits (lib/dates): "5 Jan 2026, 09:05" / "5 يناير 2026، 09:05 ص" by
 *  default; withTime false drops the time, withYear false the year ("5 Jan" / "5 يناير"). */
export function formatDate(value: string | null | undefined, withTime = true, withYear = true): string {
  return formatDateIn(value, { time: withTime, year: withYear });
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

