/**
 * Lecture studio (feature `lecture_studio`; chapters and questions behind `lecture_chapters` /
 * `interactive_questions`). Loaded lazily, so hls.js and this page never reach the dashboard's main bundle.
 * The Library's existing lecture form is unchanged; this is a separate route.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Eye, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { ErrorBox, Field, Panel } from "@/components/lib/ui";
import { useFeature } from "@/lib/features";
import { clampSeek, completeGate, driftTarget, dueGate, type Gate } from "@/lib/interactive/machine";
import {
  useCreateStudioLectureMutation, useDeleteStudioCheckpointMutation, useGetStudioChaptersQuery, useGetStudioCheckpointsQuery,
  useGetStudioLectureQuery, useLazyRenewStudioPreviewQuery, useGetStudioStatusQuery, useRecordDurationMutation, studioErrorMessage,
  type ProcessingStatus, type StudioCheckpoint,
} from "@/services/studioApi";
import { t } from "@/i18n";
import { ChapterEditor } from "./ChapterEditor";
import { PreviewQuestion } from "./PreviewQuestion";
import { QuestionEditor } from "./QuestionEditor";
import { StudioPlayer, type StudioControl, type StudioTime } from "./StudioPlayer";
import { Timeline } from "./Timeline";
import { UploadPanel } from "./UploadPanel";
import { fmtTime } from "./time";

const STATUS_BADGE: Record<ProcessingStatus, string> = {
  NA: "badge-dim", NONE: "badge-dim", PENDING: "badge-amber", PROCESSING: "badge-blue", READY: "badge-green", FAILED: "badge-red",
};

function NewLecture() {
  const [title, setTitle] = useState("");
  const [create, { isLoading }] = useCreateStudioLectureMutation();
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  async function submit() {
    setError(null);
    try {
      const l = await create({ title: title.trim() }).unwrap();
      navigate(`/studio/lectures/${l.id}`, { replace: true });
    } catch (e) { setError(studioErrorMessage(e, t("studio.saveFailed"))); }
  }
  return (
    <div>
      <TopBar title={t("studio.title")} subtitle={t("studio.newSubtitle")} />
      <div style={{ padding: 28, maxWidth: 560 }}>
        <Panel title={t("studio.newLecture")}>
          <ErrorBox message={error} />
          <Field label={t("studio.lectureTitle")}>
            <input className="ce-input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <button type="button" className="btn-primary" style={{ marginTop: 14 }} disabled={!title.trim() || isLoading} onClick={submit}>
            {t("studio.createAndUpload")}
          </button>
        </Panel>
      </div>
    </div>
  );
}

function Studio({ lectureId }: { lectureId: number }) {
  const chaptersOn = useFeature("lecture_chapters");
  const questionsOn = useFeature("interactive_questions");
  const { data: lecture, isLoading, isError, refetch } = useGetStudioLectureQuery(lectureId);
  const processing = !!lecture && lecture.video_source === "UPLOAD" && (lecture.hls_status === "PENDING" || lecture.hls_status === "PROCESSING" || lecture.metadata_status === "PENDING");
  const { data: status } = useGetStudioStatusQuery(lectureId, { pollingInterval: processing ? 3000 : 0, skip: !processing });
  const { data: chapters = [] } = useGetStudioChaptersQuery(lectureId, { skip: !chaptersOn });
  const { data: checkpoints = [] } = useGetStudioCheckpointsQuery(lectureId, { skip: !questionsOn });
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

  function toggleStudentView() {
    setStudentView((v) => !v);
    setPreviewDone(new Set());
    setAsking(null);
    controlRef.current?.pause();
    controlRef.current?.seek(0);
  }

  if (isLoading) return <div><TopBar title={t("studio.title")} /><div style={{ padding: 28, color: "var(--text-500)" }}>{t("studio.loading")}</div></div>;
  if (isError || !lecture) return <div><TopBar title={t("studio.title")} /><div style={{ padding: 28 }}><ErrorBox message={t("studio.loadFailed")} /></div></div>;

  const st = processing && status ? status : lecture;
  const asked = asking !== null ? checkpoints.find((c) => c.id === asking) : undefined;
  const canEdit = lecture.can_edit;

  return (
    <div>
      <TopBar title={lecture.title} subtitle={t("studio.subtitle")} />
      <div style={{ padding: 28 }}>
        <div style={{ display: "flex", gap: 10, marginBottom: 18, flexWrap: "wrap", alignItems: "center" }}>
          <Link to="/library" className="btn-secondary" style={{ display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none" }}>
            <ArrowLeft size={13} className="flip-rtl" /> {t("studio.backToLibrary")}
          </Link>
          <span className={`badge ${STATUS_BADGE[st.metadata_status] ?? "badge-dim"}`}>{t("studio.metadata")}: {t(`studio.status.${st.metadata_status}`)}</span>
          <span className={`badge ${STATUS_BADGE[st.hls_status] ?? "badge-dim"}`}>{t("studio.stream")}: {t(`studio.status.${st.hls_status}`)}</span>
          {duration > 0 && <span className="badge badge-dim">{t("studio.duration")}: {fmtTime(duration)}</span>}
          {(lecture.out_of_range.checkpoints > 0 || lecture.out_of_range.chapters > 0) && (
            <span role="status" className="badge badge-amber">
              {t("studio.pastEndWarning", { checkpoints: lecture.out_of_range.checkpoints, chapters: lecture.out_of_range.chapters })}
            </span>
          )}
          {lecture.preview && questionsOn && (
            <button type="button" className={studentView ? "btn-gold" : "btn-secondary"} style={{ marginInlineStart: "auto" }} onClick={toggleStudentView} aria-pressed={studentView}>
              <Eye size={13} /> {studentView ? t("studio.exitStudentView") : t("studio.previewAsStudent")}
            </button>
          )}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.6fr) minmax(320px, 1fr)", gap: 16, alignItems: "start" }} className="studio-grid">
          <div style={{ minWidth: 0 }}>
            <Panel title={studentView ? t("studio.studentViewTitle") : t("studio.preview")}>
              {studentView && <p role="note" style={{ fontSize: 12, color: "var(--gold-500)", marginBottom: 10 }}>{t("studio.studentViewNote")}</p>}
              {lecture.preview ? (
                <StudioPlayer preview={lecture.preview} onTime={onTime} onControl={onControl} guard={studentView ? guard : undefined} renew={renewPreview}
                  overlay={studentView && asked ? <PreviewQuestion key={asked.id} checkpoint={asked} onDone={() => {
                    setPreviewDone((d) => new Set(d).add(asked.id)); setAsking(null); controlRef.current?.play();
                  }} /> : null} />
              ) : (
                <div style={{ aspectRatio: "16 / 9", borderRadius: 12, border: "1px dashed var(--border-dim)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-500)", fontSize: 13, gap: 8 }}>
                  {processing ? <><Loader2 size={16} className="spin" /> {t("studio.processing")}</> : t("studio.noVideoYet")}
                </div>
              )}
              {processing && lecture.preview?.kind === "file" && (
                <p style={{ fontSize: 12, color: "var(--text-500)", marginTop: 8 }}><Loader2 size={12} className="spin" /> {t("studio.streamPreparing")}</p>
              )}
              {st.hls_status === "FAILED" && <ErrorBox message={t("studio.processingFailed")} />}
            </Panel>

            {(chaptersOn || questionsOn) && lecture.preview && (
              <Panel title={t("studio.timeline")} actions={canEdit && questionsOn && !studentView && duration > 0 ? (
                <button type="button" className="btn-gold" onClick={() => { controlRef.current?.pause(); setEditing("new"); }}>
                  <Plus size={13} /> {t("studio.addQuestionAt", { time: fmtTime(time.current) })}
                </button>
              ) : undefined}>
                <Timeline duration={duration} current={time.current} chapters={chaptersOn ? chapters : []} checkpoints={questionsOn ? checkpoints : []}
                  onSeek={(s) => controlRef.current?.seek(studentView ? guard(time.current, s) : s)}
                  onEditCheckpoint={canEdit && !studentView ? (cp) => setEditing(cp) : undefined} />
              </Panel>
            )}
          </div>

          <div style={{ minWidth: 0 }}>
            {canEdit && (
              <Panel title={lecture.has_video ? t("studio.replaceVideoTitle") : t("studio.uploadTitle")}>
                {lecture.video_source === "EXTERNAL" && <p style={{ fontSize: 12, color: "var(--text-500)", marginBottom: 10 }}>{t("studio.externalNote")}</p>}
                <UploadPanel lectureId={lectureId} replacing={lecture.has_video} onUploaded={() => refetch()} />
              </Panel>
            )}

            {chaptersOn && lecture.preview && (
              <Panel title={t("studio.chapters")}>
                {duration > 0
                  ? <ChapterEditor key={chapters.map((c) => `${c.start_seconds}:${c.title}`).join("|")} lectureId={lectureId} chapters={chapters} current={time.current} canEdit={canEdit} />
                  : <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("studio.timelineNeedsDuration")}</p>}
              </Panel>
            )}

            {questionsOn && lecture.preview && (
              <Panel title={t("studio.questions")}>
                {!checkpoints.length && <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("studio.noCheckpoints")}</p>}
                <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 8 }}>
                  {checkpoints.map((cp) => (
                    <div key={cp.id} className="ce-card" style={{ padding: 10, display: "flex", gap: 10, alignItems: "center" }}>
                      <button type="button" className="badge badge-gold" style={{ border: 0, cursor: "pointer", fontVariantNumeric: "tabular-nums" }} dir="ltr"
                        onClick={() => controlRef.current?.seek(cp.at_seconds)}>{fmtTime(cp.at_seconds)}</button>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <p style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cp.question.text}</p>
                        <p style={{ fontSize: 11, color: "var(--text-500)" }}>
                          {cp.on_wrong === "retry" ? t("studio.policyRetry") : t("studio.policyContinue")} · {t("studio.attemptCount", { count: cp.attempts })}
                          {cp.past_end && <> · <span className="badge badge-amber" title={t("studio.pastEndHint")}>{t("studio.pastEnd")}</span></>}
                        </p>
                      </div>
                      {canEdit && <button type="button" className="btn-secondary" aria-label={t("studio.editQuestion")} onClick={() => setEditing(cp)}><Pencil size={12} /></button>}
                      {canEdit && (
                        <button type="button" className="btn-danger" aria-label={t("studio.removeQuestion")} onClick={() => {
                          if (window.confirm(cp.attempts ? t("studio.confirmDeactivate") : t("studio.confirmRemove"))) void deleteCheckpoint({ id: lectureId, cp: cp.id });
                        }}><Trash2 size={12} /></button>
                      )}
                    </div>
                  ))}
                </div>
              </Panel>
            )}
          </div>
        </div>
      </div>

      {editing && (
        <QuestionEditor lectureId={lectureId} duration={duration} at={Math.floor(time.current)}
          checkpoint={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

export default function LectureStudioPage() {
  const { lectureId } = useParams();
  if (lectureId === "new") return <NewLecture />;
  const id = Number(lectureId);
  if (!Number.isInteger(id) || id <= 0) return <div style={{ padding: 28 }}><ErrorBox message={t("studio.loadFailed")} /></div>;
  return <Studio key={id} lectureId={id} />;
}
