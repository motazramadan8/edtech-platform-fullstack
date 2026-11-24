/** Content library: reusable modules, lectures, documents and assessments (always-latest, shared). */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { Empty, ErrorBox, Field, Modal, Panel } from "@/components/lib/ui";
import {
  apiErrorMessage, useCreateLibraryItemMutation, useDeleteLibraryItemMutation, useDuplicateLibraryItemMutation,
  useLazyGetReferencesQuery, useListLibraryQuery, useUpdateLibraryItemMutation,
} from "@/services/libraryApi";
import type { Kind, LibraryItem, LibraryLecture } from "@/types/library";
import { KIND_PATH } from "@/types/library";
import { useConfirm } from "@/lib/confirm";
import { UsageList } from "@/components/lib/ConfirmDialog";
import { Dropzone } from "@/components/lib/Dropzone";
import { uploadWithProgress } from "@/lib/upload";
import { baseApi } from "@/services/baseApi";
import { useDispatch } from "react-redux";
import { Pager } from "@/components/lib/Pagination";
import { usePermissions } from "@/lib/permissions";

const VIDEO_ACCEPT = ".mp4,.m4v,.mov,.webm,video/mp4,video/quicktime,video/webm";
const DOC_ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.webp,.mp3,.m4a";
const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/gif";
const KIND_NOUN: Record<Kind, string> = { module: "module", lecture: "lecture", document: "document", assessment: "assessment" };

const TABS: { kind: Kind; label: string }[] = [
  { kind: "module", label: "Modules" }, { kind: "lecture", label: "Lectures" },
  { kind: "document", label: "Documents" }, { kind: "assessment", label: "Assessments" },
];

/** Django model behind each library kind (for permission codenames). */
const KIND_MODEL: Record<Kind, string> = { module: "coursemodule", lecture: "lecture", document: "document", assessment: "assessment" };

export function LibraryPage() {
  const { can } = usePermissions();
  const tabs = TABS.filter((t) => can(`courses.view_${KIND_MODEL[t.kind]}`));
  const [kind, setKind] = useState<Kind>(() => (tabs.find((t) => t.kind === "lecture") ?? tabs[0])?.kind ?? "lecture");
  const perm = (action: "add" | "change" | "delete") => can(`courses.${action}_${KIND_MODEL[kind]}`);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<LibraryItem | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data, isLoading, isError } = useListLibraryQuery({ kind, search, page });
  const [del] = useDeleteLibraryItemMutation();
  const [dup] = useDuplicateLibraryItemMutation();
  const [loadRefs] = useLazyGetReferencesQuery();
  const confirm = useConfirm();

  async function onDelete(item: LibraryItem) {
    setError(null);
    let refs: { courses: { id: number; title: string }[]; modules?: string[] } = { courses: [], modules: [] };
    try { refs = await loadRefs({ kind, id: item.id }).unwrap(); } catch { /* fall back to the server's 409 */ }
    const courses = refs.courses.map((c) => c.title ?? `Course #${c.id}`);
    const modules = refs.modules ?? [];
    const used = courses.length + modules.length > 0;
    const usage = (
      <div style={{ display: "grid", gap: 8 }}>
        <UsageList label="Used in courses" items={courses} />
        <UsageList label="Used inside modules" items={modules} />
      </div>
    );
    const ok = await confirm(used ? {
      title: `“${item.title}” can't be deleted yet`,
      message: usage,
      blockedReason: `Remove this ${KIND_NOUN[kind]} from the places above first, or deactivate it to hide it everywhere.`,
    } : {
      title: `Delete “${item.title}” permanently?`,
      message: `It isn't used in any course or module. This can't be undone.`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return;
    try { await del({ kind, id: item.id }).unwrap(); }
    catch (e) {
      // The server message already names the courses/modules that use this item.
      setError(apiErrorMessage(e));
    }
  }

  return (
    <div>
      <TopBar title="Content library" subtitle="Create once, reuse in many courses. Edits apply everywhere." />
      <div style={{ padding: 28 }}>
        <div style={{ display: "flex", gap: 6, marginBottom: 16, flexWrap: "wrap" }}>
          {tabs.map((t) => (
            <button key={t.kind} className={t.kind === kind ? "btn-primary" : "btn-secondary"} onClick={() => { setKind(t.kind); setPage(1); }}>{t.label}</button>
          ))}
          <Link to="/question-bank" className="btn-secondary">Question bank</Link>
        </div>
        <ErrorBox message={error} />
        <Panel
          actions={<>
            <input className="ce-input" style={{ width: 240 }} placeholder="Search…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
            {perm("add") && <button className="btn-primary" onClick={() => setEditing("new")}><Plus size={13} /> New</button>}
          </>}
        >
          {isLoading && <Empty>Loading…</Empty>}
          {isError && <ErrorBox message="Could not load the library (check your permissions)." />}
          {data?.results.length === 0 && <Empty>Nothing here yet.</Empty>}
          {data?.results.map((item) => (
            <div key={item.id} className="ce-row" style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 6px" }}>
              <span style={{ flex: 1, fontSize: 13, color: item.is_active ? "var(--text-100)" : "var(--text-500)" }}>
                {kind === "assessment" ? <Link to={`/assessments/${item.id}`} style={{ color: "inherit" }}>{item.title}</Link> : item.title}
                {!item.is_active && <span className="badge badge-dim" style={{ marginInlineStart: 8 }}>inactive</span>}
              </span>
              {kind === "lecture" && <span className="badge badge-blue">{(item as LibraryLecture).video_source}{(item as LibraryLecture).video_provider ? ` · ${(item as LibraryLecture).video_provider}` : ""}</span>}
              {kind === "assessment" && <span className="badge badge-gold">{(item as { total_marks: string }).total_marks} marks</span>}
              <span className="badge badge-dim">used in {item.usage_count}</span>
              {perm("change") && <button className="btn-secondary" disabled={!item.can_edit} title={item.can_edit ? "Edit" : "Only the author or a content manager can edit"} onClick={() => setEditing(item)}><Pencil size={12} /></button>}
              {perm("add") && <button className="btn-secondary" title="Duplicate (independent copy)" aria-label="Duplicate" onClick={async () => {
                if (await confirm({ title: `Duplicate “${item.title}”?`, message: "An independent copy is added to the library. The original is not changed.", confirmLabel: "Duplicate" }))
                  dup({ kind, id: item.id }).unwrap().catch((e) => setError(apiErrorMessage(e)));
              }}><Copy size={12} /></button>}
              {perm("delete") && <button className="btn-danger" disabled={!item.can_edit} onClick={() => onDelete(item)} aria-label="Delete"><Trash2 size={12} /></button>}
            </div>
          ))}
          {data && <Pager page={page} total={data.count} onChange={setPage} label="items" />}
        </Panel>
      </div>
      {editing && <EditDialog kind={kind} item={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function EditDialog({ kind, item, onClose }: { kind: Kind; item: LibraryItem | null; onClose: () => void }) {
  const lecture = item as LibraryLecture | null;
  const [title, setTitle] = useState(item?.title ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [active, setActive] = useState(item?.is_active ?? true);
  const [source, setSource] = useState(lecture?.video_source ?? "NONE");
  const [videoUrl, setVideoUrl] = useState(lecture?.video_url ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [thumb, setThumb] = useState<File | null>(null);
  const [assessmentType, setAssessmentType] = useState((item as { assessment_type?: string })?.assessment_type ?? "QUIZ");
  const [timeLimit, setTimeLimit] = useState(String((item as { time_limit?: number | null })?.time_limit ?? ""));
  const [reveal, setReveal] = useState((item as { reveal_answers?: string })?.reveal_answers ?? "AFTER_SUBMIT");
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const dispatch = useDispatch();
  const [create, c] = useCreateLibraryItemMutation();
  const [update, u] = useUpdateLibraryItemMutation();
  const busy = c.isLoading || u.isLoading || progress !== null;

  async function save() {
    setError(null);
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
      fd.append("assessment_type", assessmentType); fd.append("reveal_answers", reveal);
      if (timeLimit) fd.append("time_limit", timeLimit);
    }
    if (kind === "lecture" && source === "UPLOAD" && !file && !lecture?.video_file_url) {
      setError("Drop a video file to upload."); return;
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
    <Modal title={item ? `Edit ${kind}` : `New ${kind}`} onClose={onClose}>
      {item && item.usage_count > 1 && (
        <p style={{ fontSize: 12, color: "#FCD34D", marginBottom: 12 }}>
          Shared content: changes apply immediately in all {item.usage_count} places where it is used.
        </p>
      )}
      <ErrorBox message={error} />
      <div style={{ display: "grid", gap: 12 }}>
        <Field label="Title"><input className="ce-input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Description"><textarea className="ce-input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        {kind === "lecture" && (
          <>
            <Field label="Video source">
              <select className="ce-input" value={source} onChange={(e) => setSource(e.target.value as typeof source)}>
                <option value="NONE">No video</option><option value="EXTERNAL">External URL</option><option value="UPLOAD">Uploaded file</option>
              </select>
            </Field>
            {source === "EXTERNAL" && <Field label="Video URL"><input className="ce-input" value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} /></Field>}
            {source === "UPLOAD" && (
              <Field label={lecture?.video_file_url ? "Replace video file (optional)" : "Video file"} group>
                <Dropzone file={file} onFile={setFile} accept={VIDEO_ACCEPT} maxSizeMb={2048} progress={progress} disabled={busy}
                  label="Drag & drop the lecture video here" hint="MP4, MOV or WEBM · up to 2 GB"
                  currentName={lecture?.video_file_url ? "an uploaded video is attached" : null} />
              </Field>
            )}
            <Field label="Thumbnail (optional)" group>
              <Dropzone file={thumb} onFile={setThumb} accept={IMAGE_ACCEPT} maxSizeMb={8} disabled={busy}
                label="Drag & drop a cover image here" hint="JPG, PNG, WEBP or GIF · up to 8 MB · shown on the lecture card"
                currentName={(lecture as { thumbnail_url?: string | null } | null)?.thumbnail_url ? "a thumbnail is set" : null} />
            </Field>
            {lecture?.metadata_status === "PENDING" && <p style={{ fontSize: 12, color: "var(--text-500)" }}>Video metadata is being extracted in the background.</p>}
          </>
        )}
        {kind === "document" && (
          <Field label={item ? "Replace file (optional)" : "File"} group>
            <Dropzone file={file} onFile={setFile} accept={DOC_ACCEPT} maxSizeMb={50} progress={progress} disabled={busy}
              label="Drag & drop the document here" hint="PDF, Word, Excel, PowerPoint, image or audio · up to 50 MB" />
          </Field>
        )}
        {kind === "module" && (
          <Field label="Thumbnail (optional)" group>
            <Dropzone file={file} onFile={setFile} accept={IMAGE_ACCEPT} maxSizeMb={8} progress={progress} disabled={busy}
              label="Drag & drop an image here" hint="JPG, PNG, WEBP or GIF · up to 8 MB" />
          </Field>
        )}
        {kind === "assessment" && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
            <Field label="Type"><select className="ce-input" value={assessmentType} onChange={(e) => setAssessmentType(e.target.value)}><option value="QUIZ">Quiz</option><option value="EXAM">Exam</option></select></Field>
            <Field label="Time limit (min)"><input className="ce-input" type="number" min={1} value={timeLimit} onChange={(e) => setTimeLimit(e.target.value)} /></Field>
            <Field label="Show answers"><select className="ce-input" value={reveal} onChange={(e) => setReveal(e.target.value)}><option value="AFTER_SUBMIT">After submit</option><option value="NEVER">Never</option></select></Field>
          </div>
        )}
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active (visible to students where placed)
        </label>
        <div><button className="btn-primary" disabled={busy} onClick={save}>{progress !== null ? `Uploading… ${progress}%` : busy ? "Saving…" : "Save"}</button></div>
      </div>
    </Modal>
  );
}
