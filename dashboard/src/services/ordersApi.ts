import { baseApi } from "./baseApi";
import type { Order, OrderStatus, PaginatedResponse } from "@/types";

export interface OrdersSummary { total: number; by_status: Partial<Record<OrderStatus, number>>; revenue: number }

export const ordersApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getOrders: build.query<PaginatedResponse<Order>, { status?: OrderStatus; page: number }>({
      query: ({ status, page }) => ({ url: "dashboard/orders/", params: { status, page } }),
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
} = ordersApi;
