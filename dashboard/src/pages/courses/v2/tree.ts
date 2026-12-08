/** Pure helpers for the redesigned course builder: where each placement sits, and the course totals. */
import type { StaffTreeNode } from "@/types/library";
import type { Container } from "../CourseBuilderPage";

export interface Entry { node: StaffTreeNode; container: Container; siblings: StaffTreeNode[]; index: number }

/** Every placement in the tree by placement id, with the container it sits in and its position there. */
export function indexTree(nodes: StaffTreeNode[], container: Container, out = new Map<number, Entry>()) {
  nodes.forEach((node, index) => {
    out.set(node.placement_id, { node, container, siblings: nodes, index });
    if (node.kind === "module") indexTree(node.children, { parent_module: node.item.id, label: node.item.title }, out);
  });
  return out;
}

export interface Totals { module: number; lecture: number; document: number; assessment: number; minutes: number }

/** Counts every item under `nodes` (nested modules included) and the known lecture minutes. */
export function totals(nodes: StaffTreeNode[], acc: Totals = { module: 0, lecture: 0, document: 0, assessment: 0, minutes: 0 }): Totals {
  for (const n of nodes) {
    acc[n.kind] += 1;
    // the real length when the server knows it (design fix plan PR 14), else the typed minutes
    if (n.kind === "lecture") {
      const secs = n.item.duration_seconds;
      if (typeof secs === "number" && secs > 0) acc.minutes += secs / 60;
      else if (typeof n.item.duration === "number") acc.minutes += n.item.duration;
    }
    if (n.kind === "module") totals(n.children, acc);
  }
  acc.minutes = Math.round(acc.minutes);
  return acc;
}

/** The new order of a container after moving the item at `from` to `to` (the reorder endpoint's ordered_ids). */
export function moved(siblings: StaffTreeNode[], from: number, to: number): number[] {
  const ids = siblings.map((n) => n.placement_id);
  const [id] = ids.splice(from, 1);
  ids.splice(to, 0, id);
  return ids;
}

export function containerKey(c: Container) {
  return c.parent_module ? `m${c.parent_module}` : `c${c.course}`;
}
