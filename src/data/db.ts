import Dexie, { type EntityTable } from 'dexie';
import { IDBKeyRange as MemKeyRange, indexedDB as memIndexedDB } from 'fake-indexeddb';
import { isArtifact } from '../platform';
import type { Comment, Completion, Filter, Label, Project, Section, Task } from '../domain/types';

/** Link between a task and its Google Calendar event, kept per device. */
export interface CalendarLink {
  eventId: string;
  taskId: string;
  /** etag of the event as last written or read by this device (to recognise our own writes). */
  etag: string;
  /** Hash of the event body this device last pushed (to skip unchanged tasks). */
  hash: string;
}

export interface SyncStateRow {
  key: string;
  value: unknown;
}

export class DoableDB extends Dexie {
  projects!: EntityTable<Project, 'id'>;
  sections!: EntityTable<Section, 'id'>;
  tasks!: EntityTable<Task, 'id'>;
  labels!: EntityTable<Label, 'id'>;
  filters!: EntityTable<Filter, 'id'>;
  comments!: EntityTable<Comment, 'id'>;
  completions!: EntityTable<Completion, 'id'>;
  /** Device-local sync bookkeeping (not synced itself). */
  syncState!: EntityTable<SyncStateRow, 'key'>;
  calendarLinks!: EntityTable<CalendarLink, 'eventId'>;

  constructor(name = 'doable') {
    // The Claude edition keeps its working copy in memory; the saved copy is in Claude's database.
    super(name, isArtifact ? { indexedDB: memIndexedDB, IDBKeyRange: MemKeyRange } : undefined);
    this.version(1).stores({
      projects: 'id',
      sections: 'id, projectId',
      tasks: 'id, projectId, parentId',
      labels: 'id, name',
      filters: 'id',
      comments: 'id, taskId',
      completions: 'id, taskId, completedAt',
    });
    this.version(2).stores({
      syncState: 'key',
      calendarLinks: 'eventId, taskId',
    });
  }
}

export const db = new DoableDB();

/** The user's data: exported in backups and synced to the Google account. */
export const ALL_TABLES = ['projects', 'sections', 'tasks', 'labels', 'filters', 'comments', 'completions'] as const;
export type TableName = (typeof ALL_TABLES)[number];
