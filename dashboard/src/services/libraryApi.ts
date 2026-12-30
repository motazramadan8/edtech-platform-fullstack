import { baseApi } from "./baseApi";
import type {
  AssessmentQuestionLink, BankQuestion, ItemUsages, Kind, LibraryAssessment, LibraryItem, Paginated, StaffTreeNode, Topic,
} from "@/types/library";
import { KIND_PATH } from "@/types/library";

type Container = { course?: number; parent_module?: number };

export const libraryApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    // ── Library entities ─────────────────────────────────────────────
    listLibrary: build.query<Paginated<LibraryItem>, { kind: Kind; search?: string; page?: number; page_size?: number }>({
      query: ({ kind, ...params }) => ({ url: `dashboard/library/${KIND_PATH[kind]}/`, params }),
      providesTags: ["Library"],
    }),
    getLibraryItem: build.query<LibraryItem, { kind: Kind; id: number }>({
      query: ({ kind, id }) => `dashboard/library/${KIND_PATH[kind]}/${id}/`,
      providesTags: ["Library"],
    }),
    createLibraryItem: build.mutation<LibraryItem, { kind: Kind; body: FormData | Record<string, unknown> }>({
      query: ({ kind, body }) => ({ url: `dashboard/library/${KIND_PATH[kind]}/`, method: "POST", body }),
      invalidatesTags: ["Library", "Tree", "Assessment"],
    }),
    updateLibraryItem: build.mutation<LibraryItem, { kind: Kind; id: number; body: FormData | Record<string, unknown> }>({
      query: ({ kind, id, body }) => ({ url: `dashboard/library/${KIND_PATH[kind]}/${id}/`, method: "PATCH", body }),
      invalidatesTags: ["Library", "Tree", "Assessment"],
    }),
    deleteLibraryItem: build.mutation<void, { kind: Kind; id: number }>({
      query: ({ kind, id }) => ({ url: `dashboard/library/${KIND_PATH[kind]}/${id}/`, method: "DELETE" }),
      invalidatesTags: ["Library", "Tree"],
    }),
    duplicateLibraryItem: build.mutation<LibraryItem, { kind: Kind; id: number; place_in_course?: number; place_in_module?: number }>({
      query: ({ kind, id, ...body }) => ({ url: `dashboard/library/${KIND_PATH[kind]}/${id}/duplicate/`, method: "POST", body }),
      invalidatesTags: ["Library", "Tree"],
    }),
    getReferences: build.query<{ courses: { id: number; title: string }[]; modules?: string[]; placements?: unknown[] }, { kind: Kind; id: number }>({
      query: ({ kind, id }) => `dashboard/library/${KIND_PATH[kind]}/${id}/references/`,
      providesTags: ["Tree"],
    }),
    /** Where an item is used, one row per placement ("used in N"); refreshed by any structure change (Tree). */
    getUsages: build.query<ItemUsages, { kind: Kind; id: number }>({
      query: ({ kind, id }) => `dashboard/library/${KIND_PATH[kind]}/${id}/usages/`,
      providesTags: ["Tree"],
    }),

    // ── Structure ────────────────────────────────────────────────────
    getCourseTree: build.query<{ course_id: number; items: StaffTreeNode[] }, number>({
      query: (id) => `dashboard/courses/${id}/tree/`,
      providesTags: ["Tree"],
    }),
    addPlacement: build.mutation<unknown, Container & { kind: Kind; target_id: number }>({
      query: (body) => ({ url: "dashboard/placements/", method: "POST", body }),
      invalidatesTags: ["Tree", "Library"],
    }),
    movePlacement: build.mutation<unknown, Container & { id: number; order?: number }>({
      query: ({ id, ...body }) => ({ url: `dashboard/placements/${id}/`, method: "PATCH", body }),
      invalidatesTags: ["Tree"],
    }),
    removePlacement: build.mutation<void, number>({
      query: (id) => ({ url: `dashboard/placements/${id}/`, method: "DELETE" }),
      invalidatesTags: ["Tree", "Library"],
    }),
    reorderPlacements: build.mutation<unknown, Container & { ordered_ids: number[] }>({
      query: (body) => ({ url: "dashboard/placements/reorder/", method: "POST", body }),
      invalidatesTags: ["Tree"],
    }),

    // ── Question bank / assessments ──────────────────────────────────
    listQuestions: build.query<Paginated<BankQuestion>, Record<string, string | number | undefined>>({
      query: (params) => ({ url: "dashboard/library/questions/", params }),
      providesTags: ["Question"],
    }),
    getQuestion: build.query<BankQuestion, number>({
      query: (id) => `dashboard/library/questions/${id}/`,
      providesTags: ["Question"],
    }),
    saveQuestion: build.mutation<BankQuestion, { id?: number; body: Record<string, unknown> | FormData }>({
      query: ({ id, body }) => ({
        url: id ? `dashboard/library/questions/${id}/` : "dashboard/library/questions/",
        method: id ? "PATCH" : "POST",
        body,
      }),
      invalidatesTags: ["Question", "Assessment"],
    }),
    deleteQuestion: build.mutation<void, number>({
      query: (id) => ({ url: `dashboard/library/questions/${id}/`, method: "DELETE" }),
      invalidatesTags: ["Question"],
    }),
    listTopics: build.query<Topic[], void>({ query: () => "dashboard/library/topics/", providesTags: ["Question"] }),
    createTopic: build.mutation<Topic, string>({
      query: (name) => ({ url: "dashboard/library/topics/", method: "POST", body: { name } }),
      invalidatesTags: ["Question"],
    }),
    getAssessment: build.query<LibraryAssessment & { questions: AssessmentQuestionLink[] }, number>({
      query: (id) => `dashboard/library/assessments/${id}/`,
      providesTags: ["Assessment"],
    }),
    releaseAssessmentDetails: build.mutation<LibraryAssessment, number>({
      query: (id) => ({ url: `dashboard/library/assessments/${id}/release-details/`, method: "POST" }),
      invalidatesTags: ["Library", "Assessment"],
    }),
    addAssessmentQuestion: build.mutation<AssessmentQuestionLink, { assessment: number; question: number; marks?: string }>({
      query: ({ assessment, ...body }) => ({ url: `dashboard/library/assessments/${assessment}/questions/`, method: "POST", body }),
      invalidatesTags: ["Assessment", "Question"],
    }),
    updateAssessmentQuestion: build.mutation<AssessmentQuestionLink, { id: number; marks?: string; order?: number }>({
      query: ({ id, ...body }) => ({ url: `dashboard/library/assessment-questions/${id}/`, method: "PATCH", body }),
      invalidatesTags: ["Assessment"],
    }),
    removeAssessmentQuestion: build.mutation<void, number>({
      query: (id) => ({ url: `dashboard/library/assessment-questions/${id}/`, method: "DELETE" }),
      invalidatesTags: ["Assessment", "Question"],
    }),
    reorderAssessmentQuestions: build.mutation<unknown, { assessment: number; ordered_ids: number[] }>({
      query: ({ assessment, ordered_ids }) => ({
        url: `dashboard/library/assessments/${assessment}/reorder-questions/`, method: "POST", body: { ordered_ids },
      }),
      invalidatesTags: ["Assessment"],
    }),
  }),
});

export const {
  useListLibraryQuery, useGetLibraryItemQuery, useCreateLibraryItemMutation, useUpdateLibraryItemMutation,
  useDeleteLibraryItemMutation, useDuplicateLibraryItemMutation, useGetReferencesQuery, useLazyGetReferencesQuery,
  useGetUsagesQuery,
  useGetCourseTreeQuery, useAddPlacementMutation, useMovePlacementMutation, useRemovePlacementMutation,
  useReorderPlacementsMutation, useListQuestionsQuery, useSaveQuestionMutation, useDeleteQuestionMutation,
  useListTopicsQuery, useCreateTopicMutation, useGetQuestionQuery, useLazyGetQuestionQuery, useGetAssessmentQuery, useAddAssessmentQuestionMutation, useReleaseAssessmentDetailsMutation,
  useUpdateAssessmentQuestionMutation, useRemoveAssessmentQuestionMutation, useReorderAssessmentQuestionsMutation,
} = libraryApi;

/** Extract a readable message from an RTK Query error (DRF detail / field errors). */
export function apiErrorMessage(err: unknown): string {
  const data = (err as { data?: unknown })?.data;
  if (!data) return "Request failed. Check your connection.";
  if (typeof data === "string") return data;
  if (typeof data === "object") {
    const obj = data as Record<string, unknown>;
    if (typeof obj.detail === "string") return obj.detail;
    const first = Object.entries(obj)[0];
    if (first) return `${first[0]}: ${Array.isArray(first[1]) ? first[1].join(" ") : String(first[1])}`;
  }
  return "Request failed.";
}

/** The API's own message for the `image` field of a failed save (type, size, not a picture), else the general one. */
export function imageErrorMessage(err: unknown): string {
  const image = (err as { data?: { image?: unknown } })?.data?.image;
  if (Array.isArray(image) && image.length) return image.join(" ");
  if (typeof image === "string" && image) return image;
  return apiErrorMessage(err);
}
