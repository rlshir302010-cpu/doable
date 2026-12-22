import { create } from 'zustand';
import { ALL_TABLES, db, type TableName } from '../data/db';
import { onLocalChange, runAsRemote, watchLocalChanges } from './changes';

/**
 * Claude edition: every record (task, project, section, …) is one document in the viewer's
 * private part of the artifact's database (data/users/<id>/<table>--<rowId>). The page keeps a
 * working copy in memory; local edits are written up within half a second, and edits from the
 * viewer's other devices arrive live. Newest updatedAt wins, as in the Google sync.
 */

/* Minimal shape of the platform's db API that this file uses. */
interface DocSnap {
  id: string;
  data(): unknown;
}
interface QuerySnap {
  docs: DocSnap[];
  metadata?: { fromCache?: boolean };
}
interface CloudDb {
  collection(path: string): { onSnapshot(next: (s: QuerySnap) => void, error?: (e: unknown) => void): () => void };
  doc(path: string): { set(data: unknown): Promise<void>; delete(): Promise<void> };
}
interface ClaudeGlobal {
  use(name: string): Promise<unknown>;
}

export type CloudState = 'connecting' | 'ready' | 'unavailable' | 'error';

export const useCloud = create<{ state: CloudState; saving: boolean; error: string | null }>(() => ({ state: 'connecting', saving: false, error: null }));

const SEP = '--';
const PUSH_DELAY_MS = 400;

let cloud: CloudDb | null = null;
let base = '';
/** JSON of each document as last read from or written to the cloud. */
const known = new Map<string, string>();
/** Document ids in the last full (not cached) snapshot, to notice deletions from other devices. */
let lastIds: Set<string> | null = null;
let loaded = false;

const docId = (table: TableName, rowId: string) => `${table}${SEP}${rowId}`;
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

interface RowDoc {
  t: TableName;
  row: { id: string; updatedAt?: number };
}

async function applyRemote(snap: QuerySnap) {
  const full = !snap.metadata?.fromCache;
  const ids = new Set<string>();
  const puts = new Map<TableName, RowDoc['row'][]>();
  for (const d of snap.docs) {
    ids.add(d.id);
    const doc = d.data() as RowDoc | undefined;
    if (!doc?.t || !doc.row || !(ALL_TABLES as readonly string[]).includes(doc.t)) continue;
    const json = JSON.stringify(doc.row);
    if (known.get(d.id) === json) continue;
    const local = (await db.table(doc.t).get(doc.row.id)) as RowDoc['row'] | undefined;
    known.set(d.id, json);
    // A newer local edit not yet saved wins; it is written up next.
    if (local && (local.updatedAt ?? 0) > (doc.row.updatedAt ?? 0)) continue;
    const list = puts.get(doc.t) ?? [];
    list.push(plain(doc.row));
    puts.set(doc.t, list);
  }
  const removed: { table: TableName; id: string }[] = [];
  if (full && lastIds) {
    for (const id of lastIds) {
      if (ids.has(id)) continue;
      const [table, rowId] = id.split(SEP) as [TableName, string];
      known.delete(id);
      if ((ALL_TABLES as readonly string[]).includes(table)) removed.push({ table, id: rowId });
    }
  }
  if (full) lastIds = ids;
  if (!puts.size && !removed.length) return;
  await runAsRemote(() =>
    db.transaction('rw', ALL_TABLES.map((t) => db.table(t)), async () => {
      for (const [t, rows] of puts) await db.table(t).bulkPut(rows);
      for (const r of removed) await db.table(r.table).delete(r.id);
    }),
  );
}

let pushing: Promise<void> | null = null;
let pushAgain = false;

/** Writes every record that differs from the cloud copy, and deletes documents of removed records. */
function push(): Promise<void> {
  if (!cloud || !loaded) return Promise.resolve();
  if (pushing) {
    pushAgain = true;
    return pushing;
  }
  pushing = (async () => {
    useCloud.setState({ saving: true });
    try {
      const seen = new Set<string>();
      for (const t of ALL_TABLES) {
        for (const row of (await db.table(t).toArray()) as RowDoc['row'][]) {
          const id = docId(t, row.id);
          seen.add(id);
          const json = JSON.stringify(row);
          if (known.get(id) === json) continue;
          await cloud!.doc(`${base}/${id}`).set({ t, row: plain(row) });
          known.set(id, json);
        }
      }
      for (const id of [...known.keys()]) {
        if (seen.has(id)) continue;
        await cloud!.doc(`${base}/${id}`).delete();
        known.delete(id);
      }
      useCloud.setState({ error: null });
    } catch (err) {
      useCloud.setState({ error: `Couldn’t save to your account: ${err instanceof Error ? err.message : String(err)}. Retrying…` });
      setTimeout(() => void push(), 5000);
    } finally {
      useCloud.setState({ saving: false });
    }
  })().finally(() => {
    pushing = null;
    if (pushAgain) {
      pushAgain = false;
      void push();
    }
  });
  return pushing;
}

/**
 * Connects to the viewer's saved records and resolves once they are in the local copy:
 * 'loaded' (there were records), 'empty' (a confirmed empty account) or 'unavailable'
 * (not signed in, or this view can't use the database). Keeps listening afterwards.
 */
export async function startCloud(): Promise<'loaded' | 'empty' | 'unavailable'> {
  const claude = (window as unknown as { claude?: ClaudeGlobal }).claude;
  if (!claude?.use) return markUnavailable();
  const [cdb, user] = (await Promise.all([claude.use('db'), claude.use('user')])) as [CloudDb | null, { id(): Promise<string> } | null];
  if (!cdb || !user) return markUnavailable();
  const id = await user.id();
  cloud = cdb;
  base = `data/users/${id}`;
  watchLocalChanges(db);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onLocalChange(() => {
    clearTimeout(timer);
    timer = setTimeout(() => void push(), PUSH_DELAY_MS);
  });
  // Save before the tab closes, if an edit is still waiting.
  addEventListener('pagehide', () => void push());

  return new Promise((resolve) => {
    let first = true;
    cdb.collection(base).onSnapshot(
      (snap) => {
        void applyRemote(snap).then(() => {
          if (!first || snap.metadata?.fromCache) return;
          first = false;
          loaded = true;
          useCloud.setState({ state: 'ready', error: null });
          resolve(snap.docs.length ? 'loaded' : 'empty');
        });
      },
      (err) => {
        useCloud.setState({ state: loaded ? 'ready' : 'error', error: `Lost the connection to your saved tasks (${err instanceof Error ? err.message : String(err)}). Reload the page.` });
      },
    );
  });
}

/** Saves whatever is in the local copy now (used after creating the first records). */
export const saveNow = () => push();

function markUnavailable(): 'unavailable' {
  useCloud.setState({ state: 'unavailable' });
  return 'unavailable';
}
