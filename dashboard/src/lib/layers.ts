/**
 * One stacking order for the redesigned staff screens (staff_ui_v2). Every layer that can overlap another takes
 * its class from here, never a z-index of its own, so the order below always holds:
 *
 *   tableHead < header < drawer < modal < confirm < popover < toast
 *
 * - tableHead: a table's sticky header row. It sticks inside the table's own scroll box, so it must stay under the
 *   page header when the page scrolls the table up under it.
 * - header: a page's sticky top bar (StaffTopBar).
 * - drawer: a side panel over the page (the student panel on /students).
 * - modal: a dialog and its backdrop (kit Dialog, and the current Modal drawn in the v2 overlay layer).
 * - confirm: the shared confirmation prompt, which can open over a dialog.
 * - popover: a menu or result list opened from a control (it may sit in a dialog).
 * - toast: a passing message, above everything.
 *
 * Literal class names (Tailwind reads them from this file). The current staff screens (staff_ui_v2 off) keep
 * their own values: nothing here applies to them.
 */
export const Z = {
  tableHead: "z-10",
  header: "z-20",
  drawer: "z-30",
  modal: "z-40",
  confirm: "z-[45]",
  popover: "z-50",
  toast: "z-[60]",
} as const;

export type Layer = keyof typeof Z;

/** The layers from bottom to top. */
export const LAYER_ORDER: Layer[] = ["tableHead", "header", "drawer", "modal", "confirm", "popover", "toast"];

/** The z-index a layer's class sets (z-10 → 10, z-[45] → 45). */
export function zIndexOf(layer: Layer): number {
  return Number(/\d+/.exec(Z[layer])?.[0]);
}
