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
    /** Upload a proof of payment (screenshot / PDF receipt) for an unpaid order. */
    uploadOrderProof: builder.mutation<Order, { id: number; proof: File; payment_reference?: string; note?: string }>({
      query: ({ id, proof, payment_reference, note }) => {
        const body = new FormData()
        body.append("proof", proof)
        if (payment_reference) body.append("payment_reference", payment_reference)
        if (note) body.append("note", note)
        return { url: `/api/payments/orders/${id}/proof/`, method: "POST", body }
      },
      invalidatesTags: ["Order"],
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
  useUploadOrderProofMutation,
  useGetEnrollmentsQuery,
} = paymentsApi;
