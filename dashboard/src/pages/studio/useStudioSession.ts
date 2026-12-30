/**
 * The studio's working state, shared by both layouts (LectureStudioPage and v2/LectureStudioV2): the lecture and
 * its processing poll, the chapters and questions (each fetched only while its feature is on, so the caller passes
 * its own useFeature results), the recorded duration of an external video, and "preview as student" with its seek
 * guard (no forward seek past an unanswered question). The layouts only draw it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clampSeek, completeGate, driftTarget, dueGate, type Gate } from "@/lib/interactive/machine";
import {
  useDeleteStudioCheckpointMutation, useGetStudioChaptersQuery, useGetStudioCheckpointsQuery, useGetStudioLectureQuery,
  useLazyRenewStudioPreviewQuery, useLazyStudioVStreamTicketQuery, useGetStudioStatusQuery, useRecordDurationMutation, type StudioCheckpoint,
} from "@/services/studioApi";
import type { StudioControl, StudioTime } from "./StudioPlayer";

export function useStudioSession(lectureId: number, chaptersOn: boolean, questionsOn: boolean) {
  const { data: lecture, isLoading, isError, refetch } = useGetStudioLectureQuery(lectureId);
  const processing = !!lecture && lecture.video_source === "UPLOAD" && (lecture.hls_status === "PENDING" || lecture.hls_status === "PROCESSING" || lecture.metadata_status === "PENDING");
  const { data: status } = useGetStudioStatusQuery(lectureId, { pollingInterval: processing ? 3000 : 0, skip: !processing });
  const { data: chapters = [] } = useGetStudioChaptersQuery(lectureId, { skip: !chaptersOn });
  const { data: checkpoints = [], refetch: refetchCheckpoints } = useGetStudioCheckpointsQuery(lectureId, { skip: !questionsOn });
  const [deleteCheckpoint] = useDeleteStudioCheckpointMutation();
  const [recordDuration] = useRecordDurationMutation();

  const [time, setTime] = useState<StudioTime>({ current: 0, duration: 0, playing: false });
  const controlRef = useRef<StudioControl | null>(null);
  const [editing, setEditing] = useState<StudioCheckpoint | "new" | null>(null);
  const [studentView, setStudentView] = useState(false);
  const [previewDone, setPreviewDone] = useState<ReadonlySet<number>>(() => new Set());
  const [asking, setAsking] = useState<number | null>(null);
  const recorded = useRef(false);

  // processing finished while we were polling: reload the lecture (preview URL, duration)
  useEffect(() => {
    if (processing && status && status.hls_status !== lecture?.hls_status && (status.hls_status === "READY" || status.hls_status === "FAILED")) refetch();
  }, [processing, status, lecture?.hls_status, refetch]);

  const duration = lecture?.duration_seconds ?? (time.duration ? Math.floor(time.duration) : 0);
  // External video: the server cannot measure it, so record what the player reports, once (design Q5).
  useEffect(() => {
    if (!lecture || recorded.current || lecture.video_source !== "EXTERNAL" || lecture.duration_seconds || !lecture.can_edit) return;
    if (time.duration > 0) {
      recorded.current = true;
      void recordDuration({ id: lectureId, duration_seconds: Math.round(time.duration) });
    }
  }, [lecture, time.duration, recordDuration, lectureId]);

  const gates = useMemo<Gate[]>(() => {
    // like the student payload (backend services.effective_at): a question past the end is asked just before it
    const end = lecture?.duration_seconds ?? 0;
    const base = checkpoints.map((c) => ({ id: c.id, at: end && c.at_seconds >= end ? Math.max(end - 1, 0) : c.at_seconds, completed: false }));
    return [...previewDone].reduce((g, id) => completeGate(g, id), base);
  }, [checkpoints, previewDone, lecture?.duration_seconds]);

  const onTime = useCallback((next: StudioTime) => {
    setTime(next);
    if (!studentView || asking !== null) return;
    const back = driftTarget(gates, next.current);
    if (back !== null) { controlRef.current?.seek(back); return; }
    const gate = dueGate(gates, next.current);
    if (gate) { controlRef.current?.pause(); setAsking(gate.id); }
  }, [studentView, asking, gates]);
  const onControl = useCallback((c: StudioControl) => { controlRef.current = c; }, []);
  const guard = useCallback((from: number, to: number) => clampSeek(gates, from, to), [gates]);
  // the preview's signed URL lives an hour: the player renews it in place (SEC-7)
  const [fetchPreview] = useLazyRenewStudioPreviewQuery();
  const renewPreview = useCallback(async () => (await fetchPreview(lectureId, false).unwrap()).preview, [fetchPreview, lectureId]);

  const [fetchTicket] = useLazyStudioVStreamTicketQuery();
  const vstreamTicket = useCallback(() => fetchTicket(lectureId, false).unwrap(), [fetchTicket, lectureId]);

  function toggleStudentView() {
    setStudentView((v) => !v);
    setPreviewDone(new Set());
    setAsking(null);
    controlRef.current?.pause();
    controlRef.current?.seek(0);
  }

  /** the question on screen in "preview as student" was answered: mark it done and play on */
  function finishAsked(id: number) {
    setPreviewDone((d) => new Set(d).add(id));
    setAsking(null);
    controlRef.current?.play();
  }

  return {
    lecture, isLoading, isError, refetch, processing, status, chapters, checkpoints, deleteCheckpoint,
    time, controlRef, editing, setEditing, studentView, asking, duration, onTime, onControl, guard, toggleStudentView,
    finishAsked, renewPreview, vstreamTicket, refetchCheckpoints,
  };
}
