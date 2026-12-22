import { ALL_TABLES, type DoableDB } from '../data/db';

/**
 * Tells the sync service when the user changed something, so it can upload soon instead of
 * waiting for the next periodic sync. Writes made by the sync itself are not reported.
 */

const listeners = new Set<() => void>();
let applyingRemote = 0;
const watched = new WeakSet<DoableDB>();

export function onLocalChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function notify() {
  if (applyingRemote === 0) for (const cb of listeners) cb();
}

export function watchLocalChanges(db: DoableDB) {
  if (watched.has(db)) return;
  watched.add(db);
  for (const name of ALL_TABLES) {
    const table = db.table(name);
    table.hook('creating', notify);
    table.hook('updating', notify);
    table.hook('deleting', notify);
  }
}

/** Runs writes that came from Google without reporting them as local changes. */
export async function runAsRemote<T>(fn: () => Promise<T>): Promise<T> {
  applyingRemote++;
  try {
    return await fn();
  } finally {
    applyingRemote--;
  }
}
