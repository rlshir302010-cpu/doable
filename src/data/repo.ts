import { keyAfterLast, keyBetween, byOrder } from '../domain/ordering';
import { nextOccurrence } from '../domain/recurrence';
import { descendantsOf } from '../domain/taskUtils';
import type { Base, ColorKey, Comment, Completion, Due, Filter, ID, Label, Priority, Project, ProjectView, Reminder, Section, Task } from '../domain/types';
import { db } from './db';

/**
 * All writes go through this module. The UI never touches the database directly,
 * so a cloud-backed implementation can replace it later.
 */

export type Undo = () => Promise<void>;

const now = () => Date.now();
const uid = () => crypto.randomUUID();

function base(): Base {
  const t = now();
  return { id: uid(), createdAt: t, updatedAt: t, deletedAt: null };
}

const alive = <T extends Base>(rows: T[]) => rows.filter((r) => !r.deletedAt);

async function liveTasks(): Promise<Task[]> {
  return alive(await db.tasks.toArray());
}

function restoreTasks(snapshots: Task[]): Undo {
  return async () => {
    const t = now();
    await db.tasks.bulkPut(snapshots.map((s) => ({ ...s, updatedAt: t })));
  };
}

// ── labels ─────────────────────────────────────────────────────────────────

/** Creates Label records for any names that don't exist yet (labels typed as "@new" in Quick Add). */
export async function ensureLabels(names: string[]): Promise<void> {
  if (names.length === 0) return;
  const existing = alive(await db.labels.toArray());
  const known = new Set(existing.map((l) => l.name.toLowerCase()));
  const toAdd: Label[] = [];
  let last = existing;
  for (const name of names) {
    if (known.has(name.toLowerCase())) continue;
    known.add(name.toLowerCase());
    const label: Label = { ...base(), name, color: 'charcoal', order: keyAfterLast(last), isFavorite: false };
    toAdd.push(label);
    last = [...last, label];
  }
  if (toAdd.length) await db.labels.bulkAdd(toAdd);
}

export async function addLabel(input: { name: string; color: ColorKey; isFavorite: boolean }): Promise<Label> {
  const existing = alive(await db.labels.toArray());
  const label: Label = { ...base(), ...input, order: keyAfterLast(existing) };
  await db.labels.add(label);
  return label;
}

export async function updateLabel(id: ID, patch: Partial<Pick<Label, 'name' | 'color' | 'isFavorite' | 'order'>>): Promise<void> {
  await db.transaction('rw', db.labels, db.tasks, async () => {
    const label = await db.labels.get(id);
    if (!label) return;
    const t = now();
    if (patch.name && patch.name !== label.name) {
      const old = label.name.toLowerCase();
      const tasks = (await liveTasks()).filter((task) => task.labels.some((l) => l.toLowerCase() === old));
      for (const task of tasks) {
        await db.tasks.update(task.id, { labels: task.labels.map((l) => (l.toLowerCase() === old ? patch.name! : l)), updatedAt: t });
      }
    }
    await db.labels.update(id, { ...patch, updatedAt: t });
  });
}

export async function deleteLabel(id: ID): Promise<void> {
  await db.transaction('rw', db.labels, db.tasks, async () => {
    const label = await db.labels.get(id);
    if (!label) return;
    const t = now();
    const name = label.name.toLowerCase();
    const tasks = (await liveTasks()).filter((task) => task.labels.some((l) => l.toLowerCase() === name));
    for (const task of tasks) {
      await db.tasks.update(task.id, { labels: task.labels.filter((l) => l.toLowerCase() !== name), updatedAt: t });
    }
    await db.labels.update(id, { deletedAt: t, updatedAt: t });
  });
}

// ── tasks ──────────────────────────────────────────────────────────────────

export interface NewTask {
  content: string;
  description?: string;
  projectId: ID;
  sectionId?: ID | null;
  parentId?: ID | null;
  priority?: Priority;
  labels?: string[];
  due?: Due | null;
  reminders?: Reminder[];
  /** Insert right after this task instead of at the end of the list. */
  afterTaskId?: ID;
}

function siblingsOf(all: Task[], projectId: ID, sectionId: ID | null, parentId: ID | null): Task[] {
  return all.filter((t) => t.parentId === parentId && (parentId ? true : t.projectId === projectId && t.sectionId === sectionId)).sort(byOrder);
}

export async function addTask(input: NewTask): Promise<Task> {
  return db.transaction('rw', db.tasks, db.labels, async () => {
    const all = await liveTasks();
    let projectId = input.projectId;
    let sectionId = input.sectionId ?? null;
    const parentId = input.parentId ?? null;
    if (parentId) {
      const parent = all.find((t) => t.id === parentId);
      if (parent) {
        projectId = parent.projectId;
        sectionId = parent.sectionId;
      }
    }
    const siblings = siblingsOf(all, projectId, sectionId, parentId);
    let order = keyAfterLast(siblings);
    if (input.afterTaskId) {
      const idx = siblings.findIndex((s) => s.id === input.afterTaskId);
      if (idx >= 0) order = keyBetween(siblings[idx].order, siblings[idx + 1]?.order ?? null);
    }
    const task: Task = {
      ...base(),
      content: input.content,
      description: input.description ?? '',
      projectId,
      sectionId,
      parentId,
      order,
      priority: input.priority ?? 4,
      labels: input.labels ?? [],
      due: input.due ?? null,
      reminders: input.reminders ?? [],
      completed: false,
      completedAt: null,
      collapsed: false,
    };
    await ensureLabels(task.labels);
    await db.tasks.add(task);
    return task;
  });
}

export type TaskPatch = Partial<Omit<Task, keyof Base>>;

export async function updateTask(id: ID, patch: TaskPatch): Promise<Undo> {
  return db.transaction('rw', db.tasks, db.labels, async () => {
    const task = await db.tasks.get(id);
    if (!task) return async () => {};
    const all = await liveTasks();
    const t = now();
    const changes: TaskPatch & { updatedAt: number } = { ...patch, updatedAt: t };
    const snapshots: Task[] = [task];

    const projectChanged = patch.projectId !== undefined && patch.projectId !== task.projectId;
    const sectionChanged = patch.sectionId !== undefined && patch.sectionId !== task.sectionId;
    if (projectChanged || sectionChanged) {
      // A moved sub-task becomes a top-level task in its new place (like Todoist).
      if (patch.parentId === undefined && task.parentId) changes.parentId = null;
      const projectId = patch.projectId ?? task.projectId;
      const sectionId = patch.sectionId !== undefined ? patch.sectionId : task.sectionId;
      if (patch.order === undefined) {
        changes.order = keyAfterLast(siblingsOf(all.filter((x) => x.id !== id), projectId, sectionId, changes.parentId ?? task.parentId));
      }
      for (const d of descendantsOf(id, all)) {
        snapshots.push(d);
        await db.tasks.update(d.id, { projectId, sectionId, updatedAt: t });
      }
    }
    if (patch.labels) await ensureLabels(patch.labels);
    await db.tasks.update(id, changes);
    return restoreTasks(snapshots);
  });
}

export interface CompleteResult {
  undo: Undo;
  /** Set when a recurring task moved to its next date instead of completing. */
  nextDue: Due | null;
}

export async function completeTask(id: ID): Promise<CompleteResult> {
  return db.transaction('rw', db.tasks, db.completions, async () => {
    const task = await db.tasks.get(id);
    if (!task) return { undo: async () => {}, nextDue: null };
    const t = now();
    const all = await liveTasks();
    const descendants = descendantsOf(id, all);
    const snapshots = [task, ...descendants];
    const entry: Completion = { id: uid(), taskId: id, content: task.content, projectId: task.projectId, completedAt: t, recurring: !!task.due?.recurrence, updatedAt: t, deletedAt: null };
    await db.completions.add(entry);
    const undoBase = restoreTasks(snapshots);
    const undo: Undo = async () => {
      await undoBase();
      const u = now();
      await db.completions.update(entry.id, { deletedAt: u, updatedAt: u });
    };

    const next = task.due?.recurrence ? nextOccurrence(task.due, new Date(t)) : null;
    if (next) {
      await db.tasks.update(id, { due: next, updatedAt: t });
      // Sub-tasks start over for the next occurrence.
      for (const d of descendants.filter((d) => d.completed)) {
        await db.tasks.update(d.id, { completed: false, completedAt: null, updatedAt: t });
      }
      return { undo, nextDue: next };
    }

    await db.tasks.update(id, { completed: true, completedAt: t, updatedAt: t });
    for (const d of descendants.filter((d) => !d.completed)) {
      await db.tasks.update(d.id, { completed: true, completedAt: t, updatedAt: t });
    }
    return { undo, nextDue: null };
  });
}

export async function uncompleteTask(id: ID): Promise<void> {
  await db.transaction('rw', db.tasks, db.completions, async () => {
    const t = now();
    // Re-open the task and any completed ancestors so it is visible again.
    let cur = await db.tasks.get(id);
    while (cur) {
      if (cur.completed) await db.tasks.update(cur.id, { completed: false, completedAt: null, updatedAt: t });
      cur = cur.parentId ? await db.tasks.get(cur.parentId) : undefined;
    }
    const entries = (await db.completions.where('taskId').equals(id).toArray()).filter((c) => !c.recurring && !c.deletedAt);
    const latest = entries.sort((a, b) => b.completedAt - a.completedAt)[0];
    if (latest) await db.completions.update(latest.id, { deletedAt: t, updatedAt: t });
  });
}

export async function deleteTask(id: ID): Promise<Undo> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) return async () => {};
    const all = await liveTasks();
    const targets = [task, ...descendantsOf(id, all)];
    const t = now();
    for (const x of targets) await db.tasks.update(x.id, { deletedAt: t, updatedAt: t });
    return restoreTasks(targets);
  });
}

export async function duplicateTask(id: ID): Promise<void> {
  await db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) return;
    const all = await liveTasks();
    const siblings = siblingsOf(all, task.projectId, task.sectionId, task.parentId);
    const idx = siblings.findIndex((s) => s.id === id);
    const idMap = new Map<ID, ID>();
    const copy = (src: Task, parentId: ID | null, order: string): Task => {
      const b = base();
      idMap.set(src.id, b.id);
      return { ...src, ...b, parentId, order, completed: false, completedAt: null };
    };
    const root = copy(task, task.parentId, keyBetween(task.order, siblings[idx + 1]?.order ?? null));
    const rows: Task[] = [root];
    // descendantsOf lists parents before their children, so each parent's new id is already mapped.
    for (const d of descendantsOf(id, all).filter((d) => !d.completed)) {
      rows.push(copy(d, idMap.get(d.parentId!) ?? root.id, d.order));
    }
    await db.tasks.bulkAdd(rows);
  });
}

/** Reschedules several tasks at once (e.g. "Reschedule" on the Overdue group). */
export async function rescheduleTasks(ids: ID[], date: string | null): Promise<Undo> {
  return db.transaction('rw', db.tasks, async () => {
    const tasks = (await db.tasks.bulkGet(ids)).filter((t): t is Task => !!t);
    const t = now();
    for (const task of tasks) {
      const due: Due | null = date ? { date, time: task.due?.time ?? null, recurrence: task.due?.recurrence ?? null } : null;
      await db.tasks.update(task.id, { due, updatedAt: t });
    }
    return restoreTasks(tasks);
  });
}

/**
 * Sets a task's span on the Timeline. `start` null makes it a one-day milestone on `end`;
 * `end` null removes it from the Timeline (clears the due date). Keeps time and repeat rule.
 */
export async function setTaskSpan(id: ID, start: string | null, end: string | null): Promise<Undo> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) return async () => {};
    const due: Due | null = end ? { date: end, time: task.due?.time ?? null, recurrence: task.due?.recurrence ?? null } : null;
    const startDate = end && start && start < end ? start : null;
    await db.tasks.update(id, { due, startDate, updatedAt: now() });
    return restoreTasks([task]);
  });
}

// ── projects & sections ────────────────────────────────────────────────────

export interface ProjectInput {
  name: string;
  color: ColorKey;
  parentId: ID | null;
  isFavorite: boolean;
  view: ProjectView;
}

export async function addProject(input: ProjectInput): Promise<Project> {
  const siblings = alive(await db.projects.toArray()).filter((p) => !p.isInbox && p.parentId === input.parentId);
  const project: Project = { ...base(), ...input, isInbox: false, order: keyAfterLast(siblings) };
  await db.projects.add(project);
  return project;
}

export async function updateProject(id: ID, patch: Partial<Omit<Project, keyof Base | 'isInbox'>>): Promise<void> {
  await db.projects.update(id, { ...patch, updatedAt: now() });
}

/** Sets (or with nulls, clears) a project's planned span on the Timeline. */
export async function setProjectSpan(id: ID, startDate: string | null, endDate: string | null): Promise<Undo> {
  const project = await db.projects.get(id);
  if (!project) return async () => {};
  await db.projects.update(id, { startDate, endDate, updatedAt: now() });
  return async () => {
    await db.projects.update(id, { startDate: project.startDate ?? null, endDate: project.endDate ?? null, updatedAt: now() });
  };
}

export async function deleteProject(id: ID): Promise<void> {
  await db.transaction('rw', db.projects, db.sections, db.tasks, async () => {
    const projects = alive(await db.projects.toArray());
    const ids = new Set([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const p of projects) if (p.parentId && ids.has(p.parentId) && !ids.has(p.id)) (ids.add(p.id), (grew = true));
    }
    const t = now();
    for (const pid of ids) {
      await db.projects.update(pid, { deletedAt: t, updatedAt: t });
      for (const s of await db.sections.where('projectId').equals(pid).toArray()) await db.sections.update(s.id, { deletedAt: t, updatedAt: t });
      for (const task of await db.tasks.where('projectId').equals(pid).toArray()) await db.tasks.update(task.id, { deletedAt: t, updatedAt: t });
    }
  });
}

export async function addSection(projectId: ID, name: string, afterSectionId?: ID | null): Promise<Section> {
  const sections = alive(await db.sections.where('projectId').equals(projectId).toArray()).sort(byOrder);
  let order = keyAfterLast(sections);
  if (afterSectionId !== undefined) {
    const idx = afterSectionId === null ? -1 : sections.findIndex((s) => s.id === afterSectionId);
    order = keyBetween(sections[idx]?.order ?? null, sections[idx + 1]?.order ?? null);
  }
  const section: Section = { ...base(), projectId, name, order, collapsed: false };
  await db.sections.add(section);
  return section;
}

export async function updateSection(id: ID, patch: Partial<Pick<Section, 'name' | 'order' | 'collapsed' | 'color'>>): Promise<void> {
  await db.sections.update(id, { ...patch, updatedAt: now() });
}

/** Sets (or with nulls, clears) a section's planned span on the Timeline. */
export async function setSectionSpan(id: ID, startDate: string | null, endDate: string | null): Promise<Undo> {
  const section = await db.sections.get(id);
  if (!section) return async () => {};
  await db.sections.update(id, { startDate, endDate, updatedAt: now() });
  return async () => {
    await db.sections.update(id, { startDate: section.startDate ?? null, endDate: section.endDate ?? null, updatedAt: now() });
  };
}

export async function deleteSection(id: ID): Promise<void> {
  await db.transaction('rw', db.sections, db.tasks, async () => {
    const t = now();
    await db.sections.update(id, { deletedAt: t, updatedAt: t });
    for (const task of await db.tasks.toArray()) {
      if (task.sectionId === id && !task.deletedAt) await db.tasks.update(task.id, { deletedAt: t, updatedAt: t });
    }
  });
}

// ── filters ────────────────────────────────────────────────────────────────

export async function addFilter(input: Pick<Filter, 'name' | 'query' | 'color' | 'isFavorite'>): Promise<Filter> {
  const existing = alive(await db.filters.toArray());
  const filter: Filter = { ...base(), ...input, order: keyAfterLast(existing) };
  await db.filters.add(filter);
  return filter;
}

export async function updateFilter(id: ID, patch: Partial<Pick<Filter, 'name' | 'query' | 'color' | 'isFavorite' | 'order'>>): Promise<void> {
  await db.filters.update(id, { ...patch, updatedAt: now() });
}

export async function deleteFilter(id: ID): Promise<void> {
  const t = now();
  await db.filters.update(id, { deletedAt: t, updatedAt: t });
}

// ── comments ───────────────────────────────────────────────────────────────

export async function addComment(taskId: ID, content: string): Promise<void> {
  const comment: Comment = { ...base(), taskId, content };
  await db.comments.add(comment);
}

export async function updateComment(id: ID, content: string): Promise<void> {
  await db.comments.update(id, { content, updatedAt: now() });
}

export async function deleteComment(id: ID): Promise<void> {
  const t = now();
  await db.comments.update(id, { deletedAt: t, updatedAt: t });
}
