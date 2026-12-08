import { baseApi } from "./baseApi";
import type { Order, OrderStatus, PaginatedResponse } from "@/types";

/** `by_status.PENDING` = orders awaiting activation, `proofs_to_review` = what staff must act on; each is one backend
 *  definition (backend payments/queries.py), the same as the list's `queue` of that name. */
export interface OrdersSummary { total: number; by_status: Partial<Record<OrderStatus, number>>; revenue: number; proofs_to_review?: number }

/** The list's counted sets (backend payments/queries.py): a tab sends its queue, so it lists exactly what it counts. */
export type OrderQueue = "to_review" | "awaiting_activation";

export const ordersApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getOrders: build.query<PaginatedResponse<Order>, { status?: OrderStatus; proof?: string; queue?: OrderQueue; page: number; page_size?: number }>({
      query: ({ status, proof, queue, page, page_size }) => ({ url: "dashboard/orders/", params: { status, proof, queue, page, page_size } }),
      providesTags: ["Order"],
    }),
    getOrdersSummary: build.query<OrdersSummary, void>({
      query: () => "dashboard/orders/summary/",
      providesTags: ["Order"],
    }),
    approveOrder: build.mutation<Order, number>({
      query: (id) => ({ url: `dashboard/orders/${id}/approve/`, method: "POST" }),
      invalidatesTags: ["Order"],
    }),
    /** The uploaded payment proof isn't valid: the student sees the reason and uploads again. */
    rejectProof: build.mutation<Order, { id: number; reason: string }>({
      query: ({ id, reason }) => ({ url: `dashboard/orders/${id}/reject_proof/`, method: "POST", body: { reason } }),
      invalidatesTags: ["Order", "Report"],
    }),
    cancelOrder: build.mutation<Order, number>({
      query: (id) => ({ url: `dashboard/orders/${id}/cancel/`, method: "POST" }),
      invalidatesTags: ["Order"],
    }),
  }),
});

export const {
  useGetOrdersQuery,
  useGetOrdersSummaryQuery,
  useApproveOrderMutation,
  useCancelOrderMutation,
  useRejectProofMutation,
} = ordersApi;
