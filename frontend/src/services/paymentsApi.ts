import { baseApi } from "./baseApi";
import type { Cart, Order, Enrollment } from "@/types/api";

export const paymentsApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getCart: builder.query<Cart, void>({
      query: () => "/api/payments/cart/",
      providesTags: ["Cart"],
    }),
    addToCart: builder.mutation<Cart, number>({
      query: (courseId) => ({
        url: "/api/payments/cart/items/",
        method: "POST",
        body: { course_id: courseId },
      }),
      invalidatesTags: ["Cart", "Course"],
    }),
    removeFromCart: builder.mutation<Cart, number>({
      query: (courseId) => ({
        url: `/api/payments/cart/items/${courseId}/`,
        method: "DELETE",
      }),
      invalidatesTags: ["Cart", "Course"],
    }),
    clearCart: builder.mutation<Cart, void>({
      query: () => ({ url: "/api/payments/cart/clear/", method: "POST" }),
      invalidatesTags: ["Cart", "Course"],
    }),
    checkout: builder.mutation<Order, { payment_method: string }>({
      query: (body) => ({
        url: "/api/payments/checkout/",
        method: "POST",
        body,
      }),
      invalidatesTags: ["Cart", "Order", "Course"],
    }),
    getOrders: builder.query<Order[], void>({
      query: () => "/api/payments/orders/",
      providesTags: ["Order"],
    }),
    getOrder: builder.query<Order, number>({
      query: (id) => `/api/payments/orders/${id}/`,
      providesTags: (_r, _e, id) => [{ type: "Order", id }],
    }),
    getEnrollments: builder.query<Enrollment[], void>({
      query: () => "/api/payments/enrollments/",
      providesTags: ["Enrollment"],
    }),
  }),
});

export const {
  useGetCartQuery,
  useAddToCartMutation,
  useRemoveFromCartMutation,
  useClearCartMutation,
  useCheckoutMutation,
  useGetOrdersQuery,
  useGetOrderQuery,
  useGetEnrollmentsQuery,
} = paymentsApi;
