/**
 * The staff orders list: filters, the review-queue default, paging and the two calls (summary, page of orders).
 * Shared by the current and the redesigned orders screens; moved here unchanged from OrdersPage.tsx.
 */
import { useState } from "react";
import { useGetOrdersQuery, useGetOrdersSummaryQuery } from "@/services/ordersApi";
import type { Order, OrderStatus } from "@/types";
import { pageSizeParam, usePage, usePageSize } from "@/lib/pagination";
import { t } from "@/i18n";
import { formatDate } from "@/lib/dates";

export type Filter = OrderStatus | "ALL" | "PROOF";
export const FILTERS: { value: Filter; label: string }[] = [
  { value: "PROOF", label: t("orders.proofToReview") },
  { value: "ALL", label: t("orders.all") },
  { value: "PENDING", label: t("orders.pending") },
  { value: "PAID", label: t("orders.approved") },
  { value: "CANCELLED", label: t("orders.cancelled") },
];

/** The buyer's name, or that the account was deleted, in the UI language (the server's label is Arabic only). */
export const buyerName = (order: Order): string => (order.user_erased ? t("ordersV2.deletedAccount") : order.user_name || "—");

/** An order's status in the UI language, from its status code (the server's status_display is one fixed language). */
export function orderStatusLabel(order: { status: string; status_display?: string }): string {
  switch (order.status) {
    case "PENDING": return t("orders.pending");
    case "PAID": return t("orders.approved");
    case "CANCELLED": return t("orders.cancelled");
    default: return order.status_display ?? order.status;
  }
}

/** An order's date in the UI language with Latin digits (the staff numbers rule, lib/money.ts): "15 يناير 2026" in
 *  Arabic instead of the English "Jan 2026 15" that an RTL line reordered; "15 Jan 2026" in English, as before. */
export function fmtDate(iso: string) {
  return formatDate(iso);
}

export function useOrdersList() {
  const { data: summary } = useGetOrdersSummaryQuery();
  // Open on the review queue when proofs are waiting (the most common job on this page).
  const [picked, setFilter] = useState<Filter | null>(null);
  const filter: Filter = picked ?? ((summary?.proofs_to_review ?? 0) > 0 ? "PROOF" : "ALL");
  // Reset on the user's pick only: the review-queue default settling once the summary loads must not throw a
  // reloaded ?page= away.
  const [pageSize, setPageSize] = usePageSize();
  const [page, setPage] = usePage(`${picked ?? ""}|${pageSize}`);
  // A counted tab sends its queue (backend payments/queries.py), so the list is the very set its count counts.
  const page_size = pageSizeParam(pageSize);
  const { data, isLoading, isFetching } = useGetOrdersQuery(filter === "PROOF" ? { queue: "to_review", page, page_size }
    : filter === "PENDING" ? { queue: "awaiting_activation", page, page_size }
    : { status: filter === "ALL" ? undefined : filter, page, page_size });

  // PROOF = proofs to review (what staff must act on, the nav badge); PENDING = awaiting activation (every unpaid order)
  const countOf = (f: Filter) => (f === "ALL" ? (summary?.total ?? 0)
    : f === "PROOF" ? (summary?.proofs_to_review ?? 0) : (summary?.by_status[f] ?? 0));

  return { summary, filter, setFilter, page, setPage, pageSize, setPageSize, data, isLoading, isFetching, countOf };
}
