import { baseApi } from "./baseApi";
import type { Order, OrderStatus, PaginatedResponse } from "@/types";

export interface OrdersSummary { total: number; by_status: Partial<Record<OrderStatus, number>>; revenue: number; proofs_to_review?: number }

export const ordersApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getOrders: build.query<PaginatedResponse<Order>, { status?: OrderStatus; proof?: string; page: number; page_size?: number }>({
      query: ({ status, proof, page, page_size }) => ({ url: "dashboard/orders/", params: { status, proof, page, page_size } }),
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
