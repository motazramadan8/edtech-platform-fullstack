import { baseApi } from "./baseApi";
import type { Order, OrderStatus } from "@/types";

export const ordersApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getOrders: build.query<Order[], { status?: OrderStatus } | void>({
      query: (arg) => ({
        url: "dashboard/orders/",
        params: arg && arg.status ? { status: arg.status } : undefined,
      }),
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
  useApproveOrderMutation,
  useCancelOrderMutation,
} = ordersApi;
