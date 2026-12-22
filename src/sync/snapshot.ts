import { ALL_TABLES, type TableName } from '../data/db';

/**
 * The whole task list as stored in the Google account, and the rules for merging two copies.
 * Every record carries `updatedAt` (deletions are kept as `deletedAt` tombstones), so merging is
 * "newest version of each record wins" — safe to repeat, and every device ends up the same.
 */

export type Row = { id: string; updatedAt?: number; completedAt?: number; deletedAt?: number | null; createdAt?: number } & Record<string, unknown>;

export interface SyncMeta {
  /** The "Doable" calendar in the user's Google Calendar, shared by all their devices. */
  calendarId: string | null;
  updatedAt: number;
}

export interface Snapshot {
  format: 'doable-sync';
  version: 1;
  meta: SyncMeta;
  tables: Record<TableName, Row[]>;
}

export type TableRows = Partial<Record<TableName, Row[]>>;

export function emptySnapshot(): Snapshot {
  return {
    format: 'doable-sync',
    version: 1,
    meta: { calendarId: null, updatedAt: 0 },
    tables: Object.fromEntries(ALL_TABLES.map((t) => [t, []])) as unknown as Record<TableName, Row[]>,
  };
}

export function parseSnapshot(text: string): Snapshot {
  const parsed = JSON.parse(text) as Partial<Snapshot>;
  if (parsed.format !== 'doable-sync' || !parsed.tables) throw new Error('The file in Google Drive is not a Doable sync file');
  const snap = emptySnapshot();
  snap.meta = { calendarId: parsed.meta?.calendarId ?? null, updatedAt: parsed.meta?.updatedAt ?? 0 };
  for (const t of ALL_TABLES) snap.tables[t] = Array.isArray(parsed.tables[t]) ? parsed.tables[t] : [];
  return snap;
}

/** Version stamp of a record. Old completion entries have no updatedAt. */
export const stamp = (r: Row): number => r.updatedAt ?? r.completedAt ?? 0;

/** Records from `remote` that are new or newer than the local copy. */
export function remoteChanges(local: Snapshot, remote: Snapshot): TableRows {
  const out: TableRows = {};
  for (const t of ALL_TABLES) {
    const mine = new Map(local.tables[t].map((r) => [r.id, r]));
    const newer = remote.tables[t].filter((r) => {
      const l = mine.get(r.id);
      return !l || stamp(r) > stamp(l);
    });
    if (newer.length) out[t] = newer;
  }
  return out;
}

export function mergeMeta(local: SyncMeta, remote: SyncMeta): SyncMeta {
  return remote.updatedAt > local.updatedAt ? remote : local;
}

/** What the Google copy contains (id → version), to tell whether this device has anything to upload. */
export interface Baseline {
  tables: Record<TableName, Map<string, number>>;
  metaUpdatedAt: number;
}

export function baselineOf(s: Snapshot): Baseline {
  return {
    tables: Object.fromEntries(ALL_TABLES.map((t) => [t, new Map(s.tables[t].map((r) => [r.id, stamp(r)]))])) as Record<TableName, Map<string, number>>,
    metaUpdatedAt: s.meta.updatedAt,
  };
}

export function differsFrom(local: Snapshot, base: Baseline): boolean {
  if (local.meta.updatedAt !== base.metaUpdatedAt) return true;
  for (const t of ALL_TABLES) {
    if (local.tables[t].length !== base.tables[t].size) return true;
    for (const r of local.tables[t]) if (base.tables[t].get(r.id) !== stamp(r)) return true;
  }
  return false;
}

const byAge = (a: Row, b: Row) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : 1);

/**
 * Each device creates its own Inbox and may create the same label independently. After merging,
 * duplicates are folded into the oldest one. Every device applies the same rule, so they agree.
 */
export function duplicateFixes(s: Snapshot, now: number): TableRows {
  const fixes: TableRows = {};
  const put = (t: TableName, r: Row) => (fixes[t] ??= []).push(r);

  const inboxes = s.tables.projects.filter((p) => p.isInbox && !p.deletedAt).sort(byAge);
  if (inboxes.length > 1) {
    const keep = inboxes[0].id;
    const drop = new Set(inboxes.slice(1).map((p) => p.id));
    for (const p of inboxes.slice(1)) put('projects', { ...p, deletedAt: now, updatedAt: now });
    for (const t of s.tables.tasks) if (drop.has(t.projectId as string)) put('tasks', { ...t, projectId: keep, updatedAt: now });
    for (const sec of s.tables.sections) if (drop.has(sec.projectId as string)) put('sections', { ...sec, projectId: keep, updatedAt: now });
  }

  const labelsByName = new Map<string, Row[]>();
  for (const l of s.tables.labels) {
    if (l.deletedAt) continue;
    const key = String(l.name).toLowerCase();
    labelsByName.set(key, [...(labelsByName.get(key) ?? []), l]);
  }
  for (const group of labelsByName.values()) {
    if (group.length < 2) continue;
    // Tasks refer to labels by name, so the duplicates can simply be retired.
    for (const l of group.sort(byAge).slice(1)) put('labels', { ...l, deletedAt: now, updatedAt: now });
  }
  return fixes;
}
