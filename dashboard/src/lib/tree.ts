import type { StaffTreeNode } from "@/types/library";

/** Pure helpers for the course builder (UI hints only; the server enforces tree rules). */
export function collectModules(nodes: StaffTreeNode[], depth = 0, out: { id: number; title: string; depth: number }[] = []) {
  for (const n of nodes) {
    if (n.kind === "module") {
      if (!out.some((m) => m.id === n.item.id)) out.push({ id: n.item.id, title: n.item.title, depth });
      collectModules(n.children, depth + 1, out);
    }
  }
  return out;
}

export function descendantModuleIds(node: StaffTreeNode, acc = new Set<number>()) {
  for (const c of node.children) {
    if (c.kind === "module") {
      acc.add(c.item.id);
      descendantModuleIds(c, acc);
    }
  }
  return acc;
}

