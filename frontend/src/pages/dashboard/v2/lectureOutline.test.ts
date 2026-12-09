import { describe, expect, it } from 'vitest'
import type { CourseTree, TreeNode } from '@/types/api'
import { lectureCounts, leafPath, leaves, nextAfter, unitOf, unitOfLeaf } from './lectureOutline'

let pid = 0
const n = (kind: TreeNode['kind'], id: number, children: TreeNode[] = []): TreeNode =>
  ({ placement_id: ++pid, kind, order: pid, item: { id, title: `${kind} ${id}` }, children })
const TREE: CourseTree = {
  course_id: 9, has_access: true, opened_lecture_ids: [1, 2],
  items: [
    n('module', 100, [n('lecture', 1), n('module', 110, [n('lecture', 2), n('document', 5)]), n('assessment', 7)]),
    n('module', 200, [n('lecture', 3)]),
    n('lecture', 4),
  ],
}

describe('lecture outline', () => {
  it('leaves in course order, nested units flattened', () => {
    expect(leaves(TREE.items).map((l) => `${l.kind}${l.item.id}`)).toEqual(['lecture1', 'lecture2', 'document5', 'assessment7', 'lecture3', 'lecture4'])
  })
  it('the unit that holds a lecture, also from a nested unit; a root lecture is its own entry', () => {
    expect(unitOf(TREE, 2)?.item.id).toBe(100)
    expect(unitOf(TREE, 3)?.item.id).toBe(200)
    expect(unitOf(TREE, 4)?.kind).toBe('lecture')
    expect(unitOf(TREE, 99)).toBeNull()
    expect(unitOfLeaf(TREE, 'assessment', 7)?.item.id).toBe(100)
    expect(unitOfLeaf(TREE, 'assessment', 1)).toBeNull() // lecture 1 is not an exam
  })
  it('the next item crosses into files, exams and the next unit; none after the last', () => {
    expect(nextAfter(TREE, 2)?.kind).toBe('document')
    expect(nextAfter(TREE, 3)?.item.id).toBe(4)
    expect(nextAfter(TREE, 4)).toBeNull()
    expect(nextAfter(TREE, 99)).toBeNull()
  })
  it('opened / total lectures for a unit and for the course', () => {
    const opened = new Set(TREE.opened_lecture_ids)
    expect(lectureCounts(TREE.items[0].children, opened)).toEqual({ opened: 2, total: 2 })
    expect(lectureCounts(TREE.items, opened)).toEqual({ opened: 2, total: 4 })
  })
  it('routes of the existing pages', () => {
    const [l, , d, a] = leaves(TREE.items)
    expect([leafPath(9, l), leafPath(9, d), leafPath(9, a)]).toEqual(['/courses/9/lectures/1', '/courses/9/documents/5', '/courses/9/assessments/7'])
  })
})
