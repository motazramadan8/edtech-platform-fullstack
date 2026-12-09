/**
 * A write action (create, edit, delete, approve, review, start grading, activate, publish, upload, save, staff and
 * order actions): `<WriteAction><button …/></WriteAction>`. While the service is paused (useReadOnly, lib/suspension.ts)
 * the one child is drawn disabled with the tooltip «المنصة متوقفة مؤقتًا»:
 * - aria-disabled, not `disabled`: it stays focusable, so the tooltip and the reason reach keyboard and screen-reader
 *   users; its click (and so a form's submit, implicit submit included) is swallowed;
 * - the reason as `title` and as visually hidden text.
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
    "aria-disabled": true,
    disabled: false,
    title: reason,
    onClick: (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); },
    className: cn(props.className, "cursor-not-allowed opacity-50"),
    style: { ...props.style, cursor: "not-allowed", opacity: 0.5 },
    children: <>{props.children}<span className="sr-only"> ({reason})</span></>,
  });
}
