import { describe, expect, it } from "vitest";
import type { StaffTreeNode } from "@/types/library";
import { collectModules, descendantModuleIds } from "./tree";

const node = (kind: StaffTreeNode["kind"], id: number, children: StaffTreeNode[] = []): StaffTreeNode => ({
  placement_id: id * 100, kind, order: 0, item: { id, title: `${kind}${id}`, is_active: true }, children,
});

const tree = [
  node("module", 1, [node("module", 2, [node("module", 3), node("lecture", 9)]), node("document", 8)]),
  node("module", 4),
  node("assessment", 7),
];

describe("course builder tree helpers", () => {
  it("lists every module once with its depth (move-to targets)", () => {
    expect(collectModules(tree).map((m) => [m.id, m.depth])).toEqual([[1, 0], [2, 1], [3, 2], [4, 0]]);
  });

  it("finds descendants so a module cannot be moved into itself", () => {
    expect([...descendantModuleIds(tree[0])].sort()).toEqual([2, 3]);
    expect(descendantModuleIds(tree[1]).size).toBe(0);
  });
});
