import { baselineOf, differsFrom, duplicateFixes, emptySnapshot, mergeMeta, parseSnapshot, remoteChanges, type Row } from './snapshot';

const task = (id: string, updatedAt: number, extra: Partial<Row> = {}): Row => ({ id, updatedAt, createdAt: 1, content: id, projectId: 'inbox', deletedAt: null, ...extra });

describe('snapshot merge', () => {
  it('takes remote records that are new or newer, keeps local ones that are newer', () => {
    const local = emptySnapshot();
    const remote = emptySnapshot();
    local.tables.tasks = [task('a', 5), task('b', 9)];
    remote.tables.tasks = [task('a', 7, { content: 'a2' }), task('b', 8), task('c', 1)];
    const changes = remoteChanges(local, remote);
    expect(changes.tasks?.map((r) => r.id).sort()).toEqual(['a', 'c']);
  });

  it('propagates deletions as newer tombstones', () => {
    const local = emptySnapshot();
    const remote = emptySnapshot();
    local.tables.tasks = [task('a', 5)];
    remote.tables.tasks = [task('a', 6, { deletedAt: 6 })];
    expect(remoteChanges(local, remote).tasks?.[0].deletedAt).toBe(6);
  });

  it('uses completedAt as the version of old completion entries', () => {
    const local = emptySnapshot();
    const remote = emptySnapshot();
    remote.tables.completions = [{ id: 'c1', completedAt: 3 }];
    local.tables.completions = [{ id: 'c1', completedAt: 3, updatedAt: 10, deletedAt: 10 }];
    expect(remoteChanges(local, remote).completions).toBeUndefined();
  });

  it('keeps the newer calendar setting', () => {
    expect(mergeMeta({ calendarId: 'x', updatedAt: 5 }, { calendarId: 'y', updatedAt: 3 }).calendarId).toBe('x');
    expect(mergeMeta({ calendarId: null, updatedAt: 0 }, { calendarId: 'y', updatedAt: 3 }).calendarId).toBe('y');
  });

  it('detects whether this device has something to upload', () => {
    const s = emptySnapshot();
    s.tables.tasks = [task('a', 5)];
    const base = baselineOf(s);
    expect(differsFrom(s, base)).toBe(false);
    s.tables.tasks = [task('a', 6)];
    expect(differsFrom(s, base)).toBe(true);
    s.tables.tasks = [task('a', 5), task('b', 1)];
    expect(differsFrom(s, base)).toBe(true);
  });

  it('round-trips through JSON', () => {
    const s = emptySnapshot();
    s.tables.labels = [{ id: 'l', name: 'x', updatedAt: 1 }];
    s.meta = { calendarId: 'cal', updatedAt: 2 };
    expect(parseSnapshot(JSON.stringify(s))).toEqual(s);
    expect(() => parseSnapshot('{"hello":1}')).toThrow();
  });
});

describe('duplicate fixes', () => {
  it('folds a second Inbox (and its tasks) into the oldest Inbox', () => {
    const s = emptySnapshot();
    s.tables.projects = [
      { id: 'inboxB', isInbox: true, createdAt: 20, updatedAt: 20, deletedAt: null },
      { id: 'inboxA', isInbox: true, createdAt: 10, updatedAt: 10, deletedAt: null },
    ];
    s.tables.tasks = [task('t1', 5, { projectId: 'inboxB' }), task('t2', 5, { projectId: 'inboxA' })];
    const fixes = duplicateFixes(s, 99);
    expect(fixes.projects).toEqual([expect.objectContaining({ id: 'inboxB', deletedAt: 99 })]);
    expect(fixes.tasks).toEqual([expect.objectContaining({ id: 't1', projectId: 'inboxA', updatedAt: 99 })]);
  });

  it('retires labels with the same name', () => {
    const s = emptySnapshot();
    s.tables.labels = [
      { id: 'l2', name: 'Errand', createdAt: 2, updatedAt: 2, deletedAt: null },
      { id: 'l1', name: 'errand', createdAt: 1, updatedAt: 1, deletedAt: null },
    ];
    expect(duplicateFixes(s, 50).labels).toEqual([expect.objectContaining({ id: 'l2', deletedAt: 50 })]);
  });

  it('does nothing when there are no duplicates', () => {
    const s = emptySnapshot();
    s.tables.projects = [{ id: 'inbox', isInbox: true, createdAt: 1, updatedAt: 1, deletedAt: null }];
    expect(duplicateFixes(s, 5)).toEqual({});
  });
});
