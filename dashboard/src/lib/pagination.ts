import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";

/** Matches the backend `StandardResultsSetPagination.page_size`. */
export const PAGE_SIZE = 20;
/** The page sizes a table may offer; the backend caps `page_size` at 100. */
export const PAGE_SIZES = [20, 50, 100] as const;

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

function positiveInt(raw: string | null): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

/**
 * Current page of a server-paginated list, kept in the URL query (`?page=`, or `param` when one screen shows two
 * paged lists at once) so a reload or the back button lands on the same page. Turning a page adds a history entry;
 * page 1 drops the parameter.
 *
 * Resets to page 1 whenever `resetKey` (a primitive: search text, filter, tab…) changes, so a new filter never
 * opens on a page that no longer exists. Pass the response's `page` (server-clamped) to <TablePager> when
 * available so the UI never points at a page past the end.
 */
export function usePage(resetKey: string | number | null = null, param = "page") {
  const [params, setParams] = useSearchParams();
  const urlPage = positiveInt(params.get(param)) ?? 1;

  const setPage = useCallback((page: number, replace = false) => {
    if (page === urlPage && !replace) return;   // no duplicate history entry
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (page > 1) next.set(param, String(page));
      else next.delete(param);
      return next;
    }, { replace });
  }, [param, setParams, urlPage]);

  // A filter changed: answer page 1 at once (no request for the stale page), then drop ?page= from the URL.
  const [seenKey, setSeenKey] = useState(resetKey);
  const [resetting, setResetting] = useState(false);
  let reset = resetting;
  if (seenKey !== resetKey) {
    setSeenKey(resetKey);
    if (urlPage !== 1) { setResetting(true); reset = true; }
  }
  if (resetting && urlPage === 1) setResetting(false);
  useEffect(() => {
    if (resetting) setPage(1, true);
  }, [resetting, setPage]);

  return [reset ? 1 : urlPage, setPage] as const;
}

/** The `page_size` request argument: left out at the default size, so default requests stay as they were. */
export function pageSizeParam(size: number): number | undefined {
  return size === PAGE_SIZE ? undefined : size;
}

/** Rows per page of a table that offers the choice, in the URL (`?page_size=`); changing it goes back to page 1. */
export function usePageSize(pageParam = "page", param = "page_size") {
  const [params, setParams] = useSearchParams();
  const raw = positiveInt(params.get(param));
  const pageSize = raw && (PAGE_SIZES as readonly number[]).includes(raw) ? raw : PAGE_SIZE;

  const setPageSize = useCallback((size: number) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete(pageParam);
      if (size === PAGE_SIZE) next.delete(param);
      else next.set(param, String(size));
      return next;
    }, { replace: true });
  }, [pageParam, param, setParams]);

  return [pageSize, setPageSize] as const;
}
