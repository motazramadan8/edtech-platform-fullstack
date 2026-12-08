/**
 * The staff orders list: filters, the review-queue default, paging and the two calls (summary, page of orders).
 * Shared by the current and the redesigned orders screens; moved here unchanged from OrdersPage.tsx.
 */
import { useState } from "react";
import { useGetOrdersQuery, useGetOrdersSummaryQuery } from "@/services/ordersApi";
import type { OrderStatus } from "@/types";
import { usePage } from "@/lib/pagination";
import { t } from "@/i18n";

export type Filter = OrderStatus | "ALL" | "PROOF";
export const FILTERS: { value: Filter; label: string }[] = [
  { value: "PROOF", label: t("orders.proofToReview") },
  { value: "ALL", label: t("orders.all") },
  { value: "PENDING", label: t("orders.pending") },
  { value: "PAID", label: t("orders.approved") },
  { value: "CANCELLED", label: t("orders.cancelled") },
];

export function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function useOrdersList() {
  const { data: summary } = useGetOrdersSummaryQuery();
  // Open on the review queue when proofs are waiting (the most common job on this page).
  const [picked, setFilter] = useState<Filter | null>(null);
  const filter: Filter = picked ?? ((summary?.proofs_to_review ?? 0) > 0 ? "PROOF" : "ALL");
  const [page, setPage] = usePage(filter);
  const { data, isLoading } = useGetOrdersQuery(filter === "PROOF"
    ? { status: "PENDING", proof: "SUBMITTED", page }
    : { status: filter === "ALL" ? undefined : filter, page });

  const countOf = (f: Filter) => (f === "ALL" ? (summary?.total ?? 0)
    : f === "PROOF" ? (summary?.proofs_to_review ?? 0) : (summary?.by_status[f] ?? 0));

  return { summary, filter, setFilter, page, setPage, data, isLoading, countOf };
}
