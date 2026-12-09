/**
 * The inspector of the redesigned course builder: the selected curriculum item and its actions. Every action
 * calls the same endpoint with the same arguments as the current builder's row buttons (CourseBuilderPage.tsx
 * TreeRow), behind the same courses.change_contentplacement check (a disabled fieldset, as there). "Open in
 * studio" keeps the studio's own gate (useCanOpenStudio) and target.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp, Clapperboard, ClipboardList, Copy, Eye, EyeOff, MousePointerClick, Pencil, Plus, Trash2 } from "lucide-react";
import { t } from "@/i18n";
import { useConfirm } from "@/lib/confirm";
import { descendantModuleIds } from "@/lib/tree";
import { cn } from "@/lib/utils";
import { UsageList } from "@/components/lib/ConfirmDialog";
import { UsedInButton } from "@/pages/library/v2/UsedIn";
import { useCanOpenStudio } from "@/pages/studio/access";
import { usePermissions } from "@/lib/permissions";
import {
  useDuplicateLibraryItemMutation, useLazyGetReferencesQuery, useMovePlacementMutation, useRemovePlacementMutation,
  useReorderPlacementsMutation, useUpdateLibraryItemMutation,
} from "@/services/libraryApi";
import type { Kind } from "@/types/library";
import { TreeItemEditor, type Container } from "../CourseBuilderPage";
import { moved, totals, type Entry } from "./tree";
import { btnClass, clock, fileSize, INPUT, KIND_ICON, kindLabel } from "./styles";
import { Btn, Chip, Muted, Status } from "./ui";
import { WriteAction } from "@/components/WriteAction";

type Run = (p: Promise<unknown>) => Promise<void>;

interface Props {
  entry: Entry | undefined;
  courseId: number;
  modules: { id: number; title: string; depth: number }[];
  canEditContent: boolean;
  onAdd: (c: Container) => void;
  run: Run;
}

export function Inspector(props: Props) {
  return (
    <aside aria-label={t("courseBuilderV2.inspector")}
      className="flex flex-col gap-5 rounded-2xl border border-ui-line bg-ui-card p-5 lg:sticky lg:top-4">
      {props.entry ? <Selected key={props.entry.node.placement_id} {...props} entry={props.entry} /> : (
        <>
          <h2 className="m-0 font-ui-display text-[17px] font-semibold text-ui-ink">{t("courseBuilderV2.inspector")}</h2>
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-ui-line-strong px-4 py-8 text-center">
            <MousePointerClick size={22} aria-hidden="true" className="text-ui-ink-muted" />
            <Muted>{t("courseBuilderV2.selectHint")}</Muted>
          </div>
        </>
      )}
    </aside>
  );
}

function Selected({ entry, courseId, modules, canEditContent, onAdd, run }: Props & { entry: Entry }) {
  const { node, container, siblings, index } = entry;
  const canOpenStudio = useCanOpenStudio();
  // The used-in list reads the library (courses.view_<kind>); a role that only opens the builder (e.g. Sales,
  // courses.view_course) would get a 403, so the row is hidden for it.
  const { can } = usePermissions();
  const canSeeUsages = can(`courses.view_${node.kind === "module" ? "coursemodule" : node.kind}`);
  const [remove] = useRemovePlacementMutation();
  const [move] = useMovePlacementMutation();
  const [duplicate] = useDuplicateLibraryItemMutation();
  const [updateItem] = useUpdateLibraryItemMutation();
  const [reorder] = useReorderPlacementsMutation();
  const [loadRefs] = useLazyGetReferencesQuery();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const inShared = !!container.parent_module;
  const blocked = node.kind === "module" ? descendantModuleIds(node).add(node.item.id) : new Set<number>();
  const kind = kindLabel(node.kind);
  const item = node.item as typeof node.item & {
    duration?: number | null; video_source?: string; assessment_type?: string; question_count?: number | null;
    total_marks?: string; content_type?: string; duration_seconds?: number | null; checkpoint_count?: number | null;
    file_size?: number | null;
  };
  const Icon = KIND_ICON[node.kind];

  function reorderTo(to: number) {
    run(reorder({ course: container.course, parent_module: container.parent_module, ordered_ids: moved(siblings, index, to) }));
  }

  async function onRemove() {
    const titles = async (k: Kind, id: number) =>
      ((await loadRefs({ kind: k, id }).unwrap()).courses ?? []).map((c) => c.title ?? `#${c.id}`);
    const ok = await confirm(inShared ? {
      title: t("courseBuilderV2.removeFromUnitTitle", { title: node.item.title, unit: container.label }),
      message: t("courseBuilderV2.removeFromUnitMessage", { unit: container.label }),
      confirmLabel: t("courseBuilder.removeFromModule"),
      tone: "danger",
      details: async () => <UsageList label={t("courseBuilderV2.coursesUsingUnit", { unit: container.label })} items={await titles("module", container.parent_module!)} empty={t("courseBuilderV2.noCourseUsesUnit")} />,
    } : {
      title: t("courseBuilderV2.removeFromCourseTitle", { title: node.item.title }),
      message: t(node.kind === "module" ? "courseBuilderV2.removeUnitFromCourseMessage" : "courseBuilderV2.removeFromCourseMessage"),
      confirmLabel: t("courseBuilder.removeFromCourse"),
      tone: "danger",
      details: async () => <UsageList label={t("courseBuilderV2.coursesUsingItem")} items={await titles(node.kind, node.item.id)} />,
    });
    if (ok) run(remove(node.placement_id));
  }

  function onMove(value: string) {
    if (!value) return;
    const target = value === "root" ? { course: courseId } : { parent_module: Number(value) };
    run(move({ id: node.placement_id, ...target }));
  }

  async function makeCopy() {
    const ok = await confirm({
      title: t("courseBuilderV2.copyTitle", { title: node.item.title }),
      message: t("courseBuilderV2.copyMessage"),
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

  const facts: [string, React.ReactNode][] = [[t("courseBuilder.type"), kind]];
  if (node.kind === "lecture") {
    if (typeof item.duration_seconds === "number" && item.duration_seconds > 0) facts.push([t("courseBuilderV2.length"), <span dir="ltr" className="tabular-nums">{clock(item.duration_seconds)}</span>]);
    else if (typeof item.duration === "number") facts.push([t("courseBuilderV2.length"), <span dir="ltr">{t("courseBuilderV2.minutes", { count: item.duration })}</span>]);
    if (typeof item.checkpoint_count === "number") facts.push([t("courseBuilderV2.inVideoLabel"), item.checkpoint_count]);
    if (item.video_source) facts.push([t("courseBuilderV2.video"), t(`courseBuilderV2.videoSource.${item.video_source}`, { defaultValue: item.video_source })]);
  } else if (node.kind === "assessment") {
    if (item.assessment_type) facts.push([t("courseBuilderV2.assessmentType"), item.assessment_type === "EXAM" ? t("courseBuilder.exam") : t("courseBuilder.quiz")]);
    if (typeof item.question_count === "number") facts.push([t("courseBuilderV2.questionsLabel"), item.question_count]);
    if (item.total_marks) facts.push([t("courseBuilderV2.totalMarks"), Number(item.total_marks)]);
  } else if (node.kind === "document") {
    if (item.content_type) facts.push([t("courseBuilderV2.fileType"), <span dir="ltr">{item.content_type}</span>]);
    if (typeof item.file_size === "number" && item.file_size > 0) facts.push([t("courseBuilderV2.fileSize"), <span dir="ltr">{fileSize(item.file_size)}</span>]);
  } else {
    const sum = totals(node.children);
    facts.push([t("courseBuilderV2.contents"), t("courseBuilderV2.itemCount", { count: node.children.length })]);
    if (sum.minutes > 0) facts.push([t("courseBuilderV2.length"), <span dir="ltr">{t("courseBuilderV2.minutes", { count: sum.minutes })}</span>]);
  }

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ui-tint-primary text-ui-primary-ink"><Icon size={18} aria-hidden="true" /></span>
          <div className="min-w-0">
            <p className="m-0 text-xs font-semibold text-ui-ink-muted">{kind}</p>
            <h2 className="m-0 break-words font-ui-display text-[17px] font-semibold text-ui-ink">{node.item.title}</h2>
          </div>
        </div>
        <Chip tone={node.item.is_active ? "good" : "warn"} dot>{node.item.is_active ? t("courseBuilderV2.visible") : t("courseBuilderV2.hidden")}</Chip>
      </div>

      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-ui-ink-muted">{k}</dt>
            <dd className="m-0 font-medium text-ui-ink">{v}</dd>
          </div>
        ))}
      </dl>

      {canSeeUsages && (
        <div className="flex items-center justify-between gap-3 text-[13px]">
          <span className="text-ui-ink-muted">{t("usedIn.inspectorLabel")}</span>
          <UsedInButton target={{ kind: node.kind, id: node.item.id, title: node.item.title }} />
        </div>
      )}

      {(node.kind === "module" || inShared) && (
        <p className="m-0 rounded-xl bg-ui-tint-primary px-3 py-2.5 text-[13px] text-ui-primary-ink">
          {node.kind === "module" ? t("courseBuilderV2.unitSharedNote") : t("courseBuilderV2.inSharedNote", { unit: container.label })}
        </p>
      )}

      {node.kind === "lecture" && canOpenStudio && (
        <Link to={`/studio/lectures/${node.item.id}?course=${courseId}`} aria-label={t("studio.openInStudio")} title={t("studio.openInStudioHint")}
          className={cn(btnClass("tint"), "h-12 text-[14.5px] font-semibold")}>
          <Clapperboard size={18} aria-hidden="true" /> {t("courseBuilderV2.openInStudio")}
        </Link>
      )}
      {node.kind === "assessment" && (
        <Link to={`/assessments/${node.item.id}`} className={btnClass("quiet")}>
          <ClipboardList size={16} aria-hidden="true" /> {t("courseBuilderV2.openAssessment")}
        </Link>
      )}

      {/* Native disabled fieldset: read-only for a role without courses.change_contentplacement, as today. */}
      <fieldset disabled={!canEditContent} className="m-0 flex min-w-0 flex-col gap-3 border-0 border-t border-ui-line p-0 pt-4">
        <legend className="sr-only">{t("courseBuilderV2.actions")}</legend>
        <WriteAction><Btn onClick={() => setEditing(true)} aria-label={t("courseBuilder.edit")} data-edit-item className="w-full">
          <Pencil size={15} aria-hidden="true" /> {node.kind === "lecture" ? t("courseBuilderV2.editLecture") : t("courseBuilderV2.editItem")}
        </Btn></WriteAction>
        {node.kind === "module" && (
          <WriteAction><Btn onClick={() => onAdd({ parent_module: node.item.id, label: node.item.title })} className="w-full">
            <Plus size={15} aria-hidden="true" /> {t("courseBuilderV2.addInside", { title: node.item.title })}
          </Btn></WriteAction>
        )}
        <div className="flex items-center gap-2">
          <span className="flex-1 text-[13px] font-semibold text-ui-ink-soft">{t("courseBuilderV2.position", { n: index + 1, total: siblings.length })}</span>
          <WriteAction><Btn size="icon" disabled={index === 0} onClick={() => reorderTo(index - 1)} aria-label={t("courseBuilder.moveUp")}><ArrowUp size={15} /></Btn></WriteAction>
          <WriteAction><Btn size="icon" disabled={index === siblings.length - 1} onClick={() => reorderTo(index + 1)} aria-label={t("courseBuilder.moveDown")}><ArrowDown size={15} /></Btn></WriteAction>
        </div>
        <label className="flex flex-col gap-2 text-[13px] font-semibold text-ui-ink-soft">
          {t("courseBuilder.moveTo")}
          <select className={INPUT} value="" onChange={(e) => onMove(e.target.value)} aria-label={t("courseBuilder.moveTo")}>
            <option value="">{t("courseBuilder.moveTo2")}</option>
            <option value="root">{t("courseBuilder.courseRoot2")}</option>
            {modules.filter((m) => !blocked.has(m.id) && m.id !== container.parent_module).map((m) => (
              <option key={m.id} value={m.id}>{"— ".repeat(m.depth)}{m.title}</option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <WriteAction><Btn onClick={() => run(updateItem({ kind: node.kind, id: node.item.id, body: { is_active: !node.item.is_active } }))}
            title={node.item.is_active ? t("courseBuilderV2.hideEverywhere") : t("courseBuilderV2.showEverywhere")}>
            {node.item.is_active ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
            {node.item.is_active ? t("courseBuilderV2.hide") : t("courseBuilderV2.show")}
          </Btn></WriteAction>
          <WriteAction><Btn onClick={makeCopy} title={t("courseBuilder.copyToTheLibraryThis")} aria-label={t("courseBuilder.copyToLibrary")}>
            <Copy size={15} aria-hidden="true" /> {t("courseBuilderV2.copy")}
          </Btn></WriteAction>
        </div>
        <WriteAction><Btn tone="danger" onClick={onRemove} title={t("courseBuilder.removeFromHereContentStays")} aria-label={t("courseBuilder.remove")} className="w-full">
          <Trash2 size={15} aria-hidden="true" /> {inShared ? t("courseBuilder.removeFromModule") : t("courseBuilder.removeFromCourse")}
        </Btn></WriteAction>
      </fieldset>
      <Status>{copied}</Status>
      {editing && <TreeItemEditor kind={node.kind} id={node.item.id} onClose={() => setEditing(false)} />}
    </>
  );
}
