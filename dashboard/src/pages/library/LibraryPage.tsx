/** Content library: reusable modules, lectures, documents and assessments (always-latest, shared). */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { Empty, ErrorBox, Field, Modal, Panel } from "@/components/lib/ui";
import {
  apiErrorMessage, useCreateLibraryItemMutation, useDeleteLibraryItemMutation, useDuplicateLibraryItemMutation,
  useListLibraryQuery, useUpdateLibraryItemMutation,
} from "@/services/libraryApi";
import type { Kind, LibraryItem, LibraryLecture } from "@/types/library";

const TABS: { kind: Kind; label: string }[] = [
  { kind: "module", label: "Modules" }, { kind: "lecture", label: "Lectures" },
  { kind: "document", label: "Documents" }, { kind: "assessment", label: "Assessments" },
];

export function LibraryPage() {
  const [kind, setKind] = useState<Kind>("lecture");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<LibraryItem | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data, isLoading, isError } = useListLibraryQuery({ kind, search, page });
  const [del] = useDeleteLibraryItemMutation();
  const [dup] = useDuplicateLibraryItemMutation();

  async function onDelete(item: LibraryItem) {
    if (!confirm(`Delete “${item.title}” from the library permanently?`)) return;
    setError(null);
    try { await del({ kind, id: item.id }).unwrap(); }
    catch (e) {
      const courses = (e as { data?: { courses?: number[] } }).data?.courses;
      setError(apiErrorMessage(e) + (courses?.length ? ` (used by course ids: ${courses.join(", ")})` : ""));
    }
  }

  return (
    <div>
      <TopBar title="Content library" subtitle="Create once, reuse in many courses. Edits apply everywhere." />
      <div style={{ padding: 28 }}>
        <div style={{ display: "flex", gap: 6, marginBottom: 16, flexWrap: "wrap" }}>
          {TABS.map((t) => (
            <button key={t.kind} className={t.kind === kind ? "btn-primary" : "btn-secondary"} onClick={() => { setKind(t.kind); setPage(1); }}>{t.label}</button>
          ))}
          <Link to="/question-bank" className="btn-secondary">Question bank</Link>
        </div>
        <ErrorBox message={error} />
        <Panel
          actions={<>
            <input className="ce-input" style={{ width: 240 }} placeholder="Search…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
            <button className="btn-primary" onClick={() => setEditing("new")}><Plus size={13} /> New</button>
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
              <button className="btn-secondary" disabled={!item.can_edit} title={item.can_edit ? "Edit" : "Only the author or a content manager can edit"} onClick={() => setEditing(item)}><Pencil size={12} /></button>
              <button className="btn-secondary" title="Duplicate (independent copy)" onClick={() => dup({ kind, id: item.id }).unwrap().catch((e) => setError(apiErrorMessage(e)))}><Copy size={12} /></button>
              <button className="btn-danger" disabled={!item.can_edit} onClick={() => onDelete(item)} aria-label="Delete"><Trash2 size={12} /></button>
            </div>
          ))}
          {data && data.count > 20 && (
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <button className="btn-secondary" disabled={!data.previous} onClick={() => setPage(page - 1)}>Previous</button>
              <button className="btn-secondary" disabled={!data.next} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          )}
        </Panel>
      </div>
      {editing && <EditDialog kind={kind} item={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function EditDialog({ kind, item, onClose }: { kind: Kind; item: LibraryItem | null; onClose: () => void }) {
  const lecture = item as LibraryLecture | null;
  const [title, setTitle] = useState(item?.title ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [active, setActive] = useState(item?.is_active ?? true);
  const [source, setSource] = useState(lecture?.video_source ?? "NONE");
  const [videoUrl, setVideoUrl] = useState(lecture?.video_url ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [assessmentType, setAssessmentType] = useState((item as { assessment_type?: string })?.assessment_type ?? "QUIZ");
  const [timeLimit, setTimeLimit] = useState(String((item as { time_limit?: number | null })?.time_limit ?? ""));
  const [reveal, setReveal] = useState((item as { reveal_answers?: string })?.reveal_answers ?? "AFTER_SUBMIT");
  const [error, setError] = useState<string | null>(null);
  const [create, c] = useCreateLibraryItemMutation();
  const [update, u] = useUpdateLibraryItemMutation();

  async function save() {
    setError(null);
    const fd = new FormData();
    fd.append("title", title); fd.append("description", description); fd.append("is_active", String(active));
    if (kind === "lecture") {
      fd.append("video_source", source);
      if (source === "EXTERNAL") fd.append("video_url", videoUrl);
      if (source === "UPLOAD" && file) fd.append("video_file", file);
    }
    if (kind === "document" && file) fd.append("file", file);
    if (kind === "module" && file) fd.append("image", file);
    if (kind === "assessment") {
      fd.append("assessment_type", assessmentType); fd.append("reveal_answers", reveal);
      if (timeLimit) fd.append("time_limit", timeLimit);
    }
    try {
      if (item) await update({ kind, id: item.id, body: fd }).unwrap();
      else await create({ kind, body: fd }).unwrap();
      onClose();
    } catch (e) { setError(apiErrorMessage(e)); }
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
            {source === "UPLOAD" && <Field label={lecture?.video_file_url ? "Replace video file" : "Video file"}><input type="file" accept="video/mp4,video/quicktime,video/webm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>}
            {lecture?.metadata_status === "PENDING" && <p style={{ fontSize: 12, color: "var(--text-500)" }}>Video metadata is being extracted in the background.</p>}
          </>
        )}
        {kind === "document" && <Field label={item ? "Replace file" : "File"}><input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>}
        {kind === "module" && <Field label="Thumbnail (optional)"><input type="file" accept="image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>}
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
        <div><button className="btn-primary" disabled={c.isLoading || u.isLoading} onClick={save}>{c.isLoading || u.isLoading ? "Saving…" : "Save"}</button></div>
      </div>
    </Modal>
  );
}
