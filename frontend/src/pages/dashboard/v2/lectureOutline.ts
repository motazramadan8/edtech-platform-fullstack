/**
 * The course outline around one lecture (the v2 lecture page's "محتوى الكورس", next-up card and progress), from the
 * course tree (/api/courses/<id>/tree/). Pure: the tree in, plain values out.
 */
import type { CourseTree, TreeNode } from '@/types/api'

export type Leaf = TreeNode & { kind: 'lecture' | 'document' | 'assessment' }

/** Every leaf under `nodes`, in course order (depth first, as the course page lists them). */
export function leaves(nodes: TreeNode[]): Leaf[] {
  return nodes.flatMap((n) => (n.kind === 'module' ? leaves(n.children) : [n as Leaf]))
}

const isLecture = (n: TreeNode, id: number) => n.kind === 'lecture' && n.item.id === id

/** The top-level entry that holds a leaf (a unit, or the leaf itself at the course root); null if absent. */
export function unitOfLeaf(tree: CourseTree, kind: Leaf['kind'], id: number): TreeNode | null {
  const is = (n: TreeNode) => n.kind === kind && n.item.id === id
  return tree.items.find((n) => is(n) || leaves(n.children).some(is)) ?? null
}

/** The top-level entry that holds the lecture (a unit, or the lecture itself at the course root); null if absent. */
export function unitOf(tree: CourseTree, lectureId: number): TreeNode | null {
  return unitOfLeaf(tree, 'lecture', lectureId)
}

/** The item after the lecture in course order (lecture, file or exam), or null at the end. */
export function nextAfter(tree: CourseTree, lectureId: number): Leaf | null {
  const all = leaves(tree.items)
  const i = all.findIndex((l) => isLecture(l, lectureId))
  return i >= 0 && i + 1 < all.length ? all[i + 1] : null
}

/** Lectures opened / all lectures, under `nodes` (a unit, or the whole course). */
export function lectureCounts(nodes: TreeNode[], opened: ReadonlySet<number>): { opened: number; total: number } {
  const lectures = leaves(nodes).filter((l) => l.kind === 'lecture')
  return { opened: lectures.filter((l) => opened.has(l.item.id)).length, total: lectures.length }
}

/** The route of a leaf inside its course. */
export function leafPath(courseId: number, leaf: Leaf): string {
  const segment = { lecture: 'lectures', document: 'documents', assessment: 'assessments' }[leaf.kind]
  return `/courses/${courseId}/${segment}/${leaf.item.id}`
}
