import type { ResultsDetail } from "@/types/library";

export interface ResultsDetailValue { mode: ResultsDetail; at: string }

/** ISO time → the value of a datetime-local input, in this computer's time. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
