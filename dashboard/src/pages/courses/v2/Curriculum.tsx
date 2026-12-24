/**
 * The curriculum list of the redesigned course builder: units (modules) with their lectures, files and exams.
 * Selecting a row opens it in the inspector. Dragging reorders inside the same unit (or the course root) with
 * the same reorder endpoint the current builder's up/down buttons call; it is offered only with
 * courses.change_contentplacement, as the current builder's controls are.
 *
 * Every unit and row also carries an eye switch, "visible to students" / "hidden from students" (§18): the same
 * library PATCH of the item's is_active that the inspector's Hide / Show button sends, offered with the same
 * permission. A hidden item, and everything inside a hidden unit, is invisible to students (the server filters it).
 */
import { useRef, useState, type DragEvent } from "react";
import { ChevronDown, Eye, EyeOff, GripVertical, Plus } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useReorderPlacementsMutation, useUpdateLibraryItemMutation } from "@/services/libraryApi";
import type { Kind, StaffTreeNode } from "@/types/library";
import type { Container } from "../CourseBuilderPage";
import { containerKey, moved, totals } from "./tree";
import { clock, fileSize, FOCUS, KIND_ICON, rowKindLabel } from "./styles";
import { Chip } from "./ui";
import { WriteAction } from "@/components/WriteAction";
import { useReadOnly } from "@/lib/suspension";

const ICON_TILE: Record<Kind, string> = {
  module: "bg-ui-tint-primary text-ui-primary-ink",
  lecture: "bg-ui-tint-primary text-ui-primary-ink",
  document: "bg-ui-sunken text-ui-ink-soft",
  assessment: "bg-ui-tint-accent text-ui-accent-ink",
};

type Run = (p: Promise<unknown>) => Promise<void>;

interface Props {
  nodes: StaffTreeNode[];
  courseId: number;
  selected: number | null;
  onSelect: (placementId: number) => void;
  canEditContent: boolean;
  onAdd: (c: Container) => void;
  run: Run;
}

type Dnd = (container: Container, siblings: StaffTreeNode[], index: number) => Record<string, unknown>;
type Toggle = (node: StaffTreeNode) => void;

/** The eye switch of one unit or row: shows the state, a click flips it. */
function VisibilitySwitch({ node, onToggle }: { node: StaffTreeNode; onToggle: Toggle }) {
  const visible = node.item.is_active;
  return (
    <WriteAction><button type="button" data-visibility={visible ? "visible" : "hidden"} onClick={() => onToggle(node)}
      aria-label={t(visible ? "courseBuilderV2.hideFromStudents" : "courseBuilderV2.showToStudents", { title: node.item.title })}
      title={`${t(visible ? "courseBuilderV2.visibleToStudents" : "courseBuilderV2.hiddenFromStudents")} · ${t("courseBuilderV2.visibilityEverywhere")}`}
      className={cn("flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border", FOCUS,
        visible ? "border-ui-line-strong bg-ui-card text-ui-ink-soft hover:text-ui-ink" : "border-transparent bg-ui-warn-bg text-ui-warn")}>
      {visible ? <Eye size={15} aria-hidden="true" /> : <EyeOff size={15} aria-hidden="true" />}
    </button></WriteAction>
  );
}

export function Curriculum({ nodes, courseId, selected, onSelect, canEditContent, onAdd, run }: Props) {
  const [reorder] = useReorderPlacementsMutation();
  const [updateItem] = useUpdateLibraryItemMutation();
  const drag = useRef<{ key: string; from: number } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const root: Container = { course: courseId, label: t("courseBuilder.courseRoot") };
  // service paused: no drag-reorder at all (no handlers, no grip); the server refuses the reorder anyway
  const readOnly = useReadOnly();
  const canDrag = canEditContent && !readOnly;

  const dnd: Dnd = (container, siblings, index) => {
    if (!canDrag) return {};
    const key = containerKey(container);
    return {
      draggable: true,
      "data-drop": over === `${key}:${index}` ? "over" : undefined,
      onDragStart: (e: DragEvent) => {
        e.stopPropagation();
        drag.current = { key, from: index };
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(siblings[index].placement_id));
      },
      onDragOver: (e: DragEvent) => {
        if (drag.current?.key !== key) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(`${key}:${index}`);
      },
      onDrop: (e: DragEvent) => {
        const d = drag.current;
        if (!d || d.key !== key) return;
        e.preventDefault();
        e.stopPropagation();
        drag.current = null;
        setOver(null);
        if (d.from === index) return;
        run(reorder({ course: container.course, parent_module: container.parent_module, ordered_ids: moved(siblings, d.from, index) }));
      },
      onDragEnd: () => { drag.current = null; setOver(null); },
    };
  };

  // Units are cards of their own; loose items at the course root are grouped into cards between them.
  const blocks: ({ unit: StaffTreeNode; index: number; number: number } | { loose: { node: StaffTreeNode; index: number }[] })[] = [];
  let unitNo = 0;
  nodes.forEach((node, index) => {
    if (node.kind === "module") blocks.push({ unit: node, index, number: ++unitNo });
    else {
      const last = blocks[blocks.length - 1];
      if (last && "loose" in last) last.loose.push({ node, index });
      else blocks.push({ loose: [{ node, index }] });
    }
  });

  const onToggle: Toggle = (node) => {
    run(updateItem({ kind: node.kind, id: node.item.id, body: { is_active: !node.item.is_active } }));
  };
  const shared = { selected, onSelect, canEditContent, canDrag, onAdd, dnd, onToggle };
  return (
    <div className="flex flex-col gap-4" aria-label={t("courseBuilderV2.curriculum")} role="tree">
      {blocks.map((b) => "unit" in b ? (
        <Unit key={b.unit.placement_id} node={b.unit} number={b.number} depth={0} container={root} siblings={nodes} index={b.index} {...shared} />
      ) : (
        <div key={b.loose[0].node.placement_id} role="group" className="rounded-2xl border border-ui-line bg-ui-card px-3 py-2">
          {b.loose.map(({ node, index }) => (
            <Row key={node.placement_id} node={node} {...shared} drag={dnd(root, nodes, index)} />
          ))}
        </div>
      ))}
    </div>
  );
}

interface UnitProps {
  node: StaffTreeNode; number?: number; depth: number; container: Container; siblings: StaffTreeNode[]; index: number;
  selected: number | null; onSelect: (id: number) => void; canEditContent: boolean; canDrag: boolean; onAdd: (c: Container) => void; dnd: Dnd;
  onToggle: Toggle;
}

function Unit({ node, number, depth, container, siblings, index, ...shared }: UnitProps) {
  const [open, setOpen] = useState(depth < 1);
  const sum = totals(node.children);
  const count = node.children.length;
  const isSelected = shared.selected === node.placement_id;
  const inner: Container = { parent_module: node.item.id, label: node.item.title };
  const drag = shared.dnd(container, siblings, index);

  return (
    <section role="treeitem" aria-expanded={open} aria-selected={isSelected}
      className={cn("overflow-hidden rounded-2xl border bg-ui-card", isSelected ? "border-ui-primary-ink" : "border-ui-line", depth > 0 && "mt-1")}>
      <div {...drag} className={cn("flex items-center gap-3 bg-ui-sunken px-4 py-3", open && "border-b border-ui-line", drag["data-drop"] ? "outline-2 -outline-offset-2 outline-ui-primary-ink outline-dashed" : "")}>
        {shared.canDrag && <GripVertical size={16} aria-hidden="true" className="shrink-0 cursor-grab text-ui-ink-muted" />}
        <button type="button" onClick={() => setOpen(!open)} aria-label={t(open ? "courseBuilderV2.collapse" : "courseBuilderV2.expand", { title: node.item.title })}
          className={cn("flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ui-ink-soft hover:bg-ui-card", FOCUS)}>
          <ChevronDown size={16} className={cn("transition", !open && "ltr:-rotate-90 rtl:rotate-90")} />
        </button>
        <button type="button" onClick={() => shared.onSelect(node.placement_id)} aria-pressed={isSelected}
          className={cn("flex min-w-0 flex-1 cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg text-start", FOCUS)}>
          <b className={cn("text-[15px] font-semibold", node.item.is_active ? "text-ui-ink" : "text-ui-ink-muted")}>
            {number ? `${number}. ` : ""}{node.item.title}
          </b>
          <span className="text-[13px] text-ui-ink-muted">
            {t("courseBuilderV2.itemCount", { count })}
            {sum.minutes > 0 && <> · <span dir="ltr">{t("courseBuilderV2.minutes", { count: sum.minutes })}</span></>}
          </span>
          {!node.item.is_active && <Chip tone="warn">{t("courseBuilderV2.hiddenFromStudents")}</Chip>}
          <Chip tone="primary">{t("courseBuilderV2.sharedUnit")}</Chip>
        </button>
        {shared.canEditContent && <VisibilitySwitch node={node} onToggle={shared.onToggle} />}
        {shared.canEditContent && (
          <WriteAction><button type="button" onClick={() => shared.onAdd(inner)} aria-label={t("courseBuilderV2.addInside", { title: node.item.title })}
            className={cn("flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-ui-line-strong bg-ui-card text-ui-ink-soft hover:text-ui-ink", FOCUS)}>
            <Plus size={15} />
          </button></WriteAction>
        )}
      </div>
      {open && (
        <div role="group" className="flex flex-col px-3 py-2">
          {count === 0 && <p className="m-0 px-3 py-2 text-[13px] text-ui-ink-muted">{t("courseBuilder.thisModuleIsEmpty")}</p>}
          {node.children.map((child, i) => child.kind === "module" ? (
            <Unit key={child.placement_id} node={child} depth={depth + 1} container={inner} siblings={node.children} index={i} {...shared} />
          ) : (
            <Row key={child.placement_id} node={child} {...shared} drag={shared.dnd(inner, node.children, i)} />
          ))}
          {shared.canEditContent && (
            <WriteAction><button type="button" onClick={() => shared.onAdd(inner)}
              className={cn("m-1 cursor-pointer self-start rounded-lg px-2 py-1 text-sm font-semibold text-ui-primary-ink hover:bg-ui-tint-primary", FOCUS)}>
              + {t("courseBuilderV2.addItem")}
            </button></WriteAction>
          )}
        </div>
      )}
    </section>
  );
}

function Row({ node, selected, onSelect, canEditContent, canDrag, drag, onToggle }: {
  node: StaffTreeNode; selected: number | null; onSelect: (id: number) => void; canEditContent: boolean; canDrag: boolean; drag: Record<string, unknown>;
  onToggle: Toggle;
}) {
  const Icon = KIND_ICON[node.kind];
  const isSelected = selected === node.placement_id;
  const item = node.item as StaffTreeNode["item"] & {
    duration?: number | null; duration_seconds?: number | null; checkpoint_count?: number | null; file_size?: number | null;
    question_count?: number | null; total_marks?: string; video_source?: string; assessment_type?: string; content_type?: string;
  };
  return (
    <div role="treeitem" aria-selected={isSelected} {...drag}
      className={cn("group flex items-center gap-2 rounded-xl", isSelected && "bg-ui-tint-primary outline-[1.5px] -outline-offset-[1.5px] outline-ui-primary-ink outline",
        drag["data-drop"] ? "outline-2 -outline-offset-2 outline-dashed outline-ui-primary-ink" : "")}>
      {canDrag && <GripVertical size={15} aria-hidden="true" className="ms-1 shrink-0 cursor-grab text-ui-ink-muted opacity-60 group-hover:opacity-100" />}
      <button type="button" onClick={() => onSelect(node.placement_id)} aria-pressed={isSelected}
        className={cn("flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl px-2 py-2.5 text-start", !isSelected && "hover:bg-ui-sunken", FOCUS)}>
        <span className={cn("flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px]", isSelected && node.kind === "lecture" ? "bg-ui-primary text-ui-on-primary" : ICON_TILE[node.kind])}>
          <Icon size={17} aria-hidden="true" />
        </span>
        {/* below xl the chips sit under the title, so the title keeps the row's width; from xl they share one line */}
        <span className="flex min-w-0 flex-1 flex-col items-start gap-1 xl:contents">
        <span className={cn("min-w-0 break-words text-[14.5px] xl:flex-1 [overflow-wrap:anywhere] line-clamp-2", isSelected && "font-semibold", node.item.is_active ? "text-ui-ink" : "text-ui-ink-muted")}>
          {node.item.title}
        </span>
        {!node.item.is_active && <Chip tone="warn">{t("courseBuilderV2.hiddenFromStudents")}</Chip>}
        {node.kind === "assessment" && typeof item.question_count === "number" && (
          <Chip tone="accent">{t("courseBuilderV2.questions", { count: item.question_count })}</Chip>
        )}
        {node.kind === "lecture" && !!item.checkpoint_count && (
          <span data-in-video><Chip tone="accent">{t("courseBuilderV2.inVideo", { count: item.checkpoint_count })}</Chip></span>
        )}
        </span>
        <span data-row-kind className="hidden w-20 shrink-0 text-[13px] text-ui-ink-muted xl:inline">{rowKindLabel(node.kind, item)}</span>
        <span data-row-extra className="w-16 shrink-0 text-end text-[13px] tabular-nums text-ui-ink-muted" dir="ltr">
          {node.kind === "lecture" && typeof item.duration_seconds === "number" && item.duration_seconds > 0
            ? clock(item.duration_seconds)
            : node.kind === "lecture" && typeof item.duration === "number" ? t("courseBuilderV2.minutes", { count: item.duration }) : ""}
          {node.kind === "document" && typeof item.file_size === "number" && item.file_size > 0 ? fileSize(item.file_size) : ""}
          {node.kind === "assessment" && item.total_marks ? `${Number(item.total_marks)} ${t("courseBuilder.marks")}` : ""}
        </span>
      </button>
      {canEditContent && <span className="me-1 flex"><VisibilitySwitch node={node} onToggle={onToggle} /></span>}
    </div>
  );
}
