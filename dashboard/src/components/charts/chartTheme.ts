/** Colours, tooltip style and number/date formatting shared by the Reports charts.
 *  Categorical dark steps validated on the dashboard surface #0F1E34 (dataviz validator: all checks pass). */
import { uiLocale } from "@/i18n";
import { formatDate } from "@/lib/dates";
import { latinLocale } from "@/lib/money";

export const SERIES = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#9085e9"] as const;
export const SEQ = ["#152640", "#104281", "#184f95", "#256abf", "#3987e5", "#6da7ec", "#9ec5f4"] as const; // low → high
export const GRID = "#1A2E48";
export const AXIS = "#4A6480";

export const tooltipProps = {
  contentStyle: { background: "#0B1524", border: "1px solid #243D5E", borderRadius: 10, fontSize: 12, color: "#EDF2FA" },
  labelStyle: { color: "#8FA8CC", marginBottom: 4 },
  itemStyle: { color: "#EDF2FA" },
  cursor: { fill: "rgba(58,143,224,0.08)", stroke: "#2E5080" },
};

export function shortDate(iso: string): string {
  return formatDate(`${iso}T00:00:00`, { year: false });
}

export function fmt(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined) return "—";
  return n.toLocaleString(uiLocale(), { maximumFractionDigits: digits });
}


/** fmt for the redesigned Reports: Latin digits in both languages, as every other number in the staff UI (lib/money.ts).
 *  The current (v1) reports keep `fmt`. */
export function fmtV2(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined) return "—";
  return n.toLocaleString(latinLocale(), { maximumFractionDigits: digits });
}

/** A number range such as "10–19" keeps its order inside right-to-left text (Unicode left-to-right isolate). */
export const ltrRange = (v: string) => `\u2066${v}\u2069`;
