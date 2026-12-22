import { byOrder } from './ordering';
import type { ID, Task } from './types';

export type SortMode = 'manual' | 'date' | 'priority' | 'name';

function dueKey(t: Task): string {
  // Tasks without a date sort last; on the same day, timed tasks come before all-day ones.
  if (!t.due) return '9999-99-99 99:99';
  return `${t.due.date} ${t.due.time ?? '99:99'}`;
}

export function compareTasks(mode: SortMode): (a: Task, b: Task) => number {
  switch (mode) {
    case 'manual':
      return byOrder;
    case 'date':
      return (a, b) => dueKey(a).localeCompare(dueKey(b)) || a.priority - b.priority || byOrder(a, b);
    case 'priority':
      return (a, b) => a.priority - b.priority || dueKey(a).localeCompare(dueKey(b)) || byOrder(a, b);
    case 'name':
      return (a, b) => a.content.localeCompare(b.content, undefined, { sensitivity: 'base' }) || byOrder(a, b);
  }
}

/** Sort for day lists (Today, Upcoming): timed tasks by time, then priority, then manual order. */
export function compareWithinDay(a: Task, b: Task): number {
  const ta = a.due?.time ?? '99:99';
  const tb = b.due?.time ?? '99:99';
  return ta.localeCompare(tb) || a.priority - b.priority || byOrder(a, b);
}

export function childrenMap(tasks: Task[]): Map<ID | null, Task[]> {
  const map = new Map<ID | null, Task[]>();
  for (const t of tasks) {
    const list = map.get(t.parentId);
    if (list) list.push(t);
    else map.set(t.parentId, [t]);
  }
  for (const list of map.values()) list.sort(byOrder);
  return map;
}

/** All descendants of `id` (children, grandchildren, ...). */
export function descendantsOf(id: ID, tasks: Task[]): Task[] {
  const byParent = childrenMap(tasks);
  const out: Task[] = [];
  const stack = [...(byParent.get(id) ?? [])];
  while (stack.length) {
    const t = stack.pop()!;
    out.push(t);
    stack.push(...(byParent.get(t.id) ?? []));
  }
  return out;
}

/** Tasks in `visible` whose parent isn't also visible are shown as top-level rows. */
export function visibleRoots(visible: Task[]): Task[] {
  const ids = new Set(visible.map((t) => t.id));
  return visible.filter((t) => !t.parentId || !ids.has(t.parentId));
}
