/**
 * Every date in the staff dashboard goes through formatDate: the UI language's month names with Latin digits, the
 * staff numbers rule (lib/money.ts `latinLocale`). "15 يناير 2026" in Arabic, "15 Jan 2026" in English; with the
 * time, "15 يناير 2026، 09:05 ص" / "15 Jan 2026, 09:05" (the English matches dateStyle medium + timeStyle short).
 */
import { latinLocale } from "@/lib/money";

export interface DateFormatOptions {
  /** Add the time of day (hours and minutes). Default false. */
  time?: boolean;
  /** Show the year. Default true; false gives "15 Jan" / "15 يناير" (e.g. a chart's day axis). */
  year?: boolean;
  /** Two-digit day ("05 Jan 2026"), the student lists' format. Default false ("5 Jan 2026"). */
  padDay?: boolean;
}

/** A date (ISO string, timestamp or Date) in the UI language with Latin digits; "—" when there is none. */
export function formatDate(
  value: string | number | Date | null | undefined,
  { time = false, year = true, padDay = false }: DateFormatOptions = {},
): string {
  if (value === null || value === undefined || value === "") return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(latinLocale(), {
    day: padDay ? "2-digit" : "numeric",
    month: "short",
    year: year ? "numeric" : undefined,
    hour: time ? "2-digit" : undefined,
    minute: time ? "2-digit" : undefined,
  });
}
