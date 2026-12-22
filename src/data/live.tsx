import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { byOrder } from '../domain/ordering';
import type { Comment, Completion, Filter, ID, Label, Project, Section, Task } from '../domain/types';
import { db } from './db';

export interface AppData {
  projects: Project[];
  sections: Section[];
  /** All non-deleted tasks, including completed ones. */
  tasks: Task[];
  labels: Label[];
  filters: Filter[];
  comments: Comment[];
  completions: Completion[];
  inbox: Project;
  projectsById: Map<ID, Project>;
  sectionsById: Map<ID, Section>;
  tasksById: Map<ID, Task>;
  commentCounts: Map<ID, number>;
}

const DataContext = createContext<AppData | null>(null);

const alive = <T extends { deletedAt: number | null }>(rows: T[]) => rows.filter((r) => !r.deletedAt);

/** Loads everything once and keeps it live: any write anywhere re-renders the views that use it. */
export function DataProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const raw = useLiveQuery(async () => {
    const [projects, sections, tasks, labels, filters, comments, completions] = await Promise.all([
      db.projects.toArray(),
      db.sections.toArray(),
      db.tasks.toArray(),
      db.labels.toArray(),
      db.filters.toArray(),
      db.comments.toArray(),
      db.completions.toArray(),
    ]);
    return { projects, sections, tasks, labels, filters, comments, completions };
  }, []);

  const value = useMemo<AppData | null>(() => {
    if (!raw) return null;
    const projects = alive(raw.projects).sort(byOrder);
    const inbox = projects.find((p) => p.isInbox);
    if (!inbox) return null;
    const sections = alive(raw.sections).sort(byOrder);
    const tasks = alive(raw.tasks);
    const comments = alive(raw.comments).sort((a, b) => a.createdAt - b.createdAt);
    const commentCounts = new Map<ID, number>();
    for (const c of comments) commentCounts.set(c.taskId, (commentCounts.get(c.taskId) ?? 0) + 1);
    return {
      projects,
      sections,
      tasks,
      labels: alive(raw.labels).sort(byOrder),
      filters: alive(raw.filters).sort(byOrder),
      comments,
      completions: raw.completions.filter((c) => !c.deletedAt),
      inbox,
      projectsById: new Map(projects.map((p) => [p.id, p])),
      sectionsById: new Map(sections.map((s) => [s.id, s])),
      tasksById: new Map(tasks.map((t) => [t.id, t])),
      commentCounts,
    };
  }, [raw]);

  if (!value) return <>{fallback}</>;
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData(): AppData {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used inside <DataProvider>');
  return ctx;
}
