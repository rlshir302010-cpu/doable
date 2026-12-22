import { describe, expect, it } from 'vitest';
import { flattenTree, OUTSIDE, placementFor, projectDepth, withoutDescendants } from './subtaskTree';
import type { Task } from './types';

const task = (id: string, parentId: string | null, order: string, over: Partial<Task> = {}): Task =>
  ({
    id, createdAt: 0, updatedAt: 0, deletedAt: null, content: id, description: '', projectId: 'p', sectionId: null, parentId,
    order, priority: 4, labels: [], due: null, reminders: [], completed: false, completedAt: null, collapsed: false, ...over,
  }) as Task;

// root ─ a ─ a1
//      │   └ a2
//      ├ b
//      └ c
const root = task('root', null, 'a1');
const all = [
  task('before', null, 'a0'), root, task('after', null, 'a2'),
  task('a', 'root', 'a0'), task('a1', 'a', 'a0'), task('a2', 'a', 'a1'), task('b', 'root', 'a1'), task('c', 'root', 'a2'),
];
const ids = (rows: { task: Task; depth: number }[]) => rows.map((r) => `${r.task.id}:${r.depth}`);

describe('sub-task tree', () => {
  it('flattens depth-first and hides children of collapsed tasks', () => {
    expect(ids(flattenTree('root', all))).toEqual(['a:0', 'a1:1', 'a2:1', 'b:0', 'c:0']);
    const collapsed = all.map((t) => (t.id === 'a' ? { ...t, collapsed: true } : t));
    expect(ids(flattenTree('root', collapsed))).toEqual(['a:0', 'b:0', 'c:0']);
  });

  it('drops the dragged row’s descendants', () => {
    expect(ids(withoutDescendants(flattenTree('root', all), 'a'))).toEqual(['a:0', 'b:0', 'c:0']);
  });

  it('clamps the depth to what keeps the tree valid', () => {
    const rows = flattenTree('root', all); // a a1 a2 b c
    expect(projectDepth(rows, 3, 5)).toBe(2); // b under a2 at most (a2 is depth 1)
    expect(projectDepth(rows, 3, 0)).toBe(0);
    expect(projectDepth(withoutDescendants(rows, 'a'), 0, 3)).toBe(0); // first row can't be indented
    expect(projectDepth(rows, 1, 0)).toBe(0); // a1 can be lifted even with a2 below it
    expect(projectDepth(rows, 4, -1)).toBe(OUTSIDE);
  });

  it('indents a task under the one above it', () => {
    const rows = flattenTree('root', all); // b at index 3, under a, after a2
    const p = placementFor(rows, 3, 1, root, all);
    expect(p.parentId).toBe('a');
    expect(p.order > 'a1').toBe(true);
  });

  it('outdents a sub-sub-task to a direct sub-task, keeping its place', () => {
    const rows = flattenTree('root', all); // a2 at index 2 → depth 0, between a and b
    const p = placementFor(rows, 2, 0, root, all);
    expect(p.parentId).toBe('root');
    expect(p.order > 'a0' && p.order < 'a1').toBe(true);
  });

  it('lifts a middle sub-sub-task to just after its old parent', () => {
    const rows = flattenTree('root', all); // a1 at index 1 → depth 0
    const p = placementFor(rows, 1, 0, root, all);
    expect(p.parentId).toBe('root');
    expect(p.order > 'a0' && p.order < 'a1').toBe(true); // after a, before b
  });

  it('moves a task out of the opened task, right after it', () => {
    const rows = flattenTree('root', all);
    const p = placementFor(rows, 4, OUTSIDE, root, all);
    expect(p.parentId).toBeNull();
    expect(p.order > 'a1' && p.order < 'a2').toBe(true);
  });

  it('goes after hidden children of a collapsed new parent', () => {
    const collapsed = all.map((t) => (t.id === 'a' ? { ...t, collapsed: true } : t));
    const rows = flattenTree('root', collapsed); // a b c
    const p = placementFor(rows, 1, 1, root, collapsed);
    expect(p.parentId).toBe('a');
    expect(p.order > 'a1').toBe(true);
  });
});
