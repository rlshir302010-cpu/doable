import { ALL_TABLES, db } from './db';

export const BACKUP_FORMAT = 'doable-backup';

export async function exportAll(): Promise<string> {
  const data: Record<string, unknown[]> = {};
  for (const name of ALL_TABLES) data[name] = await db.table(name).toArray();
  return JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: new Date().toISOString(), data });
}

/** Replaces everything with the contents of a backup file. Throws if the file isn't a Doable backup. */
export async function importAll(json: string): Promise<void> {
  let parsed: { format?: string; data?: Record<string, unknown[]> };
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  if (parsed.format !== BACKUP_FORMAT || !parsed.data) throw new Error('This file is not a Doable backup.');
  const data = parsed.data;
  await db.transaction('rw', ALL_TABLES.map((n) => db.table(n)), async () => {
    for (const name of ALL_TABLES) {
      await db.table(name).clear();
      if (Array.isArray(data[name])) await db.table(name).bulkAdd(data[name]);
    }
  });
}
