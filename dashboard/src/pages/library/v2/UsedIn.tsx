/**
 * "Used in N" (owner demo feedback): the count becomes a button that opens a dialog listing every place the item is
 * placed in, course › unit, with a link to open the course builder at that item and a "remove from here" action.
 *
 * - The list is GET /dashboard/library/<kind>/<id>/usages/ (staff view: hidden items and units are listed, marked).
 * - "Remove from here" is the course builder's own removal (DELETE /dashboard/placements/<id>/, useRemovePlacement):
 *   same endpoint, same permission (the server's `can_remove` mirrors it; the button is not shown without it), and
 *   the same kind of confirmation (useConfirm). The library item itself is never deleted. The removal invalidates
 *   the Tree and Library tags, so this list, the library's count and an open course tree all refresh.
 * - The dialog is the kit Dialog, so it follows whatever overlay layer the kit uses.
 * Shared by the redesigned library (LibraryV2) and the redesigned course builder's inspector.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ExternalLink, Trash2 } from "lucide-react";
import { Dialog } from "@/components/kit/list";
import { btnClass, FOCUS } from "@/components/kit/styles";
import { Alert, Btn, Chip, Muted, Status } from "@/components/kit/ui";
import { t } from "@/i18n";
import { useConfirm } from "@/lib/confirm";
import { cn } from "@/lib/utils";
import { apiErrorMessage, useGetUsagesQuery, useRemovePlacementMutation } from "@/services/libraryApi";
import type { ItemUsage, Kind, UsageRef } from "@/types/library";
import { WriteAction } from "@/components/WriteAction";

interface Target { kind: Kind; id: number; title: string }

/** The course builder at that placement (CourseBuilderV2 selects `?item=`). */
function builderLink(courseId: number, placementId: number) {
  return `/courses/${courseId}?item=${placementId}`;
}

function placeName(u: ItemUsage) {
  return u.unit ? u.unit.title : (u.course?.title ?? "");
}

/** The count as a button; `count` is the list's number when known (the library row), else it is loaded. */
export function UsedInButton({ target, count, className }: { target: Target; count?: number; className?: string }) {
  const [open, setOpen] = useState(false);
  const { data } = useGetUsagesQuery({ kind: target.kind, id: target.id }, { skip: count !== undefined });
  const n = count ?? data?.count;
  return (
    <>
      <button type="button" data-used-in={target.id} onClick={() => setOpen(true)}
        aria-label={t("usedIn.button", { count: n ?? 0 })} title={t("usedIn.button", { count: n ?? 0 })} aria-haspopup="dialog"
        className={cn("inline-flex min-w-9 cursor-pointer items-center justify-center gap-1 rounded-lg border border-ui-line-strong bg-ui-card px-2.5 py-1",
          "text-[13px] font-semibold tabular-nums text-ui-ink-soft hover:bg-ui-sunken hover:text-ui-ink", FOCUS, className)}>
        {n ?? "…"}
        <ChevronLeft size={13} aria-hidden="true" className="ltr:rotate-180" />
      </button>
      {open && <UsedInDialog target={target} onClose={() => setOpen(false)} />}
    </>
  );
}

export function UsedInDialog({ target, onClose }: { target: Target; onClose: () => void }) {
  const { data, isLoading, isError } = useGetUsagesQuery({ kind: target.kind, id: target.id });
  const [remove] = useRemovePlacementMutation();
  const confirm = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const rows = data?.results ?? [];

  async function onRemove(u: ItemUsage) {
    setError(null); setDone(null);
    const courses = u.courses.map((c) => `«${c.title}»`).join(t("usedIn.separator")) || t("usedIn.removeUnitNoCourse");
    const ok = await confirm(u.unit ? {
      title: t("usedIn.removeUnitTitle", { title: target.title, unit: u.unit.title }),
      message: t("usedIn.removeUnitMessage", { unit: u.unit.title, courses }),
      confirmLabel: t("usedIn.remove"), tone: "danger",
    } : {
      title: t("usedIn.removeCourseTitle", { title: target.title, course: u.course?.title ?? "" }),
      message: t("usedIn.removeCourseMessage"),
      confirmLabel: t("usedIn.remove"), tone: "danger",
    });
    if (!ok) return;
    try {
      await remove(u.placement_id).unwrap();
      setDone(t("usedIn.removed", { place: placeName(u) }));
    } catch (e) {
      setError(apiErrorMessage(e));
    }
  }

  return (
    <Dialog title={t("usedIn.title", { title: target.title })} onClose={onClose} width={640}>
      <div data-used-in-dialog className="flex flex-col gap-3 text-start">
        <Muted>{t("usedIn.intro")}</Muted>
        <Alert message={error} />
        <Status>{done}</Status>
        {isLoading ? <p aria-busy="true" className="m-0 py-6 text-center text-[13px] text-ui-ink-muted">{t("usedIn.loading")}</p>
          : isError ? <Alert message={t("usedIn.couldNotLoad")} />
          : rows.length === 0 ? <p className="m-0 rounded-xl border border-dashed border-ui-line-strong px-4 py-6 text-center text-[13px] text-ui-ink-muted">{t("usedIn.none")}</p>
          : (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {rows.map((u) => <UsageRow key={u.placement_id} usage={u} title={target.title} onRemove={onRemove} onOpen={onClose} />)}
            </ul>
          )}
        {rows.length > 0 && rows.every((u) => !u.can_remove) && <Muted>{t("usedIn.noRemovePermission")}</Muted>}
      </div>
    </Dialog>
  );
}

function CourseLink({ course, placementId, onOpen }: { course: UsageRef; placementId: number; onOpen: () => void }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Link to={builderLink(course.id, placementId)} onClick={onOpen} dir="auto"
        className={cn("font-semibold hover:text-ui-primary-ink hover:underline", FOCUS, !course.is_active && "text-ui-ink-muted")}>{course.title}</Link>
      {!course.is_active && <Chip>{t("usedIn.notPublished")}</Chip>}
    </span>
  );
}

function UsageRow({ usage: u, title, onRemove, onOpen }: {
  usage: ItemUsage; title: string; onRemove: (u: ItemUsage) => void; onOpen: () => void;
}) {
  const [first, ...others] = u.courses;
  return (
    <li data-placement={u.placement_id} data-hidden={u.hidden ? "true" : undefined}
      className="flex flex-wrap items-center gap-3 rounded-xl border border-ui-line bg-ui-card px-3.5 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {/* course › unit (or course › course root); a unit in no course is named alone */}
        <p className="m-0 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[14px] text-ui-ink">
          {first && <CourseLink course={first} placementId={u.placement_id} onOpen={onOpen} />}
          {first && <span aria-hidden="true" className="text-ui-ink-muted">›</span>}
          <span dir="auto" className={u.unit ? "font-medium" : "text-ui-ink-soft"}>{u.unit ? u.unit.title : t("usedIn.courseRoot")}</span>
          {!first && <span className="text-[13px] text-ui-ink-muted">({t("usedIn.libraryOnlyUnit")})</span>}
        </p>
        {/* a shared unit shows in every course that uses it */}
        {others.length > 0 && (
          <p data-also-in className="m-0 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-ui-ink-soft">
            <span className="text-ui-ink-muted">{t("usedIn.alsoIn")}</span>
            {others.map((c, i) => (
              <span key={c.id} className="inline-flex items-center">
                <CourseLink course={c} placementId={u.placement_id} onOpen={onOpen} />
                {i < others.length - 1 && <span aria-hidden="true" className="text-ui-ink-muted">{t("usedIn.separator")}</span>}
              </span>
            ))}
          </p>
        )}
        {u.hidden && (
          <span><Chip tone="warn" dot>{u.hidden_by === "unit" ? t("usedIn.hiddenUnit") : t("usedIn.hiddenItem")}</Chip></span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {first && (
          <Link to={builderLink(first.id, u.placement_id)} onClick={onOpen} className={btnClass("quiet", "sm")}
            aria-label={t("usedIn.openIn", { title: first.title })}>
            <ExternalLink size={14} aria-hidden="true" /> {t("usedIn.open")}
          </Link>
        )}
        {u.can_remove && (
          <WriteAction><Btn tone="danger" size="sm" onClick={() => onRemove(u)} aria-label={t("usedIn.removeLabel", { title, place: placeName(u) })}>
            <Trash2 size={14} aria-hidden="true" /> {t("usedIn.remove")}
          </Btn></WriteAction>
        )}
      </div>
    </li>
  );
}
