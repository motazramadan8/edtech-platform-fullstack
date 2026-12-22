import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { formatDate as formatDateIn } from "@/lib/dates";
import { t } from "@/i18n";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** A list date with a two-digit day in the UI language, Latin digits: "05 Jan 2026" / "05 يناير 2026" (lib/dates). */
export function formatDate(dateStr: string | null | undefined) {
  return formatDateIn(dateStr, { padDay: true });
}

export function formatDuration(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

/** formatDuration for the redesigned staff screens: the same Latin digits, the unit in the dashboard language ("4m 5s" / "4د 5ث"). */
export function formatDurationV2(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const hu = t("common.unitHour"), mu = t("common.unitMinute"), su = t("common.unitSecond");
  if (h > 0) return `${h}${hu} ${m}${mu}`;
  if (m > 0) return `${m}${mu} ${s}${su}`;
  return `${s}${su}`;
}
