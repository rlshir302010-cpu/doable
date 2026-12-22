import { ALL_TABLES, type DoableDB } from '../data/db';
import { runAsRemote } from './changes';
import { call, GOOGLE_API, withQuery, type GoogleApi } from './googleApi';
import { baselineOf, differsFrom, duplicateFixes, emptySnapshot, mergeMeta, parseSnapshot, remoteChanges, type Baseline, type Row, type Snapshot, type SyncMeta, type TableRows } from './snapshot';

/**
 * Keeps the task list in sync with a single JSON file in the Google Drive "app data" folder —
 * a private area only Doable can see (it doesn't show up in the user's Drive).
 */

const FILE_NAME = 'doable-data.json';
const META_KEY = 'meta';
const LINKED_KEY = 'accountLinked';

interface DriveFile {
  id: string;
  version: string;
}

/** Thrown when this device has never synced but the account already has tasks: the user must choose. */
export class FirstSyncChoiceNeeded extends Error {
  constructor() {
    super('This Google account already has Doable tasks');
  }
}

export type FirstSyncChoice = 'replace' | 'merge';

export async function readMeta(db: DoableDB): Promise<SyncMeta> {
  return ((await db.syncState.get(META_KEY))?.value as SyncMeta | undefined) ?? { calendarId: null, updatedAt: 0 };
}

/** Records the shared calendar id; it travels to the user's other devices with the next sync. */
export async function setCalendarId(db: DoableDB, calendarId: string | null, now = Date.now()): Promise<void> {
  await db.syncState.put({ key: META_KEY, value: { calendarId, updatedAt: now } satisfies SyncMeta });
}

export async function readLocalSnapshot(db: DoableDB): Promise<Snapshot> {
  const snap = emptySnapshot();
  for (const t of ALL_TABLES) snap.tables[t] = (await db.table(t).toArray()) as Row[];
  snap.meta = await readMeta(db);
  return snap;
}

async function writeRows(db: DoableDB, rows: TableRows, meta?: SyncMeta) {
  await runAsRemote(() =>
    db.transaction('rw', [...ALL_TABLES.map((t) => db.table(t)), db.syncState], async () => {
      for (const [t, list] of Object.entries(rows)) if (list?.length) await db.table(t).bulkPut(list);
      if (meta) await db.syncState.put({ key: META_KEY, value: meta });
    }),
  );
}

export class AccountSync {
  private file: DriveFile | null = null;
  /** What the Drive copy contained at the last download/upload. */
  private baseline: Baseline | null = null;
  private readonly db: DoableDB;
  private readonly api: GoogleApi;
  private readonly now: () => number;

  constructor(db: DoableDB, api: GoogleApi, now: () => number = Date.now) {
    this.db = db;
    this.api = api;
    this.now = now;
  }

  /** Forget cached state (after signing out or switching accounts). */
  reset() {
    this.file = null;
    this.baseline = null;
  }

  async sync(choice?: FirstSyncChoice): Promise<{ downloaded: boolean; uploaded: boolean }> {
    let downloaded = false;
    let uploaded = false;
    const remoteFile = await this.findFile();
    const linked = !!(await this.db.syncState.get(LINKED_KEY))?.value;

    if (!remoteFile) {
      // First device on this account: upload everything.
      const local = await readLocalSnapshot(this.db);
      this.file = await this.create(local);
      this.baseline = baselineOf(local);
      await this.db.syncState.put({ key: LINKED_KEY, value: true });
      return { downloaded, uploaded: true };
    }

    let remote: Snapshot | null = null;
    if (!linked) {
      remote = parseSnapshot(await this.download(remoteFile.id));
      if (!choice) {
        // Same task list as the account's (e.g. signed out and back in): just merge, no question.
        const mine = new Set((await this.db.projects.toArray()).map((p) => p.id));
        if (!remote.tables.projects.some((p) => mine.has(p.id))) throw new FirstSyncChoiceNeeded();
        choice = 'merge';
      }
      if (choice === 'replace') {
        await this.replaceLocal(remoteFile, remote);
        await this.db.syncState.put({ key: LINKED_KEY, value: true });
        return { downloaded: true, uploaded: false };
      }
    }

    if (!this.baseline || this.file?.version !== remoteFile.version || remote) {
      remote ??= parseSnapshot(await this.download(remoteFile.id));
      const local = await readLocalSnapshot(this.db);
      const meta = mergeMeta(local.meta, remote.meta);
      await writeRows(this.db, remoteChanges(local, remote), meta === local.meta ? undefined : meta);
      this.baseline = baselineOf(remote);
      downloaded = true;
    }
    this.file = remoteFile;

    let local = await readLocalSnapshot(this.db);
    const fixes = duplicateFixes(local, this.now());
    if (Object.keys(fixes).length) {
      await writeRows(this.db, fixes);
      local = await readLocalSnapshot(this.db);
    }
    if (differsFrom(local, this.baseline!)) {
      this.file = await this.upload(remoteFile.id, local);
      this.baseline = baselineOf(local);
      uploaded = true;
    }
    if (!linked) await this.db.syncState.put({ key: LINKED_KEY, value: true });
    return { downloaded, uploaded };
  }

  /** Called on sign-out: the next account this device signs in to is treated as new. */
  static async unlink(db: DoableDB) {
    await db.syncState.delete(LINKED_KEY);
  }

  private async replaceLocal(file: DriveFile, remote: Snapshot) {
    await runAsRemote(() =>
      this.db.transaction('rw', [...ALL_TABLES.map((t) => this.db.table(t)), this.db.syncState], async () => {
        for (const t of ALL_TABLES) {
          await this.db.table(t).clear();
          await this.db.table(t).bulkAdd(remote.tables[t]);
        }
        await this.db.syncState.put({ key: META_KEY, value: remote.meta });
      }),
    );
    this.file = file;
    this.baseline = baselineOf(remote);
  }

  private async findFile(): Promise<DriveFile | null> {
    if (this.file) {
      const r = await call<DriveFile & { trashed?: boolean }>(this.api, 'GET', withQuery(`${GOOGLE_API}/drive/v3/files/${this.file.id}`, { fields: 'id,version,trashed' }), { allow: [404] });
      if (r.status !== 404 && !r.data.trashed) return { id: r.data.id, version: r.data.version };
      this.reset();
    }
    const r = await call<{ files: DriveFile[] }>(
      this.api,
      'GET',
      withQuery(`${GOOGLE_API}/drive/v3/files`, {
        spaces: 'appDataFolder',
        q: `name = '${FILE_NAME}' and trashed = false`,
        fields: 'files(id,version)',
        // If two devices ever created the file at the same moment, all of them pick the oldest.
        orderBy: 'createdTime',
        pageSize: 10,
      }),
    );
    return r.data.files?.[0] ?? null;
  }

  private async download(id: string): Promise<string> {
    return (await call(this.api, 'GET', withQuery(`${GOOGLE_API}/drive/v3/files/${id}`, { alt: 'media' }))).text;
  }

  private async create(snapshot: Snapshot): Promise<DriveFile> {
    const boundary = `doable-${Math.random().toString(36).slice(2)}`;
    const metadata = { name: FILE_NAME, parents: ['appDataFolder'], mimeType: 'application/json' };
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(snapshot)}\r\n--${boundary}--`;
    const r = await call<DriveFile>(this.api, 'POST', withQuery(`${GOOGLE_API}/upload/drive/v3/files`, { uploadType: 'multipart', fields: 'id,version' }), {
      rawBody: body,
      contentType: `multipart/related; boundary=${boundary}`,
    });
    return r.data;
  }

  private async upload(id: string, snapshot: Snapshot): Promise<DriveFile> {
    const r = await call<DriveFile>(this.api, 'PATCH', withQuery(`${GOOGLE_API}/upload/drive/v3/files/${id}`, { uploadType: 'media', fields: 'id,version' }), {
      rawBody: JSON.stringify(snapshot),
      contentType: 'application/json',
    });
    return r.data;
  }
}
