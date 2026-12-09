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
import { useMemo, useRef, useState } from "react";
import { enrollmentSourceLabel } from "@/lib/displayLabels";
import { Link, useParams } from "react-router-dom";
import {
  ArrowDown, ArrowUp, ChevronDown, ChevronLeft, Clapperboard, ClipboardList, Copy, FileText, Folder, FolderOpen, Link2, Plus,
  Trash2, Video, Eye, EyeOff, ImageIcon, Pencil, Upload,
} from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { Empty, ErrorBox, Field, Modal, Panel } from "@/components/lib/ui";
import { Pager } from "@/components/lib/Pagination";
import { usePage } from "@/lib/pagination";
import {
  useGetCourseQuery, useGetEnrollmentsQuery, useGrantEnrollmentMutation, useRevokeEnrollmentMutation,
  useUpdateCourseMutation, useUploadCourseThumbnailMutation,
} from "@/services/coursesApi";
import { useGetEducationSystemsQuery, useGetEnglishLevelsQuery } from "@/services/settingsApi";
import type { Course } from "@/types";
import {
  apiErrorMessage, useAddPlacementMutation, useCreateLibraryItemMutation, useDuplicateLibraryItemMutation,
  useGetCourseTreeQuery, useGetLibraryItemQuery, useLazyGetReferencesQuery, useListLibraryQuery, useMovePlacementMutation, useRemovePlacementMutation,
  useReorderPlacementsMutation, useUpdateLibraryItemMutation,
} from "@/services/libraryApi";
import type { Audience, Kind, StaffTreeNode } from "@/types/library";
import { GRADES } from "@/types/library";
import { collectModules, descendantModuleIds } from "@/lib/tree";
import { EditDialog } from "@/pages/library/LibraryPage";
import { useConfirm } from "@/lib/confirm";
import { currencyLabel, formatMoney } from "@/lib/money";
import { UsageList } from "@/components/lib/ConfirmDialog";
import { Dropzone } from "@/components/lib/Dropzone";
import { uploadWithProgress } from "@/lib/upload";
import { baseApi } from "@/services/baseApi";
import { useDispatch } from "react-redux";
import { KIND_PATH } from "@/types/library";
import { usePermissions } from "@/lib/permissions";
import { useCanOpenStudio } from "@/pages/studio/access";
import { t } from "@/i18n";
import { formatDate } from "@/lib/dates";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { isRetiredVideoLink } from "@/lib/videoLink";
import { CourseBuilderV2 } from "./v2/CourseBuilderV2";
import { WriteAction } from "@/components/WriteAction";
import { useReadOnly } from "@/lib/suspension";

export const VIDEO_ACCEPT = ".mp4,.m4v,.mov,.webm,video/mp4,video/quicktime,video/webm";
export const VIDEO_MAX_MB = 2048;

export type Container = { course?: number; parent_module?: number; label: string };

const KIND_ICON: Record<Kind, typeof Folder> = { module: Folder, lecture: Video, document: FileText, assessment: ClipboardList };
const KINDS: Kind[] = ["module", "lecture", "document", "assessment"];
const kindLabel = (kind: Kind) => t(`courseBuilder.kindLabel.${kind}`);

const READONLY_FIELDSET = { border: 0, padding: 0, margin: 0, minWidth: 0 } as const;

/**
 * The staff_ui_v2 switch (docs/design/redesign.md §3.2, §6.2): the redesigned builder for 'v2', the current one
 * otherwise. Until the server config answers, a loading line: never the current screen first and then the new one.
 */
export function CourseBuilderPage() {
  const version = useStaffUiVersion();
  if (version === "loading") return <div aria-busy="true"><Empty>{t("courseBuilder.loading")}</Empty></div>;
  if (version === "v2") return <CourseBuilderV2 />;
  return <CourseBuilderV1 />;
}

function CourseBuilderV1() {
  const { can, canArea } = usePermissions();
  const canEditCourse = can("courses.change_course");
  const canEditContent = can("courses.change_contentplacement");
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
      <TopBar title={course ? t("courseBuilder.builderTitle", { title: course.title }) : t("courseBuilder.builder")} subtitle={t("courseBuilder.organiseModulesLecturesDocumentsAnd")} />
      <div style={{ padding: 28 }}>
        <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
          <Link to="/courses" className="btn-secondary">{t("courseBuilder.courses")}</Link>
          {canArea("library") && <Link to="/library" className="btn-secondary">{t("courseBuilder.contentLibrary")}</Link>}
          {canArea("questionBank") && <Link to="/question-bank" className="btn-secondary">{t("courseBuilder.questionBank")}</Link>}
          {course && canEditCourse && (
            <WriteAction><button
              className={course.is_active ? "btn-secondary" : "btn-gold"}
              onClick={() => run(updateCourse({ id: courseId, is_active: !course.is_active } as never))}
            >
              {course.is_active ? <><EyeOff size={13} /> {t("courseBuilder.hideFromStudents")}</> : <><Eye size={13} /> {t("courseBuilder.publish")}</>}
            </button></WriteAction>
          )}
        </div>
        <ErrorBox message={error} />

        {!canEditCourse && !canEditContent && (
          <p role="note" style={{ fontSize: 12, color: "var(--text-500)", marginBottom: 12 }}>
            {t("courseBuilder.readOnlyYourRoleCan")}
          </p>
        )}
        {/* Native disabled fieldsets turn every control read-only for roles without the matching
            permission (the server rejects those writes anyway). */}
        <fieldset disabled={!canEditCourse} style={READONLY_FIELDSET}>
          {course && <CourseDetailsEditor key={course.updated_at} course={course} />}
          {course && <CourseImageEditor courseId={courseId} thumbnail={course.thumbnail} />}

          {course && <AudienceEditor courseId={courseId} initial={(course as unknown as { audiences?: Audience[] }).audiences ?? []} allSystems={!!(course as unknown as { is_for_all_systems?: boolean }).is_for_all_systems} />}
        </fieldset>

        <fieldset disabled={!canEditContent} style={READONLY_FIELDSET}>
        <Panel
          title={t("courseBuilder.content")}
          actions={canEditContent ? <WriteAction><button className="btn-primary" onClick={() => setAddTo({ course: courseId, label: t("courseBuilder.courseRoot") })}><Plus size={13} /> {t("courseBuilder.addToCourse")}</button></WriteAction> : undefined}
        >
          {isLoading && <Empty>{t("courseBuilder.loading")}</Empty>}
          {isError && <ErrorBox message={t("courseBuilder.couldNotLoadTheCourse")} />}
          {tree && tree.items.length === 0 && <Empty>{t("courseBuilder.thisCourseIsEmptyAdd")}</Empty>}
          {tree && (
            <TreeList
              nodes={tree.items}
              container={{ course: courseId, label: t("courseBuilder.courseRoot") }}
              depth={0}
              modules={modules}
              courseId={courseId}
              onAdd={setAddTo}
              run={run}
            />
          )}
        </Panel>
        </fieldset>
      </div>
      {course && can("payments.view_enrollment") && (
        <div style={{ padding: "0 28px 28px" }}><EnrollmentsPanel course={course} /></div>
      )}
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
  const canOpenStudio = useCanOpenStudio();
  const [open, setOpen] = useState(props.depth < 1);
  const [remove] = useRemovePlacementMutation();
  const [move] = useMovePlacementMutation();
  const [duplicate] = useDuplicateLibraryItemMutation();
  const [updateItem] = useUpdateLibraryItemMutation();
  const Icon = node.kind === "module" ? (open ? FolderOpen : Folder) : KIND_ICON[node.kind];
  const blocked = node.kind === "module" ? descendantModuleIds(node).add(node.item.id) : new Set<number>();
  const inShared = !!container.parent_module;

  async function onRemove() {
    const titles = async (kind: Kind, id: number) =>
      ((await loadRefs({ kind, id }).unwrap()).courses ?? []).map((c) => c.title ?? t("courseBuilder.courseNumber", { id: c.id }));
    const ok = await confirm(inShared ? {
      title: t("courseBuilderV2.removeFromUnitTitle", { title: node.item.title, unit: container.label }),
      message: <>“{container.label}{t("courseBuilder.isASharedModuleSo")}{" "}{label} {t("courseBuilder.disappearsFrom")}{" "}<b>{t("courseBuilder.everyCourse")}</b> {t("courseBuilder.thatUsesItThe")}{" "}{label} {t("courseBuilder.itselfStaysInTheContent")}</>,
      confirmLabel: t("courseBuilder.removeFromModule"),
      tone: "danger",
      details: async () => <UsageList label={t("courseBuilderV2.coursesUsingUnit", { unit: container.label })} items={await titles("module", container.parent_module!)} empty={t("courseBuilder.noCourseUsesModule")} />,
    } : {
      title: t("courseBuilderV2.removeFromCourseTitle", { title: node.item.title }),
      message: <>{t("courseBuilder.onlyThisCourseIsAffected")}{" "}{label} {t("courseBuilder.staysInTheContentLibrary")}{node.kind === "module" ? t("courseBuilder.withAllItsContents") : ""}.</>,
      confirmLabel: t("courseBuilder.removeFromCourse"),
      tone: "danger",
      details: async () => {
        return <UsageList label={t("courseBuilder.coursesUsingThis", { kind: label })} items={await titles(node.kind, node.item.id)} />;
      },
    });
    if (ok) run(remove(node.placement_id));
  }

  function onMove(value: string) {
    if (!value) return;
    const target = value === "root" ? { course: props.courseId } : { parent_module: Number(value) };
    run(move({ id: node.placement_id, ...target }));
  }

  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const confirm = useConfirm();
  const [loadRefs] = useLazyGetReferencesQuery();
  const label = t(`courseBuilder.kindNoun.${node.kind}`);

  async function makeCopy() {
    const ok = await confirm({
      title: t("courseBuilderV2.copyTitle", { title: node.item.title }),
      message: <>{t("courseBuilder.anIndependentCopyIsCreated")}{" "}{label} {t("courseBuilder.staysHereUnchangedAndEdits")}</>,
      confirmLabel: t("courseBuilder.createCopy"),
    });
    if (!ok) return;
    setCopied(null);
    // No placement params: the copy lands in the library only; the original placement is untouched.
    await run(duplicate({ kind: node.kind, id: node.item.id }).unwrap().then((copy) => {
      setCopied(t("courseBuilderV2.copied", { title: copy.title }));
      setTimeout(() => setCopied(null), 4000);
    }));
  }

  return (
    <div role="treeitem" aria-expanded={node.kind === "module" ? open : undefined}>
      <div className="ce-row" style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 6px" }}>
        {node.kind === "module" ? (
          <button
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            aria-label={t(open ? "courseBuilder.collapseNamed" : "courseBuilder.expandNamed", { title: node.item.title })}
            className="tree-toggle"
            style={{ background: "none", border: "none", padding: "2px 4px", color: "var(--text-300)", cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}
          >
            {open ? <ChevronDown size={14} /> : <ChevronLeft size={14} style={{ transform: "scaleX(-1)" }} />}
            <Icon size={15} />
          </button>
        ) : (
          <span style={{ display: "flex", padding: "2px 4px 2px 24px", color: "var(--text-300)" }}><Icon size={15} /></span>
        )}
        <span style={{ flex: 1, fontSize: 13, color: node.item.is_active ? "var(--text-100)" : "var(--text-500)" }}>
          {node.kind === "assessment"
            ? <Link to={`/assessments/${node.item.id}`} style={{ color: "inherit" }}>{node.item.title}</Link>
            : node.kind === "module"
              ? <button onClick={() => setOpen(!open)} style={{ background: "none", border: "none", padding: 0, color: "inherit", font: "inherit", cursor: "pointer", textAlign: "start" }}>
                  {node.item.title}
                  <span style={{ color: "var(--text-500)", fontSize: 11, marginInlineStart: 6 }}>({t("courseBuilderV2.itemCount", { count: node.children.length })})</span>
                </button>
              : node.item.title}
          {!node.item.is_active && <span className="badge badge-dim" style={{ marginInlineStart: 8 }}>{t("courseBuilder.inactive")}</span>}
          {node.kind === "assessment" && <span className="badge badge-gold" style={{ marginInlineStart: 8 }}>{String(node.item.total_marks)} {t("courseBuilder.marks")}</span>}
          {node.kind === "module" && <span className="badge badge-blue" style={{ marginInlineStart: 8 }}>{t("courseBuilder.sharedModule")}</span>}
        </span>
        <span className="badge badge-dim">{kindLabel(node.kind)}</span>
        <WriteAction><button className="btn-secondary" disabled={!props.canUp} onClick={props.onUp} aria-label={t("courseBuilder.moveUp")}><ArrowUp size={12} /></button></WriteAction>
        <WriteAction><button className="btn-secondary" disabled={!props.canDown} onClick={props.onDown} aria-label={t("courseBuilder.moveDown")}><ArrowDown size={12} /></button></WriteAction>
        <select className="ce-input" style={{ width: 150, padding: "4px 8px" }} value="" onChange={(e) => onMove(e.target.value)} aria-label={t("courseBuilder.moveTo")}>
          <option value="">{t("courseBuilder.moveTo2")}</option>
          <option value="root">{t("courseBuilder.courseRoot2")}</option>
          {props.modules.filter((m) => !blocked.has(m.id) && m.id !== container.parent_module).map((m) => (
            <option key={m.id} value={m.id}>{"— ".repeat(m.depth)}{m.title}</option>
          ))}
        </select>
        <WriteAction><button className="btn-secondary" title={node.item.is_active ? t("courseBuilder.deactivateEverywhere") : t("courseBuilder.activateEverywhere")}
          onClick={() => run(updateItem({ kind: node.kind, id: node.item.id, body: { is_active: !node.item.is_active } }))}>
          {node.item.is_active ? <EyeOff size={12} /> : <Eye size={12} />}
        </button></WriteAction>
        {node.kind === "lecture" && canOpenStudio && (
          <Link to={`/studio/lectures/${node.item.id}`} className="btn-secondary" title={t("studio.openInStudioHint")} aria-label={t("studio.openInStudio")} style={{ textDecoration: "none" }}><Clapperboard size={12} /></Link>
        )}
        <WriteAction><button className="btn-secondary" title={t(`library.editTitle.${node.kind}`)} aria-label={t("courseBuilder.edit")} onClick={() => setEditing(true)}><Pencil size={12} /></button></WriteAction>
        <WriteAction><button className="btn-secondary" title={t("courseBuilder.copyToTheLibraryThis")} aria-label={t("courseBuilder.copyToLibrary")} onClick={makeCopy}><Copy size={12} /></button></WriteAction>
        <WriteAction><button className="btn-danger" title={t("courseBuilder.removeFromHereContentStays")} aria-label={t("courseBuilder.remove")}
          onClick={onRemove}><Trash2 size={12} /></button></WriteAction>
      </div>
      {copied && <p role="status" style={{ fontSize: 12, color: "#34D399", margin: "2px 0 6px 32px" }}>{copied}</p>}
      {editing && <TreeItemEditor kind={node.kind} id={node.item.id} onClose={() => setEditing(false)} />}
      {node.kind === "module" && open && (
        <div>
          {node.children.length === 0 && (
            <p style={{ fontSize: 12, color: "var(--text-500)", margin: "4px 0 0 32px" }}>{t("courseBuilder.thisModuleIsEmpty")}</p>
          )}
          <TreeList {...props} nodes={node.children} depth={props.depth + 1}
            container={{ parent_module: node.item.id, label: node.item.title }} />
          <WriteAction><button className="btn-secondary" style={{ margin: "6px 0 8px 32px", fontSize: 12 }}
            onClick={() => props.onAdd({ parent_module: node.item.id, label: node.item.title })}>
            <Plus size={12} /> {t("courseBuilder.addInside")}{node.item.title}”
          </button></WriteAction>
        </div>
      )}
    </div>
  );
}

export function AddDialog({ container, onClose }: { container: Container; onClose: () => void }) {
  const [kind, setKind] = useState<Kind>("module");
  const [mode, setMode] = useState<"existing" | "new">("new");
  const [search, setSearch] = useState("");
  const [title, setTitle] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [videoMode, setVideoMode] = useState<"upload" | "link" | "none">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [assessmentType, setAssessmentType] = useState<"QUIZ" | "EXAM">("QUIZ");
  const [error, setError] = useState<string | null>(null);
  const dispatch = useDispatch();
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
    if (!title.trim()) { setError(t("courseBuilder.titleIsRequired")); return; }
    let body: FormData | Record<string, unknown> = { title, ...place };
    if (kind === "lecture") {
      if (videoMode === "upload" && !file) { setError(t("courseBuilder.dropAVideoFileOr")); return; }
      if (videoMode === "link" && !videoUrl.trim()) { setError(t("courseBuilder.pasteTheVideoLinkOr")); return; }
      if (videoMode === "link" && isRetiredVideoLink(videoUrl)) { setError(t("videoLink.vimeoRetired")); return; }
      if (videoMode === "upload" && file) {
        const fd = new FormData();
        fd.append("title", title); fd.append("video_source", "UPLOAD"); fd.append("video_file", file);
        Object.entries(place).forEach(([k, v]) => v && fd.append(k, String(v)));
        body = fd;
      } else {
        body = { ...body, video_source: videoMode === "link" ? "EXTERNAL" : "NONE", video_url: videoMode === "link" ? videoUrl.trim() : "" };
      }
    } else if (kind === "document") {
      if (!file) { setError(t("courseBuilder.chooseAFile")); return; }
      const fd = new FormData();
      fd.append("title", title); fd.append("file", file);
      Object.entries(place).forEach(([k, v]) => v && fd.append(k, String(v)));
      body = fd;
    } else if (kind === "assessment") {
      body = { ...body, assessment_type: assessmentType };
    }
    try {
      if (body instanceof FormData) {
        // Files go through XHR so large videos show real upload progress.
        setProgress(0);
        await uploadWithProgress(`dashboard/library/${KIND_PATH[kind]}/`, "POST", body, setProgress);
        dispatch(baseApi.util.invalidateTags(["Library", "Tree"]));
      } else {
        await create({ kind, body }).unwrap();
      }
      onClose();
    } catch (e) { setError(apiErrorMessage(e)); }
    finally { setProgress(null); }
  }
  const busy = creating || progress !== null;

  return (
    <Modal title={t("courseBuilder.addToNamed", { name: container.label })} onClose={onClose}>
      {container.parent_module && (
        <p style={{ fontSize: 12, color: "var(--legacy-warn-ink, #FCD34D)", marginBottom: 12 }}>
          {t("courseBuilder.thisModuleIsSharedAnything")}
        </p>
      )}
      <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap" }}>
        {KINDS.map((k) => (
          <button key={k} className={k === kind ? "btn-primary" : "btn-secondary"} disabled={busy} onClick={() => { setKind(k); setFile(null); setError(null); }}>{kindLabel(k)}</button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 16 }}>
        <button className={mode === "new" ? "btn-gold" : "btn-secondary"} onClick={() => setMode("new")}>{t("courseBuilder.createNew")}</button>
        <button className={mode === "existing" ? "btn-gold" : "btn-secondary"} data-add-existing="" onClick={() => setMode("existing")}>{t("courseBuilder.addExistingReuse")}</button>
      </div>
      <ErrorBox message={error} />
      {mode === "existing" ? (
        <div>
          <input className="ce-input" placeholder={t("courseBuilder.searchTheLibrary")} value={search} onChange={(e) => setSearch(e.target.value)} style={{ marginBottom: 10 }} />
          {isFetching && <Empty>{t("courseBuilder.searching")}</Empty>}
          {list?.results.length === 0 && <Empty>{t("courseBuilder.noMatchingItems")}</Empty>}
          {list?.results.map((item) => (
            <div key={item.id} className="ce-row" data-library-pick="" style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 4px" }}>
              {/* the title's own ink, never an inherited one: the dialog may be drawn where the page's ink is meant
                  for another surface (demo feedback, 16.png) */}
              <span style={{ flex: 1, fontSize: 13, color: "var(--text-100)" }}>{item.title}</span>
              <span className="badge badge-dim">{t("courseBuilder.usedIn")}{" "}{item.usage_count}</span>
              <WriteAction><button className="btn-primary" onClick={() => addExisting(item.id)}>{t("courseBuilder.add")}</button></WriteAction>
            </div>
          ))}
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          <Field label={t("courseBuilder.title")}><input className="ce-input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></Field>
          {kind === "lecture" && (
            <>
              <div role="tablist" aria-label={t("courseBuilder.videoSource")} style={{ display: "flex", gap: 6 }}>
                {([["upload", Upload, t("courseBuilder.uploadVideo")], ["link", Link2, t("courseBuilder.videoLink")], ["none", Video, t("courseBuilder.noVideoYet")]] as const).map(([m, I, text]) => (
                  <button key={m} type="button" role="tab" aria-selected={videoMode === m} disabled={busy}
                    className={videoMode === m ? "btn-primary" : "btn-secondary"} onClick={() => setVideoMode(m)}>
                    <I size={13} /> {text}
                  </button>
                ))}
              </div>
              {videoMode === "upload" && (
                <Dropzone file={file} onFile={setFile} accept={VIDEO_ACCEPT} maxSizeMb={VIDEO_MAX_MB} progress={progress}
                  label={t("courseBuilder.dragDropTheLectureVideo")} hint={t("courseBuilder.mp4MovOrWebmUp")} disabled={busy} />
              )}
              {videoMode === "link" && (
                <Field label={t("courseBuilder.videoLinkYoutubeHttps")}>
                  <input className="ce-input" value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" />
                </Field>
              )}
            </>
          )}
          {kind === "document" && (
            <Dropzone file={file} onFile={setFile} progress={progress} disabled={busy} maxSizeMb={50}
              accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.webp,.mp3,.m4a"
              label={t("courseBuilder.dragDropTheDocumentHere")} hint={t("courseBuilder.pdfWordExcelPowerpointImage")} />
          )}
          {kind === "assessment" && (
            <Field label={t("courseBuilder.type")}>
              <select className="ce-input" value={assessmentType} onChange={(e) => setAssessmentType(e.target.value as "QUIZ" | "EXAM")}>
                <option value="QUIZ">{t("courseBuilder.quiz")}</option><option value="EXAM">{t("courseBuilder.exam")}</option>
              </select>
            </Field>
          )}
          <div><WriteAction><button className="btn-primary" disabled={busy} onClick={createNew}><Plus size={13} /> {progress !== null ? t("courseBuilder.uploadingProgress", { progress }) : creating ? t("courseBuilder.saving") : t("courseBuilder.createAndAdd")}</button></WriteAction></div>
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
      setMsg(t("courseBuilder.audienceSaved"));
    } catch (e) { setError(apiErrorMessage(e)); }
  }

  return (
    <Panel title={t("courseBuilder.audience")} actions={<WriteAction><button className="btn-primary" disabled={isLoading} onClick={save}>{t("courseBuilder.saveAudience")}</button></WriteAction>}>
      <ErrorBox message={error} />
      {msg && <p style={{ fontSize: 12, color: "var(--legacy-good-ink, #34D399)", marginBottom: 8 }}>{msg}</p>}
      <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, marginBottom: 10 }}>
        <input type="checkbox" checked={forAll} onChange={(e) => setForAll(e.target.checked)} /> {t("courseBuilder.visibleToEveryStudentAll")}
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
              <WriteAction><button className="btn-danger" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={t("courseBuilder.removeAudience")}><Trash2 size={12} /></button></WriteAction>
            </div>
          ))}
          <WriteAction><button className="btn-secondary" disabled={!systems.length}
            onClick={() => setRows([...rows, { education_system: systems[0]?.id, academic_grade: "" }])}>
            <Plus size={12} /> {t("courseBuilder.addSystemGrade")}
          </button></WriteAction>
        </>
      )}
    </Panel>
  );
}

/* ── Course image ───────────────────────────────────────────────────────── */
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MAX_IMAGE_MB = 8; // backend UPLOAD_MAX_IMAGE_MB default

function CourseImageEditor({ courseId, thumbnail }: { courseId: number; thumbnail: string | null }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const confirm = useConfirm();
  const [upload, { isLoading }] = useUploadCourseThumbnailMutation();
  const [error, setError] = useState<string | null>(null);

  async function send(value: File | "") {
    setError(null);
    const fd = new FormData();
    fd.append("thumbnail", value);
    try {
      await upload({ id: courseId, formData: fd }).unwrap();
    } catch (e) {
      setError(apiErrorMessage(e));
    }
  }

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) {
      setError(t("courseBuilder.unsupportedFileTypeUseJpg"));
      return;
    }
    if (file.size > MAX_IMAGE_MB * 1024 * 1024) {
      setError(t("courseBuilderV2.imageTooLarge", { mb: MAX_IMAGE_MB }));
      return;
    }
    send(file);
  }

  return (
    <Panel
      title={t("courseBuilder.courseImage")}
      actions={
        <>
          <WriteAction><button className="btn-primary" disabled={isLoading} onClick={() => inputRef.current?.click()}>
            <Upload size={13} /> {isLoading ? t("courseBuilderV2.uploading") : thumbnail ? t("courseBuilderV2.replaceImage") : t("courseBuilderV2.uploadImage")}
          </button></WriteAction>
          {thumbnail && (
            <WriteAction><button className="btn-danger" disabled={isLoading} onClick={async () => {
              if (await confirm({ title: t("courseBuilder.removeTheCourseImage"), message: t("courseBuilder.studentsWillSeeTheDefault"), confirmLabel: t("courseBuilder.removeImage"), tone: "danger" })) send("");
            }}>
              <Trash2 size={13} /> {t("courseBuilder.remove")}
            </button></WriteAction>
          )}
        </>
      }
    >
      <ErrorBox message={error} />
      <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
        <WriteAction><button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={isLoading}
          aria-label={thumbnail ? t("courseBuilder.replaceCourseImage") : t("courseBuilder.uploadCourseImage")}
          style={{
            width: 224, aspectRatio: "16 / 9", borderRadius: 12, overflow: "hidden", cursor: "pointer", padding: 0,
            border: thumbnail ? "1px solid var(--border-dim)" : "1px dashed var(--border-dim)",
            background: "rgba(26,95,160,0.08)", display: "flex", alignItems: "center", justifyContent: "center",
            opacity: isLoading ? 0.6 : 1,
          }}
        >
          {thumbnail ? (
            <img src={thumbnail} alt={t("courseBuilder.course")} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
          ) : (
            <span style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, color: "var(--text-500)", fontSize: 11 }}>
              <ImageIcon size={22} /> {t("courseBuilder.noImageYet")}
            </span>
          )}
        </button></WriteAction>
        <p style={{ fontSize: 12, color: "var(--text-500)", lineHeight: 1.7, maxWidth: 360 }}>
          {t("courseBuilder.shownOnTheCourseCard")}{" "}{MAX_IMAGE_MB}{t("courseBuilder.nbspMb")}
        </p>
      </div>
      <input ref={inputRef} type="file" accept={IMAGE_TYPES.join(",")} hidden onChange={onPick} />
    </Panel>
  );
}

/** Loads the full library item behind a tree node and opens the shared library edit dialog. */
export function TreeItemEditor({ kind, id, onClose }: { kind: Kind; id: number; onClose: () => void }) {
  const { data: item, isLoading, isError, error } = useGetLibraryItemQuery({ kind, id }, { refetchOnMountOrArgChange: true });
  if (item && item.can_edit) return <EditDialog kind={kind} item={item} onClose={onClose} />;
  return (
    <Modal title={t(`library.editTitle.${kind}`)} onClose={onClose}>
      {isLoading && <Empty>{t("courseBuilder.loading")}</Empty>}
      {isError && <ErrorBox message={apiErrorMessage(error)} />}
      {item && !item.can_edit && (
        <ErrorBox message={t("courseBuilder.onlyTheAuthorOrA")} />
      )}
    </Modal>
  );
}

/* ── Course details (title, description, price, level, order) ─────────────── */
// every price in the client's currency, as the rest of the staff dashboard shows it (lib/money.ts); both uses are
// for a price above zero
const formatPrice = formatMoney;

function CourseDetailsEditor({ course }: { course: Course }) {
  const { data: levels = [] } = useGetEnglishLevelsQuery();
  const [update, { isLoading }] = useUpdateCourseMutation();
  const [title, setTitle] = useState(course.title);
  const [description, setDescription] = useState(course.description ?? "");
  const [price, setPrice] = useState(String(Number(course.price ?? 0)));
  const [level, setLevel] = useState(course.english_level ? String(course.english_level) : "");
  const [order, setOrder] = useState(String(course.order ?? 0));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const priceNum = Number(price);
  const priceError = price.trim() === "" || Number.isNaN(priceNum) ? t("courseBuilderV2.priceNumber")
    : priceNum < 0 ? t("courseBuilderV2.priceNegative") : null;
  const dirty = title !== course.title || description !== (course.description ?? "") || priceNum !== Number(course.price ?? 0)
    || level !== (course.english_level ? String(course.english_level) : "") || order !== String(course.order ?? 0);

  async function save() {
    setError(null); setSaved(false);
    if (!title.trim()) { setError(t("courseBuilder.titleIsRequired")); return; }
    if (priceError) { setError(priceError); return; }
    try {
      await update({
        id: course.id, title: title.trim(), description, price: priceNum.toFixed(2),
        english_level: level ? Number(level) : null, order: Number(order) || 0,
      } as never).unwrap();
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) { setError(apiErrorMessage(e)); }
  }

  return (
    <Panel
      title={t("courseBuilder.courseDetails")}
      actions={<WriteAction><button className="btn-primary" disabled={isLoading || !dirty} onClick={save}>{isLoading ? t("courseBuilder.saving") : t("courseBuilder.saveDetails")}</button></WriteAction>}
    >
      <ErrorBox message={error} />
      {saved && <p role="status" style={{ fontSize: 12, color: "#34D399", marginBottom: 8 }}>{t("courseBuilder.courseDetailsSaved")}</p>}
      <div style={{ display: "grid", gap: 12 }}>
        <Field label={t("courseBuilder.title")}><input className="ce-input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label={t("courseBuilder.description")}><textarea className="ce-input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
          <Field label={t("common.priceLabel", { currency: currencyLabel() })}>
            <input className="ce-input" type="number" min={0} step="0.01" inputMode="decimal" value={price}
              onChange={(e) => setPrice(e.target.value)} aria-invalid={!!priceError}
              style={priceError ? { borderColor: "rgba(239,68,68,0.7)" } : undefined} />
            <span style={{ display: "block", fontSize: 11, marginTop: 4, color: priceError ? "var(--legacy-bad-ink, #FCA5A5)" : "var(--text-500)" }}>
              {priceError ?? (priceNum > 0 ? t("courseBuilderV2.priceHintPaid", { price: formatPrice(priceNum) }) : t("courseBuilderV2.priceHintFree"))}
            </span>
          </Field>
          <Field label={t("courseBuilder.englishLevelOptional")}>
            <select className="ce-input" value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="">{t("courseBuilder.anyLevel")}</option>
              {levels.map((l) => <option key={l.id} value={l.id}>{l.name_ar}{l.name_en ? ` · ${l.name_en}` : ""}</option>)}
            </select>
          </Field>
          <Field label={t("courseBuilder.displayOrder")}>
            <input className="ce-input" type="number" min={0} value={order} onChange={(e) => setOrder(e.target.value)} />
            <span style={{ display: "block", fontSize: 11, marginTop: 4, color: "var(--text-500)" }}>{t("courseBuilder.lowerNumbersAppearFirst")}</span>
          </Field>
        </div>
      </div>
    </Panel>
  );
}

/* ── Enrolled students (manual grant / revoke) ───────────────────────────── */
function EnrollmentsPanel({ course }: { course: Course }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = usePage(search);
  const { data, isLoading } = useGetEnrollmentsQuery({ course: course.id, search: search || undefined, page });
  const rows = data?.results ?? [];
  const [grant, { isLoading: granting }] = useGrantEnrollmentMutation();
  const { can } = usePermissions();
  const [revoke] = useRevokeEnrollmentMutation();
  const confirm = useConfirm();
  const [phone, setPhone] = useState("");
  const readOnly = useReadOnly();
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function onGrant() {
    if (readOnly) return;
    setError(null); setMsg(null);
    if (!phone.trim()) { setError(t("courseBuilder.enterTheStudentSPhone")); return; }
    try {
      const e = await grant({ course: course.id, phone: phone.trim() }).unwrap();
      setPhone("");
      setMsg(t("courseBuilderV2.granted", { name: e.student_name || e.user_phone, course: course.title }));
    } catch (e) { setError(apiErrorMessage(e).replace(/^phone: /, "")); }
  }

  async function onRevoke(e: (typeof rows)[number]) {
    const paid = e.source === "PURCHASE";
    const ok = await confirm({
      title: t("courseBuilderV2.revokeTitle", { name: e.student_name || e.user_phone }),
      message: paid
        ? <>{t("courseBuilder.thisAccessWas")}{" "}<b>{t("courseBuilder.purchased")}</b> {t("courseBuilder.order")}{e.order ?? "—"}{t("courseBuilder.onlyRevokeItForA")}</>
        : <>{t("courseBuilder.theyWillLoseAccessTo")}{course.title}{t("courseBuilder.theirProgressIsKeptIf")}</>,
      confirmLabel: t("courseBuilder.revokeAccess"), tone: "danger",
    });
    if (!ok) return;
    try { await revoke(e.id).unwrap(); } catch (err) { setError(apiErrorMessage(err)); }
  }

  return (
    <Panel title={t("courseBuilderV2.enrolled", { count: data?.count ?? 0 })}>
      <ErrorBox message={error} />
      {msg && <p role="status" style={{ fontSize: 12, color: "#34D399", marginBottom: 8 }}>{msg}</p>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        {can("payments.add_enrollment") && <>
          <input className="ce-input" style={{ flex: "1 1 220px" }} dir="ltr" inputMode="tel" placeholder={t("courseBuilder.studentPhoneEG01012345678")}
            value={phone} disabled={readOnly} onChange={(e) => setPhone(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !readOnly && onGrant()} aria-label={t("courseBuilder.studentPhone")} />
          <WriteAction><button className="btn-primary" disabled={granting} onClick={onGrant}><Plus size={13} /> {granting ? t("courseBuilderV2.granting") : t("courseBuilderV2.grant")}</button></WriteAction>
        </>}
        <input className="ce-input" style={{ flex: "1 1 200px" }} placeholder={t("courseBuilder.searchEnrolled")} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t("courseBuilder.searchEnrolledStudents")} />
      </div>
      <p style={{ fontSize: 11, color: "var(--text-500)", marginBottom: 10 }}>
        {t("courseBuilder.grantsGiveFreeAccess")}{course.price && Number(course.price) > 0 ? t("courseBuilder.normallyPrice", { price: formatPrice(course.price) }) : t("courseBuilder.thisCourseIsFree")}{t("courseBuilder.andAreRecordedAsAdmin")}
      </p>
      {isLoading && <Empty>{t("courseBuilder.loading")}</Empty>}
      {!isLoading && rows.length === 0 && <Empty>{search ? t("courseBuilderV2.noMatch") : t("courseBuilderV2.noStudents")}</Empty>}
      {rows.map((e) => (
        <div key={e.id} className="ce-row" style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 6px" }}>
          <span style={{ flex: 1, fontSize: 13, color: "var(--text-100)" }}>
            {e.student_name || "—"} <span style={{ color: "var(--text-500)", fontFamily: "monospace", fontSize: 12 }}>{e.user_phone}</span>
          </span>
          <span className={`badge ${e.source === "PURCHASE" ? "badge-green" : e.source === "ADMIN" ? "badge-gold" : "badge-dim"}`}>{enrollmentSourceLabel(e)}</span>
          <span style={{ fontSize: 11, color: "var(--text-500)" }}>{formatDate(e.created_at)}</span>
          {can("payments.delete_enrollment") && <WriteAction><button className="btn-danger" aria-label={t("courseBuilder.revokeAccess")} title={t("courseBuilder.revokeAccess")} onClick={() => onRevoke(e)}><Trash2 size={12} /></button></WriteAction>}
        </div>
      ))}
      {data && <Pager page={data.page ?? page} total={data.count} onChange={setPage} label={t("courseBuilder.students")} />}
    </Panel>
  );
}
