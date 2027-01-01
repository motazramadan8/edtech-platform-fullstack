import { baseApi } from "./baseApi";

/** Lecture studio (backend interactive.studio_views). Every endpoint 404s unless its signed feature is on. */
export type ProcessingStatus = "NA" | "NONE" | "PENDING" | "PROCESSING" | "READY" | "FAILED";

export interface StudioStatus {
  metadata_status: ProcessingStatus;
  hls_status: ProcessingStatus;
  duration_seconds: number | null;
  renditions: number[];
  video_source: "NONE" | "UPLOAD" | "EXTERNAL" | "VSTREAM";
}

/** One upload to VStream (backend vstream.views). */
export interface VStreamUpload {
  uuid: string;
  status: "UPLOADING" | "PROCESSING" | "READY" | "FAILED" | "ABANDONED" | "DELETED";
  progress: number;
  failed_reason: string;
}

export type StudioPreview =
  | { kind: "hls" | "file" | "url"; src: string }
  | { kind: "youtube" | "vimeo"; src: string }
  /** `src` names the video only: the player asks for its address (VStreamTicket) */
  | { kind: "vstream"; src: string }
  | null;

export interface VStreamTicket { status: string; embed_url?: string; token_expires_at?: string; expires_in?: number }

export interface StudioLecture extends StudioStatus {
  id: number;
  title: string;
  description: string;
  video_provider: string;
  has_video: boolean;
  preview: StudioPreview;
  can_edit: boolean;
  /** chapters / active questions at or after the end of the current video (it was replaced by a shorter one) */
  out_of_range: { chapters: number; checkpoints: number };
  /** shown to students (the lecture's is_active); optional for payloads from before the field */
  published?: boolean;
  /** the lecture's latest VStream upload, and the uuid it plays now; only while the feature vstream_video is on */
  vstream?: (VStreamUpload & {
    playing: string | null;
    /** a ready video the lecture did not take: tried again by itself, or given up */
    attach?: "retrying" | "failed" | null;
  }) | null;
}

export interface UploadTicket { mode: "proxy"; method: "POST"; url: string; field: string }

export interface StudioChapter { id?: number; title: string; start_seconds: number }

export interface StudioChoice { id: number; text: string; order: number; is_correct: boolean }
export interface StudioCheckpoint {
  id: number;
  at_seconds: number;
  on_wrong: "continue" | "retry";
  is_active: boolean;
  /** placed at or after the end of the current video: students are asked it just before the end; move it */
  past_end: boolean;
  feedback_correct: string;
  feedback_wrong: string;
  attempts: number;
  question: { id: number; question_type: string; text: string; max_selections: number | null; image_url?: string | null; image_alt?: string; choices: StudioChoice[] };
}

export interface CheckpointBody {
  at_seconds?: number;
  question?: number;
  on_wrong?: "continue" | "retry";
  feedback_correct?: string;
  feedback_wrong?: string;
}

export interface InteractiveResultsStaff {
  summary: { checkpoints: number; completed: number; first_try_correct: number; attempts: number; pending_review: number };
  lectures: {
    lecture_id: number; lecture_title: string; course_title: string | null;
    items: {
      checkpoint_id: number; at_seconds: number; question_text: string; question_type: string; on_wrong: string;
      completed: boolean; first_try_correct: boolean; pending_review: boolean;
      attempts: { attempt_number: number; is_correct: boolean | null; created_at: string; selected_choice_ids: number[]; text_answer: string; choices: { id: number; text: string; is_correct: boolean }[] }[];
    }[];
  }[];
}

const L = (id: number) => `dashboard/studio/lectures/${id}/`;

export const studioApi = baseApi
  .enhanceEndpoints({ addTagTypes: ["Studio", "StudioChapters", "StudioCheckpoints"] })
  .injectEndpoints({
    endpoints: (build) => ({
      createStudioLecture: build.mutation<StudioLecture, { title: string; description?: string; is_active?: boolean }>({
        query: (body) => ({ url: "dashboard/studio/lectures/", method: "POST", body }),
        invalidatesTags: ["Library"],
      }),
      getStudioLecture: build.query<StudioLecture, number>({
        query: (id) => L(id),
        providesTags: (_r, _e, id) => [{ type: "Studio", id }],
      }),
      // The same lecture, uncached: the preview player renews its signed URL with it (the page's data stays as is).
      renewStudioPreview: build.query<StudioLecture, number>({
        query: (id) => L(id),
        keepUnusedDataFor: 0,
      }),
      // a fresh player address each time (it expires)
      studioVStreamTicket: build.query<VStreamTicket, number>({
        query: (id) => `vstream/lectures/${id}/playback/`,
        keepUnusedDataFor: 0,
      }),
      updateStudioLecture: build.mutation<StudioLecture, { id: number; title?: string; description?: string }>({
        query: ({ id, ...body }) => ({ url: L(id), method: "PATCH", body }),
        invalidatesTags: (_r, _e, { id }) => [{ type: "Studio", id }, "Library"],
      }),
      getUploadTicket: build.mutation<UploadTicket, { id: number; filename: string; size: number }>({
        query: ({ id, ...body }) => ({ url: `${L(id)}upload/`, method: "POST", body }),
      }),
      openVStreamUpload: build.mutation<{ video_uuid: string; tus_upload_url: string }, { lecture_id: number; filename: string; size_bytes: number }>({
        query: (body) => ({ url: "vstream/upload-session/", method: "POST", body }),
      }),
      getVStreamUpload: build.query<VStreamUpload, string>({
        query: (uuid) => `vstream/upload-status/${uuid}/`,
        keepUnusedDataFor: 0,
      }),
      reprocessVStreamVideo: build.mutation<VStreamUpload, string>({
        query: (uuid) => ({ url: `vstream/videos/${uuid}/reprocess/`, method: "POST", body: {} }),
      }),
      removeVStreamVideo: build.mutation<VStreamUpload, { uuid: string; remote: boolean }>({
        query: ({ uuid, remote }) => ({ url: `vstream/videos/${uuid}/${remote ? "?remote=1" : ""}`, method: "DELETE" }),
        invalidatesTags: ["Library"],
      }),
      getStudioStatus: build.query<StudioStatus, number>({
        query: (id) => `${L(id)}status/`,
      }),
      /** show the lecture to students or hide it (POST <lecture>/publish/ {published}) */
      publishStudioLecture: build.mutation<StudioLecture, { id: number; published: boolean }>({
        query: ({ id, published }) => ({ url: `${L(id)}publish/`, method: "POST", body: { published } }),
        invalidatesTags: (_r, _e, { id }) => [{ type: "Studio", id }, "Library", "Tree"],
      }),
      recordDuration: build.mutation<StudioStatus, { id: number; duration_seconds: number }>({
        query: ({ id, ...body }) => ({ url: `${L(id)}duration/`, method: "POST", body }),
        invalidatesTags: (_r, _e, { id }) => [{ type: "Studio", id }],
      }),
      getStudioChapters: build.query<StudioChapter[], number>({
        query: (id) => `${L(id)}chapters/`,
        providesTags: (_r, _e, id) => [{ type: "StudioChapters", id }],
      }),
      saveStudioChapters: build.mutation<StudioChapter[], { id: number; chapters: StudioChapter[] }>({
        query: ({ id, chapters }) => ({ url: `${L(id)}chapters/`, method: "PUT", body: { chapters } }),
        invalidatesTags: (_r, _e, { id }) => [{ type: "StudioChapters", id }],
      }),
      getStudioCheckpoints: build.query<StudioCheckpoint[], number>({
        query: (id) => `${L(id)}checkpoints/`,
        providesTags: (_r, _e, id) => [{ type: "StudioCheckpoints", id }],
      }),
      createStudioCheckpoint: build.mutation<StudioCheckpoint, { id: number; body: CheckpointBody }>({
        query: ({ id, body }) => ({ url: `${L(id)}checkpoints/`, method: "POST", body }),
        invalidatesTags: (_r, _e, { id }) => [{ type: "StudioCheckpoints", id }],
      }),
      updateStudioCheckpoint: build.mutation<StudioCheckpoint, { id: number; cp: number; body: CheckpointBody }>({
        query: ({ id, cp, body }) => ({ url: `${L(id)}checkpoints/${cp}/`, method: "PATCH", body }),
        invalidatesTags: (_r, _e, { id }) => [{ type: "StudioCheckpoints", id }],
      }),
      deleteStudioCheckpoint: build.mutation<void, { id: number; cp: number }>({
        query: ({ id, cp }) => ({ url: `${L(id)}checkpoints/${cp}/`, method: "DELETE" }),
        invalidatesTags: (_r, _e, { id }) => [{ type: "StudioCheckpoints", id }],
      }),
      getStudentInteractiveResults: build.query<InteractiveResultsStaff, number>({
        query: (userId) => `dashboard/interactive/students/${userId}/results/`,
      }),
    }),
  });

export const {
  useCreateStudioLectureMutation, useGetStudioLectureQuery, useLazyRenewStudioPreviewQuery, useLazyStudioVStreamTicketQuery, useUpdateStudioLectureMutation, useGetUploadTicketMutation,
  useGetStudioStatusQuery, useRecordDurationMutation, useGetStudioChaptersQuery, useSaveStudioChaptersMutation,
  useGetStudioCheckpointsQuery, useCreateStudioCheckpointMutation, useUpdateStudioCheckpointMutation,
  useDeleteStudioCheckpointMutation, useGetStudentInteractiveResultsQuery, usePublishStudioLectureMutation,
  useOpenVStreamUploadMutation, useGetVStreamUploadQuery, useReprocessVStreamVideoMutation, useRemoveVStreamVideoMutation,
} = studioApi;

/** A readable message from a studio error: `detail` first, then nested field errors ({"chapters": {"2": "..."}}). The machine
 *  `code` that may stand next to them is never shown. */
export function studioErrorMessage(err: unknown, fallback: string): string {
  const data = (err as { data?: unknown })?.data;
  const first = (v: unknown): string | null => {
    if (typeof v === "string") return v;
    if (Array.isArray(v)) return v.map(first).filter(Boolean).join(" ") || null;
    if (v && typeof v === "object") {
      const { detail, ...rest } = v as Record<string, unknown>;
      for (const x of [detail, ...Object.entries(rest).filter(([k]) => k !== "code").map(([, x]) => x)]) {
        const s = first(x);
        if (s) return s;
      }
    }
    return null;
  };
  return first(data) ?? fallback;
}
