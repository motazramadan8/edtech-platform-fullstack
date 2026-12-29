/** Content library: reusable modules, lectures, documents and assessments (always-latest, shared). */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Clapperboard, Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { FeatureGate } from "@/components/FeatureGate";
import { TopBar } from "@/components/layout/TopBar";
import { Empty, ErrorBox, Field, Modal, Panel } from "@/components/lib/ui";
import {
  apiErrorMessage, useCreateLibraryItemMutation, useListLibraryQuery, useUpdateLibraryItemMutation,
} from "@/services/libraryApi";
import type { Kind, LibraryAssessment, LibraryItem, LibraryLecture } from "@/types/library";
import { KIND_PATH } from "@/types/library";
import { Dropzone } from "@/components/lib/Dropzone";
import { uploadWithProgress } from "@/lib/upload";
import { baseApi } from "@/services/baseApi";
import { useDispatch } from "react-redux";
import { Pager } from "@/components/lib/Pagination";
import { usePermissions } from "@/lib/permissions";
import { useCanOpenStudio } from "@/pages/studio/access";
import { isRetiredVideoLink } from "@/lib/videoLink";
import { t } from "@/i18n";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { useLibraryActions } from "./useLibraryActions";
import { LibraryV2 } from "./v2/LibraryV2";
import { ResultsDetailField } from "./ResultsDetailField";
import { toLocalInput, type ResultsDetailValue } from "./resultsDetail";
import { WriteAction } from "@/components/WriteAction";

const VIDEO_ACCEPT = ".mp4,.m4v,.mov,.webm,video/mp4,video/quicktime,video/webm";
const DOC_ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.webp,.mp3,.m4a";
const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/gif";

const TABS: { kind: Kind; label: string }[] = [
  { kind: "module", label: t("library.modules") }, { kind: "lecture", label: t("library.lectures") },
  { kind: "document", label: t("library.documents") }, { kind: "assessment", label: t("library.assessments") },
];

/** Django model behind each library kind (for permission codenames). */
const KIND_MODEL: Record<Kind, string> = { module: "coursemodule", lecture: "lecture", document: "document", assessment: "assessment" };

/**
 * The staff_ui_v2 switch (docs/design/redesign.md §3.2, §6.2): the redesigned library for 'v2', the current one
 * otherwise. Until the server config answers, a loading line (AppLayout already waits for it, so this is a guard).
 */
export function LibraryPage() {
  const version = useStaffUiVersion();
  if (version === "loading") return <div aria-busy="true"><Empty>{t("library.loading")}</Empty></div>;
  if (version === "v2") return <LibraryV2 />;
  return <LibraryV1 />;
}

function LibraryV1() {
  const { can } = usePermissions();
  const tabs = TABS.filter((tab) => can(`courses.view_${KIND_MODEL[tab.kind]}`));
  const [kind, setKind] = useState<Kind>(() => (tabs.find((tab) => tab.kind === "lecture") ?? tabs[0])?.kind ?? "lecture");
  const perm = (action: "add" | "change" | "delete") => can(`courses.${action}_${KIND_MODEL[kind]}`);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<LibraryItem | "new" | null>(null);
  const { data, isLoading, isError } = useListLibraryQuery({ kind, search, page });
  const { error, onDelete, onDuplicate } = useLibraryActions(kind);

  return (
    <div>
      <TopBar title={t("library.contentLibrary")} subtitle={t("library.createOnceReuseInMany")} />
      <div style={{ padding: 28 }}>
        <div style={{ display: "flex", gap: 6, marginBottom: 16, flexWrap: "wrap" }}>
          {tabs.map((tab) => (
            <button key={tab.kind} className={tab.kind === kind ? "btn-primary" : "btn-secondary"} onClick={() => { setKind(tab.kind); setPage(1); }}>{tab.label}</button>
          ))}
          <Link to="/question-bank" className="btn-secondary">{t("library.questionBank")}</Link>
        </div>
        <ErrorBox message={error} />
        <Panel
          actions={<>
            <input className="ce-input" style={{ width: 240 }} placeholder={t("library.search")} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
            {perm("add") && <WriteAction><button className="btn-primary" onClick={() => setEditing("new")}><Plus size={13} /> {t("library.new")}</button></WriteAction>}
            {kind === "lecture" && perm("add") && <FeatureGate feature="lecture_studio"><WriteAction><Link to="/studio/lectures/new" className="btn-gold" style={{ textDecoration: "none" }}><Clapperboard size={13} /> {t("studio.newInStudio")}</Link></WriteAction></FeatureGate>}
          </>}
        >
          {isLoading && <Empty>{t("library.loading")}</Empty>}
          {isError && <ErrorBox message={t("library.couldNotLoadTheLibrary")} />}
          {data?.results.length === 0 && <Empty>{t("library.nothingHereYet")}</Empty>}
          {data?.results.map((item) => (
            <div key={item.id} className="ce-row" style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 6px" }}>
              <span style={{ flex: 1, fontSize: 13, color: item.is_active ? "var(--text-100)" : "var(--text-500)" }}>
                {kind === "assessment" ? <Link to={`/assessments/${item.id}`} style={{ color: "inherit" }}>{item.title}</Link> : item.title}
                {!item.is_active && <span className="badge badge-dim" style={{ marginInlineStart: 8 }}>{t("library.inactive")}</span>}
              </span>
              {kind === "lecture" && <span className="badge badge-blue">{t(`courseBuilderV2.videoSource.${(item as LibraryLecture).video_source}`, { defaultValue: (item as LibraryLecture).video_source })}{(item as LibraryLecture).video_provider ? ` · ${(item as LibraryLecture).video_provider}` : ""}</span>}
              {kind === "assessment" && <span className="badge badge-gold">{(item as { total_marks: string }).total_marks} {t("library.marks")}</span>}
              <span className="badge badge-dim">{t("library.usedIn")}{" "}{item.usage_count}</span>
              {kind === "lecture" && <FeatureGate feature="lecture_studio"><Link to={`/studio/lectures/${item.id}`} className="btn-secondary" title={t("studio.openInStudio")} aria-label={t("studio.openInStudio")} style={{ textDecoration: "none" }}><Clapperboard size={12} /></Link></FeatureGate>}
              {perm("change") && <WriteAction><button className="btn-secondary" disabled={!item.can_edit} title={item.can_edit ? t("library.edit") : t("library.onlyAuthorCanEdit")} onClick={() => setEditing(item)}><Pencil size={12} /></button></WriteAction>}
              {perm("add") && <WriteAction><button className="btn-secondary" title={t("library.duplicateIndependentCopy")} aria-label={t("library.duplicate")} onClick={() => onDuplicate(item)}><Copy size={12} /></button></WriteAction>}
              {perm("delete") && <WriteAction><button className="btn-danger" disabled={!item.can_edit} onClick={() => onDelete(item)} aria-label={t("library.delete")}><Trash2 size={12} /></button></WriteAction>}
            </div>
          ))}
          {data && <Pager page={page} total={data.count} onChange={setPage} label={t("library.items")} />}
        </Panel>
      </div>
      {editing && <EditDialog kind={kind} item={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function EditDialog({ kind, item, onClose }: { kind: Kind; item: LibraryItem | null; onClose: () => void }) {
  const lecture = item as LibraryLecture | null;
  const canOpenStudio = useCanOpenStudio();
  const [title, setTitle] = useState(item?.title ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [active, setActive] = useState(item?.is_active ?? true);
  const [source, setSource] = useState(lecture?.video_source ?? "NONE");
  const [videoUrl, setVideoUrl] = useState(lecture?.video_url ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [thumb, setThumb] = useState<File | null>(null);
  const [assessmentType, setAssessmentType] = useState((item as { assessment_type?: string })?.assessment_type ?? "QUIZ");
  const [timeLimit, setTimeLimit] = useState(String((item as { time_limit?: number | null })?.time_limit ?? ""));
  const exam = kind === "assessment" ? item as LibraryAssessment | null : null;
  const [detail, setDetail] = useState<ResultsDetailValue>({ mode: exam?.results_detail ?? "IMMEDIATE", at: toLocalInput(exam?.results_detail_at) });
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const dispatch = useDispatch();
  const [create, c] = useCreateLibraryItemMutation();
  const [update, u] = useUpdateLibraryItemMutation();
  const busy = c.isLoading || u.isLoading || progress !== null;

  async function save() {
    setError(null);
    // a cleared date would leave the old one in force without a word
    if (kind === "assessment" && detail.mode === "AFTER_DATE" && !detail.at && exam?.results_detail === "AFTER_DATE") {
      setError(t("library.resultsDetail.dateMissing")); return;
    }
    const fd = new FormData();
    fd.append("title", title); fd.append("description", description); fd.append("is_active", String(active));
    if (kind === "lecture") {
      fd.append("video_source", source);
      if (source === "EXTERNAL") fd.append("video_url", videoUrl);
      if (source === "UPLOAD" && file) fd.append("video_file", file);
      if (thumb) fd.append("thumbnail", thumb);
    }
    if (kind === "document" && file) fd.append("file", file);
    if (kind === "module" && file) fd.append("image", file);
    if (kind === "assessment") {
      fd.append("assessment_type", assessmentType);
      if (timeLimit) fd.append("time_limit", timeLimit);
      // only what changed: saving a title never restarts a release
      if (detail.mode !== (exam?.results_detail ?? "IMMEDIATE")) fd.append("results_detail", detail.mode);
      if (detail.mode === "AFTER_DATE" && detail.at && detail.at !== toLocalInput(exam?.results_detail_at)) {
        fd.append("results_detail_at", new Date(detail.at).toISOString());
      }
    }
    if (kind === "lecture" && source === "EXTERNAL" && isRetiredVideoLink(videoUrl, lecture?.video_url)) {
      setError(t("videoLink.vimeoRetired")); return;
    }
    if (kind === "lecture" && source === "UPLOAD" && !file && !lecture?.video_file_url) {
      setError(t("library.dropAVideoFileTo")); return;
    }
    try {
      if (file || thumb) {
        // With a file attached, upload through XHR to show progress.
        setProgress(0);
        const path = `dashboard/library/${KIND_PATH[kind]}/${item ? `${item.id}/` : ""}`;
        await uploadWithProgress(path, item ? "PATCH" : "POST", fd, setProgress);
        dispatch(baseApi.util.invalidateTags(["Library", "Tree", "Assessment"]));
      } else if (item) await update({ kind, id: item.id, body: fd }).unwrap();
      else await create({ kind, body: fd }).unwrap();
      onClose();
    } catch (e) { setError(apiErrorMessage(e)); }
    finally { setProgress(null); }
  }

  return (
    <Modal title={item ? t(`library.editTitle.${kind}`) : t(`library.newTitle.${kind}`)} onClose={onClose}>
      {item && item.usage_count > 1 && (
        <p style={{ fontSize: 12, color: "var(--legacy-warn-ink, #FCD34D)", marginBottom: 12 }}>
          {t("library.sharedContentChangesApplyImmediately")}{" "}{item.usage_count} {t("library.placesWhereItIsUsed")}
        </p>
      )}
      <ErrorBox message={error} />
      <div style={{ display: "grid", gap: 12 }}>
        <Field label={t("library.title")}><input className="ce-input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label={t("library.description")}><textarea className="ce-input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        {kind === "lecture" && (
          <>
            {item && canOpenStudio && (
              <div className="ce-card" style={{ padding: 10, display: "flex", alignItems: "center", gap: 10 }}>
                <Clapperboard size={14} style={{ color: "var(--gold-500)", flexShrink: 0 }} />
                <span style={{ flex: 1, fontSize: 12, color: "var(--text-300)" }}>{t("studio.openInStudioHint")}</span>
                <Link to={`/studio/lectures/${item.id}`} className="btn-gold" style={{ textDecoration: "none" }}>{t("studio.openInStudio")}</Link>
              </div>
            )}
            <Field label={t("library.videoSource")}>
              <select className="ce-input" value={source} onChange={(e) => setSource(e.target.value as typeof source)}>
                <option value="NONE">{t("library.noVideo")}</option><option value="EXTERNAL">{t("library.externalUrl")}</option><option value="UPLOAD">{t("library.uploadedFile")}</option>
                {/* uploaded in the studio; offered here only to keep it */}
                {lecture?.video_source === "VSTREAM" && <option value="VSTREAM">{t("courseBuilderV2.videoSource.VSTREAM")}</option>}
              </select>
            </Field>
            {source === "EXTERNAL" && <Field label={t("library.videoUrl")}><input className="ce-input" value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} /></Field>}
            {source === "UPLOAD" && (
              <Field label={lecture?.video_file_url ? t("library.replaceVideoFile") : t("library.videoFile")} group>
                <Dropzone file={file} onFile={setFile} accept={VIDEO_ACCEPT} maxSizeMb={2048} progress={progress} disabled={busy}
                  label={t("library.dragDropTheLectureVideo")} hint={t("library.mp4MovOrWebmUp")}
                  currentName={lecture?.video_file_url ? t("library.uploadedVideoAttached") : null} />
              </Field>
            )}
            <Field label={t("library.thumbnailOptional")} group>
              <Dropzone file={thumb} onFile={setThumb} accept={IMAGE_ACCEPT} maxSizeMb={8} disabled={busy}
                label={t("library.dragDropACoverImage")} hint={t("library.jpgPngWebpOrGif")}
                currentName={(lecture as { thumbnail_url?: string | null } | null)?.thumbnail_url ? t("library.thumbnailSet") : null} />
            </Field>
            {lecture?.metadata_status === "PENDING" && <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("library.videoMetadataIsBeingExtracted")}</p>}
          </>
        )}
        {kind === "document" && (
          <Field label={item ? t("library.replaceFile") : t("library.file")} group>
            <Dropzone file={file} onFile={setFile} accept={DOC_ACCEPT} maxSizeMb={50} progress={progress} disabled={busy}
              label={t("library.dragDropTheDocumentHere")} hint={t("library.pdfWordExcelPowerpointImage")} />
          </Field>
        )}
        {kind === "module" && (
          <Field label={t("library.thumbnailOptional")} group>
            <Dropzone file={file} onFile={setFile} accept={IMAGE_ACCEPT} maxSizeMb={8} progress={progress} disabled={busy}
              label={t("library.dragDropAnImageHere")} hint={t("library.jpgPngWebpOrGif2")} />
          </Field>
        )}
        {kind === "assessment" && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label={t("library.type")}><select className="ce-input" value={assessmentType} onChange={(e) => setAssessmentType(e.target.value)}><option value="QUIZ">{t("library.quiz")}</option><option value="EXAM">{t("library.exam")}</option></select></Field>
            <Field label={t("library.timeLimitMin")}><input className="ce-input" type="number" min={1} value={timeLimit} onChange={(e) => setTimeLimit(e.target.value)} /></Field>
          </div>
        )}
        {kind === "assessment" && <ResultsDetailField item={exam} value={detail} onChange={setDetail} />}
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> {t("library.activeVisibleToStudentsWhere")}
        </label>
        <div><WriteAction><button className="btn-primary" disabled={busy} onClick={save}>{progress !== null ? t("library.uploadingProgress", { progress }) : busy ? t("library.saving") : t("library.save")}</button></WriteAction></div>
      </div>
    </Modal>
  );
}
