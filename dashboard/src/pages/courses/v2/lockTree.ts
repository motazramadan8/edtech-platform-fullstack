import type { LockKind } from "@/services/locksApi";
import type { StaffTreeNode } from "@/types/library";

export interface Flat { kind: LockKind; id: number; title: string; depth: number }

/** Every item of the course tree in reading order, with its depth (units keep their children under them). */
export function flattenTree(nodes: StaffTreeNode[], depth = 0, out: Flat[] = []): Flat[] {
  for (const n of nodes) {
    out.push({ kind: n.kind, id: n.item.id, title: n.item.title, depth });
    if (n.kind === "module") flattenTree(n.children, depth + 1, out);
  }
  return out;
}

