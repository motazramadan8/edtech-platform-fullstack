import { useState } from "react";

/** Matches the backend `StandardResultsSetPagination.page_size`. */
export const PAGE_SIZE = 20;

/** Page numbers to show around the current page, with `null` marking a gap ("…"). */
export function pageWindow(page: number, totalPages: number, radius = 1): (number | null)[] {
  const keep = new Set([1, totalPages]);
  for (let p = page - radius; p <= page + radius; p++) if (p >= 1 && p <= totalPages) keep.add(p);
  const sorted = [...keep].sort((a, b) => a - b);
  const out: (number | null)[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) out.push(null);
    out.push(p);
  });
  return out;
}

/**
 * Current page for a server-paginated list. Resets to 1 whenever `resetKey` (a primitive:
 * search text, filter, tab…) changes. Pass the response's `page` (server-clamped) to <Pager>
 * when available so the UI never points at a page that no longer exists.
 */
export function usePage(resetKey: string | number | null = null) {
  const [page, setPage] = useState(1);
  const [prevKey, setPrevKey] = useState(resetKey);
  if (prevKey !== resetKey) {
    setPrevKey(resetKey);
    setPage(1);
  }
  return [page, setPage] as const;
}
