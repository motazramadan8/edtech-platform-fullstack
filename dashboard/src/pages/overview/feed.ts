/**
 * Helpers shared by the staff home's two versions (OverviewPage and v2/StaffHomeV2): relative time and the
 * activity feed's grouping. Moved here unchanged from OverviewPage.tsx.
 */
import { latinLocale } from "@/lib/money";
import type { OverviewData } from "@/services/reportsApi";

export function relTime(iso: string, locale: string = latinLocale()): string {
  const diff = (new Date(iso).getTime() - Date.now()) / 1000; // negative = past
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), "second");
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), "day");
  return new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short" });
}

export type FeedItem = OverviewData["feed"][number] & { repeat: number };

export function groupFeed(items: OverviewData["feed"]): FeedItem[] {
  const out: FeedItem[] = [];
  for (const it of items) {
    const prev = out[out.length - 1];
    // consecutive identical events (same student, same kind, not an exam) collapse into "×N"
    if (prev && prev.type === it.type && prev.user_id === it.user_id && it.type !== "exam_submitted") prev.repeat += 1;
    else out.push({ ...it, repeat: 1 });
  }
  return out;
}
