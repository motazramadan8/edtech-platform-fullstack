/**
 * The redesigned Lecture Studio (docs/design/redesign.md §3.2, "video-editor layout"), shown only under
 * staff_ui_v2 (LectureStudioPage chooses). Presentation only: the working state is useStudioSession (shared with the
 * current studio), and every editor is the studio's own (ChapterEditor, QuestionEditor, UploadPanel,
 * PreviewQuestion, StudioPlayer), so the API calls, save / validation / timing rules and the student-view seek guard
 * are the same. Chapters stay behind lecture_chapters, questions behind interactive_questions, as in the old page.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, Check, EyeOff, Eye, Loader2, Moon, Pause, Play, RotateCcw, RotateCw, Sun } from "lucide-react";
import { OverlayClassProvider } from "@/lib/overlayLayer";
import { StaffSurface } from "@/components/StaffSurface";
import { ErrorBox } from "@/components/lib/ui";
import { useFeature } from "@/lib/features";
import { useStaffTheme } from "@/lib/uiVersion";
import { useGetCourseQuery } from "@/services/coursesApi";
import { cn } from "@/lib/utils";
import {
  useCreateStudioLectureMutation, usePublishStudioLectureMutation, studioErrorMessage, type StudioCheckpoint, type StudioLecture,
} from "@/services/studioApi";
import { t } from "@/i18n";
import { ChapterEditor } from "../ChapterEditor";
import { PreviewQuestion } from "../PreviewQuestion";
import { QuestionEditor } from "../QuestionEditor";
import { StudioPlayer } from "../StudioPlayer";
import { UploadPanel } from "../UploadPanel";
import { VStreamPanel } from "../VStreamPanel";
import { fmtTime } from "../time";
import { useStudioSession } from "../useStudioSession";
import { QuestionCard } from "./QuestionCard";
import { QuestionInspector } from "./QuestionInspector";
import { useSaveState } from "./saveState";
import { useCanEditBankQuestion } from "./staffMe";
import { StudioOutline } from "./StudioOutline";
import { TimelineV2 } from "./TimelineV2";
import "./studio-v2.css";
import { WriteAction } from "@/components/WriteAction";

const SKIP = 5;
/** the selected question's preview card shows over the video while the preview stands this close to its time */
const CARD_WINDOW = 1.5;

/** Saved / saving / not saved, from the studio's own saves (saveState.ts). */
function SaveStatus() {
  const state = useSaveState();
  return (
    <Chip role="status" data-testid="studio-v2-save-state"
      className={state === "saving" ? "bg-ui-sunken text-ui-ink-soft" : state === "failed" ? "bg-ui-bad-bg text-ui-bad" : "bg-ui-good-bg text-ui-good"}>
      {state === "saving" ? <Loader2 size={13} className="spin" /> : state === "failed" ? <AlertCircle size={13} /> : <Check size={13} strokeWidth={3} />}
      {t(`studio.v2.save.${state}`)}
    </Chip>
  );
}

/** Published / hidden, from the lecture payload (its existing is_active). */
function PublishState({ published }: { published: boolean }) {
  return (
    <Chip data-testid="studio-v2-publish-state"
      className={published ? "bg-ui-good-bg text-ui-good" : "bg-ui-warn-bg text-ui-warn"}>
      {published ? <Eye size={13} /> : <EyeOff size={13} />}
      {published ? t("studio.v2.published") : t("studio.v2.hidden")}
    </Chip>
  );
}

/** "نشر" / hide, for whoever may edit the lecture (the server checks the same rule as every studio write). */
function PublishButton({ lecture }: { lecture: StudioLecture }) {
  const [publish, { isLoading }] = usePublishStudioLectureMutation();
  const [error, setError] = useState(false);
  const published = !!lecture.published;
  async function toggle() {
    setError(false);
    try { await publish({ id: lecture.id, published: !published }).unwrap(); } catch { setError(true); }
  }
  return (
    <>
      {error && <span role="alert" className="text-xs text-ui-bad">{t("studio.v2.publishFailed")}</span>}
      <WriteAction><button type="button" onClick={toggle} disabled={isLoading}
        className={cn("inline-flex h-10 items-center gap-2 rounded-xl px-[18px] text-sm font-semibold disabled:opacity-60",
          published ? "border border-ui-line-strong text-ui-ink-soft hover:bg-ui-sunken" : "bg-ui-primary text-ui-on-primary")}>
        {isLoading && <Loader2 size={15} className="spin" />}
        {published ? t("studio.v2.unpublish") : t("studio.v2.publish")}
      </button></WriteAction>
    </>
  );
}

function Surface({ children }: { children: ReactNode }) {
  // the editors' dialogs (QuestionEditor's Modal) are drawn in the shell's overlay layer: the studio's re-skin
  // (studio-v2.css, `.studio-v2-legacy`) goes with them
  return (
    <StaffSurface className="studio-v2 studio-v2-legacy flex flex-1 flex-col">
      <OverlayClassProvider value="studio-v2-legacy">{children}</OverlayClassProvider>
    </StaffSurface>
  );
}

function Chip({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLSpanElement>) {
  return <span {...rest} className={cn("inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12.5px] font-medium", className)}>{children}</span>;
}

function ThemeToggle() {
  const { theme, toggleTheme } = useStaffTheme();
  const dark = theme === "dark";
  return (
    <button type="button" onClick={toggleTheme} aria-pressed={dark} aria-label={t("studio.v2.darkMode")}
      className="grid size-10 place-items-center rounded-xl border border-ui-line-strong text-ui-ink-soft hover:bg-ui-sunken">
      {dark ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}

/** The course the studio was opened from (`?course=<id>`, set by the course builder), else none (design fix plan PR 15). */
function useFromCourse(): number | null {
  const [params] = useSearchParams();
  const id = Number(params.get("course"));
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** "استوديو المحاضرات · <course>": mounted only when the studio was opened from a course. */
function CourseCrumb({ courseId }: { courseId: number }) {
  const { data } = useGetCourseQuery(courseId);
  return data?.title ? <> · <bdi data-studio-course>{data.title}</bdi></> : null;
}

function Header({ title, eyebrow, children }: { title: string; eyebrow: string; children?: ReactNode }) {
  const courseId = useFromCourse();
  const back = courseId ? { to: `/courses/${courseId}`, label: t("studio.v2.backToCourse") } : { to: "/library", label: t("studio.backToLibrary") };
  return (
    <header className="flex flex-wrap items-center gap-3.5 border-b border-ui-line bg-ui-card px-[18px] py-2.5">
      <Link to={back.to} aria-label={back.label} title={back.label} data-studio-back
        className="grid size-[38px] shrink-0 place-items-center rounded-xl border border-ui-line-strong text-ui-ink-soft hover:bg-ui-sunken">
        <ArrowLeft size={18} className="flip-rtl" />
      </Link>
      <div className="flex min-w-0 flex-col">
        <span className="text-xs text-ui-ink-muted">{eyebrow}{courseId && <CourseCrumb courseId={courseId} />}</span>
        <h1 dir="auto" className="truncate font-ui-display text-[17px] font-bold">{title}</h1>
      </div>
      {children}
    </header>
  );
}

function NewLectureV2() {
  const [title, setTitle] = useState("");
  const [create, { isLoading }] = useCreateStudioLectureMutation();
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  async function submit() {
    setError(null);
    try {
      // a lecture made here starts hidden from students until published (owner decision, redesign §6.2)
      const l = await create({ title: title.trim(), is_active: false }).unwrap();
      navigate(`/studio/lectures/${l.id}`, { replace: true });
    } catch (e) { setError(studioErrorMessage(e, t("studio.saveFailed"))); }
  }
  return (
    <Surface>
      <Header title={t("studio.newLecture")} eyebrow={t("studio.title")}><div className="ms-auto"><ThemeToggle /></div></Header>
      <div className="p-6">
        <section className="flex max-w-[560px] flex-col gap-4 rounded-2xl border border-ui-line bg-ui-card p-6">
          <p className="text-sm text-ui-ink-soft">{t("studio.newSubtitle")}</p>
          <ErrorBox message={error} />
          <label className="flex flex-col gap-1.5 text-[12.5px] font-semibold text-ui-ink-soft">
            {t("studio.lectureTitle")}
            <input className="ce-input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <WriteAction><button type="button" className="btn-primary self-start" disabled={!title.trim() || isLoading} onClick={submit}>
            {t("studio.createAndUpload")}
          </button></WriteAction>
        </section>
      </div>
    </Surface>
  );
}

type Selection = { kind: "chapters" } | { kind: "question"; id: number } | null;

function StudioV2({ lectureId }: { lectureId: number }) {
  const chaptersOn = useFeature("lecture_chapters");
  const vstreamOn = useFeature("vstream_video");
  const questionsOn = useFeature("interactive_questions");
  const {
    lecture, isLoading, isError, refetch, processing, status, chapters, checkpoints, deleteCheckpoint,
    time, controlRef, editing, setEditing, studentView, asking, duration, onTime, onControl, guard, toggleStudentView, finishAsked, renewPreview, vstreamTicket,
    refetchCheckpoints,
  } = useStudioSession(lectureId, chaptersOn, questionsOn);
  const [selection, setSelection] = useState<Selection>(chaptersOn ? { kind: "chapters" } : null);
  const [tab, setTab] = useState<"content" | "video" | null>(null);
  const canChangeQuestions = useCanEditBankQuestion();
  // "Edit chapters" (outline): the chapter editor is often already the open panel (it is the default selection), so
  // the button also brings the editor to the staff member: scrolled into view (below the outline under xl), focus on
  // its first chapter title (or its add button / heading), and a highlight that stays until focus leaves the
  // editor. A count, so every press acts.
  const [chaptersCall, setChaptersCall] = useState(0);
  const [chaptersFlash, setChaptersFlash] = useState(false);
  const chaptersRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = chaptersRef.current;
    if (!chaptersCall || !box) return;
    box.scrollIntoView?.({ block: "nearest" });
    const target = box.querySelector<HTMLElement>(`input[aria-label="${t("studio.chapterTitle")}"]:not(:disabled)`)
      ?? box.querySelector<HTMLElement>("button:not(:disabled)") ?? box.querySelector<HTMLElement>("h2");
    target?.focus({ preventScroll: true });
    setChaptersFlash(true);
  }, [chaptersCall]);

  if (isLoading) {
    return (
      <Surface>
        <Header title={t("studio.title")} eyebrow={t("studio.subtitle")} />
        <p className="p-6 text-sm text-ui-ink-muted">{t("studio.loading")}</p>
      </Surface>
    );
  }
  if (isError || !lecture) {
    return (
      <Surface>
        <Header title={t("studio.title")} eyebrow={t("studio.subtitle")} />
        <div className="p-6"><ErrorBox message={t("studio.loadFailed")} /></div>
      </Surface>
    );
  }

  const st = processing && status ? status : lecture;
  const asked = asking !== null ? checkpoints.find((c) => c.id === asking) : undefined;
  const canEdit = lecture.can_edit;
  // the same conditions as the old page's panels
  const contentOn = (chaptersOn || questionsOn) && !!lecture.preview;
  const canAddQuestion = canEdit && questionsOn && !studentView && duration > 0;
  const activeTab = tab ?? (contentOn ? "content" : canEdit ? "video" : null);
  const selected = selection?.kind === "question" && questionsOn ? checkpoints.find((c) => c.id === selection.id) : undefined;
  const transport = !!lecture.preview && lecture.preview.kind !== "vimeo";   // the preview reports its time
  const ownBar = transport && lecture.preview?.kind !== "vstream";   // VStream shows its own controls, and only those
  // the selected question's card stands over the video at its time (selecting one pauses there); a Vimeo embed
  // reports no time, so there it shows while the question is selected
  const atQuestion = (cp: StudioCheckpoint) => !transport || Math.abs(time.current - cp.at_seconds) <= CARD_WINDOW;
  const card = selected && !studentView && atQuestion(selected) ? selected : undefined;
  const length = duration || time.duration;
  // the question's text and choices: the question bank's own change permission (the server applies the bank's rules)
  const canEditQuestion = !studentView && canChangeQuestions;

  /** every seek from this layout: in "preview as student" never past an unanswered question */
  const seek = (to: number) => controlRef.current?.seek(studentView ? guard(time.current, to) : to);
  const addQuestion = () => { controlRef.current?.pause(); setEditing("new"); };
  const removeQuestion = (cp: StudioCheckpoint) => {
    if (window.confirm(cp.attempts ? t("studio.confirmDeactivate") : t("studio.confirmRemove"))) void deleteCheckpoint({ id: lectureId, cp: cp.id });
  };
  /** select a question (outline or timeline) and stand the preview on it, so its card shows over the video */
  const selectQuestion = (cp: StudioCheckpoint) => {
    if (!studentView) controlRef.current?.pause();
    seek(cp.at_seconds);
    setSelection({ kind: "question", id: cp.id });
    setTab("content");
  };
  /** the bank saved the question: reload the lecture's questions (the marker, the card and the panel follow) */
  const questionSaved = () => { void refetchCheckpoints(); };
  /** a fresh link for a question's photo: the one read with the lecture may have ended */
  const renewPhoto = (id: number) => async () => (await refetchCheckpoints().unwrap()).find((c) => c.id === id)?.question.image_url;

  const tabs = [
    contentOn && { id: "content" as const, label: t("studio.v2.tabContent") },
    canEdit && { id: "video" as const, label: t("studio.v2.tabVideo") },
  ].filter(Boolean) as { id: "content" | "video"; label: string }[];

  const inspector = activeTab === "video" && canEdit ? (
    <div className="flex flex-col gap-3">
      <h2 className="font-ui-display text-[15px] font-semibold">{lecture.has_video ? t("studio.replaceVideoTitle") : t("studio.uploadTitle")}</h2>
      {lecture.video_source === "EXTERNAL" && <p className="text-xs text-ui-ink-muted">{t("studio.externalNote")}</p>}
      {lecture.preview?.kind === "vimeo" && <p role="note" data-testid="studio-vimeo-retired" className="text-xs text-ui-warn">{t("studio.vimeoRetiredNote")}</p>}
      {vstreamOn ? <VStreamPanel key={lectureId} lecture={lecture} onChanged={() => refetch()} /> : <UploadPanel lectureId={lectureId} replacing={lecture.has_video} onUploaded={() => refetch()} />}
    </div>
  ) : activeTab === "content" && selected ? (
    <QuestionInspector checkpoint={selected} canEdit={canEdit} onEdit={() => setEditing(selected)} onRemove={() => removeQuestion(selected)}
      onJump={() => seek(selected.at_seconds)} canEditQuestion={canEditQuestion} renewPhoto={renewPhoto(selected.id)} onQuestionSaved={questionSaved} />
  ) : activeTab === "content" && chaptersOn && selection?.kind === "chapters" ? (
    <div ref={chaptersRef} data-testid="studio-v2-chapters" data-flash={chaptersFlash || undefined}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setChaptersFlash(false); }}
      className={cn("-m-2 flex flex-col gap-3 rounded-xl p-2 transition-shadow", chaptersFlash && "ring-2 ring-ui-primary-ink")}>
      <h2 tabIndex={-1} className="font-ui-display text-[15px] font-semibold outline-none">{t("studio.chapters")}</h2>
      {duration > 0
        ? <ChapterEditor key={chapters.map((c) => `${c.start_seconds}:${c.title}`).join("|")} lectureId={lectureId} chapters={chapters} current={time.current} canEdit={canEdit} />
        : <p className="text-xs text-ui-ink-muted">{t("studio.timelineNeedsDuration")}</p>}
    </div>
  ) : activeTab === "content" ? (
    <p className="text-sm text-ui-ink-muted">{t("studio.v2.inspectorEmpty")}</p>
  ) : null;

  return (
    <Surface>
      <Header title={lecture.title} eyebrow={t("studio.subtitle")}>
        <SaveStatus />
        {/* publishing: only when the server reports it (a payload without `published` has no publish action) */}
        {lecture.published !== undefined && <PublishState published={lecture.published} />}
        {processing && <Chip role="status" className="bg-ui-tint-primary text-ui-primary-ink"><Loader2 size={13} className="spin" /> {t("studio.processing")}</Chip>}
        {st.hls_status === "FAILED" && <Chip className="bg-ui-bad-bg text-ui-bad">{t("studio.stream")}: {t("studio.status.FAILED")}</Chip>}
        {duration > 0 && <Chip className="bg-ui-sunken text-ui-ink-soft">{t("studio.duration")}: <span dir="ltr" className="tabular-nums">{fmtTime(duration)}</span></Chip>}
        <div className="ms-auto flex flex-wrap items-center gap-2.5">
          {tabs.length > 1 && (
            <div role="tablist" aria-label={t("studio.v2.modes")} className="flex rounded-xl bg-ui-sunken p-1 text-[13.5px]">
              {tabs.map((x) => (
                <button key={x.id} type="button" role="tab" aria-selected={activeTab === x.id} onClick={() => setTab(x.id)}
                  className={cn("rounded-[9px] px-3.5 py-2", activeTab === x.id ? "bg-ui-card font-semibold text-ui-ink shadow-sm" : "text-ui-ink-muted")}>
                  {x.label}
                </button>
              ))}
            </div>
          )}
          <ThemeToggle />
          {lecture.preview && questionsOn && (
            <button type="button" onClick={toggleStudentView} aria-pressed={studentView}
              className={cn("inline-flex h-10 items-center gap-2 rounded-xl px-3.5 text-sm font-semibold",
                studentView ? "bg-ui-primary text-ui-on-primary" : "border border-ui-line-strong text-ui-ink-soft hover:bg-ui-sunken")}>
              <Eye size={17} /> {studentView ? t("studio.exitStudentView") : t("studio.previewAsStudent")}
            </button>
          )}
          {canEdit && lecture.published !== undefined && <PublishButton lecture={lecture} />}
        </div>
      </Header>

      {(lecture.out_of_range.checkpoints > 0 || lecture.out_of_range.chapters > 0) && (
        <p role="status" className="mx-3.5 mt-3.5 rounded-xl bg-ui-warn-bg px-4 py-2.5 text-[13px] text-ui-warn">
          {t("studio.pastEndWarning", { checkpoints: lecture.out_of_range.checkpoints, chapters: lecture.out_of_range.chapters })}
        </p>
      )}

      <div className={cn("grid flex-1 content-start gap-3.5 p-3.5",
        contentOn ? "grid-cols-2 xl:grid-cols-[250px_minmax(0,1fr)_330px]" : inspector ? "grid-cols-1 xl:grid-cols-[minmax(0,1fr)_330px]" : "grid-cols-1")}>
        {/* the video */}
        <section aria-label={studentView ? t("studio.studentViewTitle") : t("studio.preview")}
          className={cn("flex min-w-0 flex-col gap-2.5 order-1 xl:order-2", contentOn && "col-span-2 xl:col-span-1")}>
          {studentView && <p role="note" className="rounded-xl bg-ui-tint-accent px-3 py-2 text-xs text-ui-ink">{t("studio.studentViewNote")}</p>}
          {/* a dark stage in both themes: the preview question of "preview as student" is drawn on it */}
          <div className="staff-v2 studio-v2-legacy relative text-ui-ink" data-staff-theme="dark" data-testid="studio-v2-stage">
            {lecture.preview ? (
              <>
                {/* one set of controls: the bar under the video (same play / pause / seek, same guard) */}
                <StudioPlayer preview={lecture.preview} onTime={onTime} onControl={onControl} guard={studentView ? guard : undefined} renew={renewPreview} vstreamTicket={vstreamTicket} controls={false}
                  overlay={studentView && asked ? <PreviewQuestion key={asked.id} checkpoint={asked} onDone={() => finishAsked(asked.id)} renewPhoto={renewPhoto(asked.id)} /> : null} />
                {/* the selected question, previewed over the video at its time (editing only; nothing is asked or stored) */}
                {card && <QuestionCard checkpoint={card} renewPhoto={renewPhoto(card.id)} />}
              </>
            ) : (
              <div className="flex aspect-video items-center justify-center gap-2 rounded-2xl border border-dashed border-ui-line-strong bg-ui-card px-4 text-center text-[13px] text-ui-ink-muted">
                {processing ? <><Loader2 size={16} className="spin" /> {t("studio.processing")}</> : t(lecture.video_source === "VSTREAM" ? "studio.vstream.noPreview" : vstreamOn ? "studio.vstream.noVideo" : "studio.noVideoYet")}
              </div>
            )}
          </div>
          {ownBar && (
            <div dir="ltr" className="flex items-center gap-3 rounded-2xl border border-ui-line bg-ui-card px-3 py-2 text-[13.5px] text-ui-ink-soft">
              <button type="button" aria-label={t("studio.v2.back5")} disabled={!!asked} onClick={() => seek(Math.max(0, time.current - SKIP))}
                className="grid size-9 place-items-center rounded-full hover:bg-ui-sunken disabled:opacity-40"><RotateCcw size={19} /></button>
              <button type="button" aria-label={time.playing ? t("studio.pause") : t("studio.play")} disabled={!!asked}
                onClick={() => (time.playing ? controlRef.current?.pause() : controlRef.current?.play())}
                className="grid size-[42px] place-items-center rounded-full bg-ui-primary text-ui-on-primary disabled:opacity-40">
                {time.playing ? <Pause size={18} /> : <Play size={18} />}
              </button>
              <button type="button" aria-label={t("studio.v2.forward5")} disabled={!!asked} onClick={() => seek(time.current + SKIP)}
                className="grid size-9 place-items-center rounded-full hover:bg-ui-sunken disabled:opacity-40"><RotateCw size={19} /></button>
              <span className="shrink-0 tabular-nums"><b className="text-ui-ink">{fmtTime(time.current)}</b> / {fmtTime(length)}</span>
              <input type="range" min={0} max={length || 0} step={0.1} value={Math.min(time.current, length || 0)} disabled={!!asked}
                aria-label={t("studio.seek")} aria-valuetext={t("studio.v2.seekValue", { current: fmtTime(time.current), total: fmtTime(length) })}
                onChange={(e) => seek(Number(e.target.value))}
                className="h-1.5 min-w-0 flex-1 cursor-pointer accent-ui-primary disabled:opacity-40" />
            </div>
          )}
          {processing && lecture.preview?.kind === "file" && (
            <p className="text-xs text-ui-ink-muted"><Loader2 size={12} className="spin inline" /> {t("studio.streamPreparing")}</p>
          )}
          {st.hls_status === "FAILED" && <ErrorBox message={t("studio.processingFailed")} />}
        </section>

        {contentOn && (
          <div className="min-w-0 order-3 xl:order-1">
            <StudioOutline chapters={chaptersOn ? chapters : []} checkpoints={questionsOn ? checkpoints : []} current={time.current}
              selectedId={selected?.id ?? null}
              onChapter={(c) => { seek(c.start_seconds); setSelection({ kind: "chapters" }); setTab("content"); }}
              onQuestion={selectQuestion}
              onEditChapters={chaptersOn && canEdit ? () => { setSelection({ kind: "chapters" }); setTab("content"); setChaptersCall((n) => n + 1); } : undefined}
              onAddQuestion={canAddQuestion ? addQuestion : undefined} />
          </div>
        )}

        {inspector && (
          <aside aria-label={t("studio.v2.inspector")} className="min-w-0 rounded-2xl border border-ui-line bg-ui-card p-[18px] order-4 xl:order-3">
            {inspector}
          </aside>
        )}

        {contentOn && (
          <section className="order-2 col-span-2 rounded-2xl border border-ui-line bg-ui-card px-4 pt-3 pb-4 xl:order-4 xl:col-span-3"
            aria-label={t("studio.timeline")}>
            <TimelineV2 duration={duration} current={time.current} chapters={chaptersOn ? chapters : []} checkpoints={questionsOn ? checkpoints : []}
              showChapters={chaptersOn} showQuestions={questionsOn} selectedId={selected?.id ?? null}
              onSeek={lecture.preview?.kind === "vstream" ? undefined : seek} onSelectCheckpoint={studentView ? undefined : selectQuestion} />
          </section>
        )}
      </div>

      {editing && (
        <div className="studio-v2-legacy">
          <QuestionEditor lectureId={lectureId} duration={duration} at={Math.floor(time.current)}
            checkpoint={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
        </div>
      )}
    </Surface>
  );
}

/** The v2 studio for a route param: "new", a lecture id, or an invalid id (as LectureStudioPage handles them). */
export default function LectureStudioV2({ lectureId }: { lectureId: string | undefined }) {
  if (lectureId === "new") return <NewLectureV2 />;
  const id = Number(lectureId);
  if (!Number.isInteger(id) || id <= 0) return <Surface><div className="p-6"><ErrorBox message={t("studio.loadFailed")} /></div></Surface>;
  return <StudioV2 key={id} lectureId={id} />;
}
