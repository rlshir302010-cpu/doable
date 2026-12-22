import { byOrder, keyAfterLast, keyBetween } from './ordering';
import type { ID, Task } from './types';

/** One row of a sub-task tree shown as a flat list; depth 0 = direct sub-task of the root. */
export interface FlatRow {
  task: Task;
  depth: number;
}

/** Depth-first rows under `rootId`; children of collapsed tasks are left out. */
export function flattenTree(rootId: ID, tasks: Task[]): FlatRow[] {
  const byParent = new Map<ID, Task[]>();
  for (const t of tasks) {
    if (!t.parentId) continue;
    const list = byParent.get(t.parentId);
    if (list) list.push(t);
    else byParent.set(t.parentId, [t]);
  }
  for (const list of byParent.values()) list.sort(byOrder);
  const out: FlatRow[] = [];
  const walk = (id: ID, depth: number) => {
    for (const t of byParent.get(id) ?? []) {
      out.push({ task: t, depth });
      if (!t.collapsed) walk(t.id, depth + 1);
    }
  };
  walk(rootId, 0);
  return out;
}

/** Rows with the descendants of `id` removed (they travel with it while it is dragged). */
export function withoutDescendants(rows: FlatRow[], id: ID): FlatRow[] {
  const i = rows.findIndex((r) => r.task.id === id);
  if (i < 0) return rows;
  let end = i + 1;
  while (end < rows.length && rows[end].depth > rows[i].depth) end++;
  return [...rows.slice(0, i + 1), ...rows.slice(end)];
}

/** Depth -1 means "no longer a sub-task of the root": it moves up next to the root. */
export const OUTSIDE = -1;

/**
 * Where the dragged row would land: `rows` already in the new order (dragged row at `index`),
 * `wanted` = its original depth plus the horizontal drag, clamped to at most one deeper than the
 * row above. Going shallower is always allowed (rows below keep their parents; the lifted task
 * then shows after its old parent's sub-tasks). Pulling far enough left gives OUTSIDE.
 */
export function projectDepth(rows: FlatRow[], index: number, wanted: number): number {
  const prev = rows[index - 1];
  const max = prev ? prev.depth + 1 : 0;
  if (wanted < 0) return OUTSIDE;
  return Math.min(max, wanted);
}

export interface Placement {
  /** New parent id, or null for a top-level task. */
  parentId: ID | null;
  order: string;
}

/**
 * Turns a drop (rows in new order, dragged row at `index`, at `depth`) into a parent and an order
 * key. `root` is the task whose sub-tasks are shown; `all` is every live task (for OUTSIDE).
 */
export function placementFor(rows: FlatRow[], index: number, depth: number, root: Task, all: Task[]): Placement {
  if (depth === OUTSIDE) {
    const siblings = all
      .filter((t) => t.id !== rows[index].task.id && t.parentId === root.parentId && (root.parentId ? true : t.projectId === root.projectId && t.sectionId === root.sectionId))
      .sort(byOrder);
    const after = siblings.find((t) => t.order > root.order);
    return { parentId: root.parentId, order: keyBetween(root.order, after?.order ?? null) };
  }
  let parentId: ID = root.id;
  if (depth > 0) {
    for (let i = index - 1; i >= 0; i--) {
      if (rows[i].depth === depth - 1) {
        parentId = rows[i].task.id;
        break;
      }
    }
  }
  let before: string | null = null;
  for (let i = index - 1; i >= 0 && rows[i].depth >= depth; i--) {
    if (rows[i].depth === depth) {
      before = rows[i].task.order;
      break;
    }
  }
  let after: string | null = null;
  for (let i = index + 1; i < rows.length && rows[i].depth >= depth; i++) {
    if (rows[i].depth === depth) {
      after = rows[i].task.order;
      break;
    }
  }
  if (before === null && after === null) {
    // No visible siblings (e.g. the new parent was collapsed): go after any hidden ones.
    const dragged = rows[index].task.id;
    return { parentId, order: keyAfterLast(all.filter((t) => t.parentId === parentId && t.id !== dragged)) };
  }
  return { parentId, order: keyBetween(before, after) };
}
