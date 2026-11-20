/**
 * Course builder — folder-style editor for a course's content tree.
 *
 * Semantics (see docs/CONTENT_LIBRARY_ARCHITECTURE.md):
 *  - Course root holds placements of modules/lectures/documents/assessments.
 *  - A MODULE's contents are SHARED: adding/moving/removing items inside a module
 *    changes that module in every course that uses it.
 *  - "Add existing" = reference (always-latest). "Duplicate" = independent copy.
 * All rules are enforced server-side; the UI only offers the actions.
 */
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowDown, ArrowUp, ClipboardList, Copy, FileText, Folder, FolderOpen, Plus, Trash2, Video, Eye, EyeOff,
} from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { Empty, ErrorBox, Field, Modal, Panel } from "@/components/lib/ui";
import { useGetCourseQuery, useUpdateCourseMutation } from "@/services/coursesApi";
import { useGetEducationSystemsQuery } from "@/services/settingsApi";
import {
  apiErrorMessage, useAddPlacementMutation, useCreateLibraryItemMutation, useDuplicateLibraryItemMutation,
  useGetCourseTreeQuery, useListLibraryQuery, useMovePlacementMutation, useRemovePlacementMutation,
  useReorderPlacementsMutation, useUpdateLibraryItemMutation,
} from "@/services/libraryApi";
import type { Audience, Kind, StaffTreeNode } from "@/types/library";
import { GRADES } from "@/types/library";
import { collectModules, descendantModuleIds } from "@/lib/tree";

type Container = { course?: number; parent_module?: number; label: string };

const KIND_ICON: Record<Kind, typeof Folder> = { module: Folder, lecture: Video, document: FileText, assessment: ClipboardList };
const KIND_LABEL: Record<Kind, string> = { module: "Module", lecture: "Lecture", document: "Document", assessment: "Assessment" };

export function CourseBuilderPage() {
  const courseId = Number(useParams().courseId);
  const { data: course } = useGetCourseQuery(courseId);
  const { data: tree, isLoading, isError } = useGetCourseTreeQuery(courseId);
  const [addTo, setAddTo] = useState<Container | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updateCourse] = useUpdateCourseMutation();

  const modules = useMemo(() => collectModules(tree?.items ?? []), [tree]);

  async function run(p: Promise<unknown> & { unwrap?: () => Promise<unknown> }) {
    setError(null);
    try {
      await (p.unwrap ? p.unwrap() : p);
    } catch (e) {
      setError(apiErrorMessage(e));
    }
  }

  return (
    <div>
      <TopBar title={course ? `Course builder — ${course.title}` : "Course builder"} subtitle="Organise modules, lectures, documents and assessments" />
      <div style={{ padding: 28 }}>
        <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
          <Link to="/courses" className="btn-secondary">← Courses</Link>
          <Link to="/library" className="btn-secondary">Content library</Link>
          <Link to="/question-bank" className="btn-secondary">Question bank</Link>
          {course && (
            <button
              className={course.is_active ? "btn-secondary" : "btn-gold"}
              onClick={() => run(updateCourse({ id: courseId, is_active: !course.is_active } as never))}
            >
              {course.is_active ? <><EyeOff size={13} /> Hide from students</> : <><Eye size={13} /> Publish</>}
            </button>
          )}
        </div>
        <ErrorBox message={error} />

        {course && <AudienceEditor courseId={courseId} initial={(course as unknown as { audiences?: Audience[] }).audiences ?? []} allSystems={!!(course as unknown as { is_for_all_systems?: boolean }).is_for_all_systems} />}

        <Panel
          title="Content"
          actions={<button className="btn-primary" onClick={() => setAddTo({ course: courseId, label: "course root" })}><Plus size={13} /> Add to course</button>}
        >
          {isLoading && <Empty>Loading…</Empty>}
          {isError && <ErrorBox message="Could not load the course tree." />}
          {tree && tree.items.length === 0 && <Empty>This course is empty. Add a module or content to get started.</Empty>}
          {tree && (
            <TreeList
              nodes={tree.items}
              container={{ course: courseId, label: "course root" }}
              depth={0}
              modules={modules}
              courseId={courseId}
              onAdd={setAddTo}
              run={run}
            />
          )}
        </Panel>
      </div>
      {addTo && <AddDialog container={addTo} onClose={() => setAddTo(null)} />}
    </div>
  );
}

function TreeList(props: {
  nodes: StaffTreeNode[]; container: Container; depth: number; courseId: number;
  modules: { id: number; title: string; depth: number }[];
  onAdd: (c: Container) => void; run: (p: Promise<unknown>) => Promise<void>;
}) {
  const { nodes, container, depth } = props;
  const [reorder] = useReorderPlacementsMutation();

  function swap(i: number, j: number) {
    const ids = nodes.map((n) => n.placement_id);
    [ids[i], ids[j]] = [ids[j], ids[i]];
    props.run(reorder({ course: container.course, parent_module: container.parent_module, ordered_ids: ids }));
  }

  return (
    <div role="tree" style={{ marginInlineStart: depth ? 22 : 0, borderInlineStart: depth ? "1px dashed var(--border-dim)" : "none", paddingInlineStart: depth ? 10 : 0 }}>
      {nodes.map((node, i) => (
        <TreeRow key={node.placement_id} {...props} node={node} canUp={i > 0} canDown={i < nodes.length - 1}
          onUp={() => swap(i, i - 1)} onDown={() => swap(i, i + 1)} />
      ))}
    </div>
  );
}

function TreeRow(props: {
  node: StaffTreeNode; container: Container; depth: number; courseId: number;
  modules: { id: number; title: string; depth: number }[];
  canUp: boolean; canDown: boolean; onUp: () => void; onDown: () => void;
  onAdd: (c: Container) => void; run: (p: Promise<unknown>) => Promise<void>;
}) {
  const { node, container, run } = props;
  const [open, setOpen] = useState(props.depth < 1);
  const [remove] = useRemovePlacementMutation();
  const [move] = useMovePlacementMutation();
  const [duplicate] = useDuplicateLibraryItemMutation();
  const [updateItem] = useUpdateLibraryItemMutation();
  const Icon = node.kind === "module" ? (open ? FolderOpen : Folder) : KIND_ICON[node.kind];
  const blocked = node.kind === "module" ? descendantModuleIds(node).add(node.item.id) : new Set<number>();
  const inShared = !!container.parent_module;

  function onMove(value: string) {
    if (!value) return;
    const target = value === "root" ? { course: props.courseId } : { parent_module: Number(value) };
    run(move({ id: node.placement_id, ...target }));
  }

  async function makeCopy() {
    if (!confirm(`Replace this ${KIND_LABEL[node.kind].toLowerCase()} with an independent copy? Edits to the copy will not affect other courses.`)) return;
    await run(duplicate({
      kind: node.kind, id: node.item.id,
      ...(container.course ? { place_in_course: container.course } : { place_in_module: container.parent_module }),
    }).unwrap().then(() => remove(node.placement_id).unwrap()));
  }

  return (
    <div role="treeitem" aria-expanded={node.kind === "module" ? open : undefined}>
      <div className="ce-row" style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 6px" }}>
        <button onClick={() => setOpen(!open)} disabled={node.kind !== "module"} style={{ background: "none", border: "none", color: "var(--text-300)", cursor: node.kind === "module" ? "pointer" : "default", display: "flex" }} aria-label="Toggle">
          <Icon size={15} />
        </button>
        <span style={{ flex: 1, fontSize: 13, color: node.item.is_active ? "var(--text-100)" : "var(--text-500)" }}>
          {node.kind === "assessment"
            ? <Link to={`/assessments/${node.item.id}`} style={{ color: "inherit" }}>{node.item.title}</Link>
            : node.item.title}
          {!node.item.is_active && <span className="badge badge-dim" style={{ marginInlineStart: 8 }}>inactive</span>}
          {node.kind === "assessment" && <span className="badge badge-gold" style={{ marginInlineStart: 8 }}>{String(node.item.total_marks)} marks</span>}
          {node.kind === "module" && <span className="badge badge-blue" style={{ marginInlineStart: 8 }}>shared module</span>}
        </span>
        <span className="badge badge-dim">{KIND_LABEL[node.kind]}</span>
        <button className="btn-secondary" disabled={!props.canUp} onClick={props.onUp} aria-label="Move up"><ArrowUp size={12} /></button>
        <button className="btn-secondary" disabled={!props.canDown} onClick={props.onDown} aria-label="Move down"><ArrowDown size={12} /></button>
        <select className="ce-input" style={{ width: 150, padding: "4px 8px" }} value="" onChange={(e) => onMove(e.target.value)} aria-label="Move to">
          <option value="">Move to…</option>
          <option value="root">Course root</option>
          {props.modules.filter((m) => !blocked.has(m.id) && m.id !== container.parent_module).map((m) => (
            <option key={m.id} value={m.id}>{"— ".repeat(m.depth)}{m.title}</option>
          ))}
        </select>
        <button className="btn-secondary" title={node.item.is_active ? "Deactivate (everywhere)" : "Activate (everywhere)"}
          onClick={() => run(updateItem({ kind: node.kind, id: node.item.id, body: { is_active: !node.item.is_active } }))}>
          {node.item.is_active ? <EyeOff size={12} /> : <Eye size={12} />}
        </button>
        <button className="btn-secondary" title="Replace with an independent copy" onClick={makeCopy}><Copy size={12} /></button>
        <button className="btn-danger" title="Remove from here (content stays in the library)"
          onClick={() => {
            const msg = inShared ? "Remove from this shared module? It disappears from every course using the module. The content itself stays in the library." : "Remove from this course? The content stays in the library.";
            if (confirm(msg)) run(remove(node.placement_id));
          }}><Trash2 size={12} /></button>
      </div>
      {node.kind === "module" && open && (
        <div>
          <TreeList {...props} nodes={node.children} depth={props.depth + 1}
            container={{ parent_module: node.item.id, label: node.item.title }} />
          <button className="btn-secondary" style={{ margin: "6px 0 8px 32px", fontSize: 12 }}
            onClick={() => props.onAdd({ parent_module: node.item.id, label: node.item.title })}>
            <Plus size={12} /> Add inside “{node.item.title}”
          </button>
        </div>
      )}
    </div>
  );
}

function AddDialog({ container, onClose }: { container: Container; onClose: () => void }) {
  const [kind, setKind] = useState<Kind>("module");
  const [mode, setMode] = useState<"existing" | "new">("new");
  const [search, setSearch] = useState("");
  const [title, setTitle] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [assessmentType, setAssessmentType] = useState<"QUIZ" | "EXAM">("QUIZ");
  const [error, setError] = useState<string | null>(null);
  const { data: list, isFetching } = useListLibraryQuery({ kind, search, page_size: 20 }, { skip: mode !== "existing" });
  const [addPlacement] = useAddPlacementMutation();
  const [create, { isLoading: creating }] = useCreateLibraryItemMutation();

  const place = container.course ? { place_in_course: container.course } : { place_in_module: container.parent_module };

  async function addExisting(id: number) {
    setError(null);
    try {
      await addPlacement({ course: container.course, parent_module: container.parent_module, kind, target_id: id }).unwrap();
      onClose();
    } catch (e) { setError(apiErrorMessage(e)); }
  }

  async function createNew() {
    setError(null);
    if (!title.trim()) { setError("Title is required."); return; }
    let body: FormData | Record<string, unknown> = { title, ...place };
    if (kind === "lecture") {
      if (file) {
        const fd = new FormData();
        fd.append("title", title); fd.append("video_source", "UPLOAD"); fd.append("video_file", file);
        Object.entries(place).forEach(([k, v]) => v && fd.append(k, String(v)));
        body = fd;
      } else {
        body = { ...body, video_source: videoUrl ? "EXTERNAL" : "NONE", video_url: videoUrl };
      }
    } else if (kind === "document") {
      if (!file) { setError("Choose a file."); return; }
      const fd = new FormData();
      fd.append("title", title); fd.append("file", file);
      Object.entries(place).forEach(([k, v]) => v && fd.append(k, String(v)));
      body = fd;
    } else if (kind === "assessment") {
      body = { ...body, assessment_type: assessmentType };
    }
    try {
      await create({ kind, body }).unwrap();
      onClose();
    } catch (e) { setError(apiErrorMessage(e)); }
  }

  return (
    <Modal title={`Add to ${container.label}`} onClose={onClose}>
      {container.parent_module && (
        <p style={{ fontSize: 12, color: "#FCD34D", marginBottom: 12 }}>
          This module is shared: anything you add here appears in every course that uses it.
        </p>
      )}
      <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap" }}>
        {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
          <button key={k} className={k === kind ? "btn-primary" : "btn-secondary"} onClick={() => { setKind(k); setFile(null); }}>{KIND_LABEL[k]}</button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 16 }}>
        <button className={mode === "new" ? "btn-gold" : "btn-secondary"} onClick={() => setMode("new")}>Create new</button>
        <button className={mode === "existing" ? "btn-gold" : "btn-secondary"} onClick={() => setMode("existing")}>Add existing (reuse)</button>
      </div>
      <ErrorBox message={error} />
      {mode === "existing" ? (
        <div>
          <input className="ce-input" placeholder="Search the library…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ marginBottom: 10 }} />
          {isFetching && <Empty>Searching…</Empty>}
          {list?.results.length === 0 && <Empty>No matching items.</Empty>}
          {list?.results.map((item) => (
            <div key={item.id} className="ce-row" style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 4px" }}>
              <span style={{ flex: 1, fontSize: 13 }}>{item.title}</span>
              <span className="badge badge-dim">used in {item.usage_count}</span>
              <button className="btn-primary" onClick={() => addExisting(item.id)}>Add</button>
            </div>
          ))}
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          <Field label="Title"><input className="ce-input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></Field>
          {kind === "lecture" && (
            <>
              <Field label="External video URL (YouTube / Vimeo / https)"><input className="ce-input" value={videoUrl} disabled={!!file} onChange={(e) => setVideoUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" /></Field>
              <Field label="…or upload a video file (MP4 / MOV / WEBM)"><input type="file" accept="video/mp4,video/quicktime,video/webm" disabled={!!videoUrl} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
            </>
          )}
          {kind === "document" && (
            <Field label="File (PDF, Office, image, audio)"><input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
          )}
          {kind === "assessment" && (
            <Field label="Type">
              <select className="ce-input" value={assessmentType} onChange={(e) => setAssessmentType(e.target.value as "QUIZ" | "EXAM")}>
                <option value="QUIZ">Quiz</option><option value="EXAM">Exam</option>
              </select>
            </Field>
          )}
          <div><button className="btn-primary" disabled={creating} onClick={createNew}><Plus size={13} /> {creating ? "Saving…" : "Create & add"}</button></div>
        </div>
      )}
    </Modal>
  );
}

function AudienceEditor({ courseId, initial, allSystems }: { courseId: number; initial: Audience[]; allSystems: boolean }) {
  const { data: systems = [] } = useGetEducationSystemsQuery();
  const [rows, setRows] = useState<Audience[]>(initial);
  const [forAll, setForAll] = useState(allSystems);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [update, { isLoading }] = useUpdateCourseMutation();

  async function save() {
    setError(null); setMsg(null);
    try {
      await update({ id: courseId, is_for_all_systems: forAll,
        audiences: rows.map((r) => ({ education_system: r.education_system, academic_grade: r.academic_grade })) } as never).unwrap();
      setMsg("Audience saved.");
    } catch (e) { setError(apiErrorMessage(e)); }
  }

  return (
    <Panel title="Audience" actions={<button className="btn-primary" disabled={isLoading} onClick={save}>Save audience</button>}>
      <ErrorBox message={error} />
      {msg && <p style={{ fontSize: 12, color: "#34D399", marginBottom: 8 }}>{msg}</p>}
      <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, marginBottom: 10 }}>
        <input type="checkbox" checked={forAll} onChange={(e) => setForAll(e.target.checked)} /> Visible to every student (all systems and tracks)
      </label>
      {!forAll && (
        <>
          {rows.map((r, i) => (
            <div key={i} style={{ display: "flex", gap: 8, marginBottom: 8 }}>
              <select className="ce-input" value={r.education_system} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, education_system: Number(e.target.value) } : x))}>
                {systems.map((s) => <option key={s.id} value={s.id}>{s.name_ar} / {s.name_en}</option>)}
              </select>
              <select className="ce-input" value={r.academic_grade} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, academic_grade: e.target.value } : x))}>
                {GRADES.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
              </select>
              <button className="btn-danger" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove audience"><Trash2 size={12} /></button>
            </div>
          ))}
          <button className="btn-secondary" disabled={!systems.length}
            onClick={() => setRows([...rows, { education_system: systems[0]?.id, academic_grade: "" }])}>
            <Plus size={12} /> Add system / grade
          </button>
        </>
      )}
    </Panel>
  );
}
