/**
 * A write action (create, edit, delete, approve, review, start grading, activate, publish, upload, save, staff and
 * order actions): `<WriteAction><button …/></WriteAction>`. While the service is paused (useReadOnly, lib/suspension.ts)
 * the one child is drawn disabled with the tooltip «المنصة متوقفة مؤقتًا»:
 * - aria-disabled, not `disabled`: it stays focusable, so the tooltip and the reason reach keyboard and screen-reader
 *   users; its click (and so a form's submit, implicit submit included) is swallowed;
 * - the reason as `title` (after the child's own title, if any) and as visually hidden text;
 * - a child already disabled for another reason (busy, invalid form) stays `disabled`;
 * - drawn clearly disabled on both themes (PR 177 follow-up: small bordered icon buttons at opacity 0.5 still read as
 *   active on dark): opacity 0.4 and grayscale, and `data-paused`, which switches off every hover: utility and the
 *   .btn-* hovers (index.css), so nothing lights up under the pointer. Pointer events stay on for the tooltip.
 * Never wrap an `asChild`/Slot element (Radix trigger, `<Button asChild>`): the clone's props would land on the
 * slot's child and the swallowed click would not reach it. Wrap the real `<button>`/`<a>` instead.
 * Not paused, the child is unchanged except for `data-write` (tests find every write action by it).
 * The server's refusal (403 service_suspended) stays the real guard. Read-only navigation (view, open, filter, search,
 * export) is never wrapped.
 */
import { cloneElement, type CSSProperties, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { t } from "@/i18n";
import { useReadOnly } from "@/lib/suspension";
import { cn } from "@/lib/utils";

type ActionProps = {
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  onClick?: (e: MouseEvent) => void;
  disabled?: boolean;
  title?: string;
  "aria-disabled"?: boolean;
  "data-write"?: string;
  "data-paused"?: string;
};

export function WriteAction({ children, when = true }: {
  children: ReactElement<ActionProps>;
  /** false: not a write action after all (a row that is sometimes a write, sometimes a read): drawn as is */
  when?: boolean;
}) {
  const readOnly = useReadOnly();
  if (!when) return children;
  if (!readOnly) return cloneElement(children, { "data-write": "" });
  const props = children.props;
  const reason = t("suspension.writeDisabled");
  return cloneElement(children, {
    "data-write": "",
    "data-paused": "",
    "aria-disabled": true,
    // already disabled for another reason: keep it so (losing focus there is fine; the reason is in the title)
    disabled: props.disabled === true,
    title: props.title ? `${props.title} (${reason})` : reason,
    onClick: (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); },
    className: cn(props.className, "cursor-not-allowed opacity-40 grayscale"),
    style: { ...props.style, cursor: "not-allowed", opacity: 0.4, filter: "grayscale(1)" },
    children: <>{props.children}<span className="sr-only"> ({reason})</span></>,
  });
}
