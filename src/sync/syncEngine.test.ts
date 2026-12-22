import 'fake-indexeddb/auto';
import { DoableDB } from '../data/db';
import type { Due, Project, Task } from '../domain/types';
import { AccountSync, FirstSyncChoiceNeeded, readMeta } from './accountSync';
import { eventIdForTask } from './calendarMapping';
import { CalendarSync } from './calendarSync';
import { FakeGoogle } from './testing/fakeGoogle';

const TZ = 'UTC';
let dbSeq = 0;
const tick = () => new Promise((r) => setTimeout(r, 3));

function project(overrides: Partial<Project>): Project {
  const now = Date.now();
  return { id: crypto.randomUUID(), createdAt: now, updatedAt: now, deletedAt: null, name: 'Inbox', color: 'charcoal', parentId: null, order: 'a0', isInbox: true, isFavorite: false, view: 'list', ...overrides };
}

function makeTask(overrides: Partial<Task>): Task {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    content: 'Task',
    description: '',
    projectId: '',
    sectionId: null,
    parentId: null,
    order: 'a0',
    priority: 4,
    labels: [],
    due: null,
    reminders: [],
    completed: false,
    completedAt: null,
    collapsed: false,
    ...overrides,
  };
}

const on = (date: string, time: string | null = null): Due => ({ date, time, recurrence: null });

/** One "device": its own database plus sync engines talking to the shared fake Google. */
async function device(google: FakeGoogle) {
  const db = new DoableDB(`device-${++dbSeq}`);
  const inbox = project({});
  await db.projects.add(inbox);
  const account = new AccountSync(db, google);
  const calendar = new CalendarSync(db, google, TZ);
  const add = async (overrides: Partial<Task>) => {
    const t = makeTask({ projectId: inbox.id, ...overrides });
    await db.tasks.add(t);
    return t;
  };
  const edit = async (id: string, patch: Partial<Task>) => {
    await tick();
    await db.tasks.update(id, { ...patch, updatedAt: Date.now() });
  };
  const live = async () => (await db.tasks.toArray()).filter((t) => !t.deletedAt);
  return { db, inbox, account, calendar, add, edit, live };
}

describe('account sync', () => {
  it('uploads from the first device and asks the second device how to combine', async () => {
    const google = new FakeGoogle();
    const a = await device(google);
    await a.add({ content: 'From A' });
    expect(await a.account.sync()).toEqual({ downloaded: false, uploaded: true });
    expect(google.driveSnapshot()?.tables.tasks).toHaveLength(1);

    const b = await device(google);
    await b.add({ content: 'From B' });
    await expect(b.account.sync()).rejects.toBeInstanceOf(FirstSyncChoiceNeeded);

    await b.account.sync('replace');
    expect((await b.live()).map((t) => t.content)).toEqual(['From A']);
    expect((await b.db.projects.toArray()).map((p) => p.id)).toEqual([a.inbox.id]);
  });

  it('merges both devices when asked, folding the two Inboxes into one', async () => {
    const google = new FakeGoogle();
    const a = await device(google);
    await a.add({ content: 'From A' });
    await a.account.sync();
    await tick();
    const b = await device(google);
    await b.add({ content: 'From B' });
    await b.account.sync('merge');
    await a.account.sync();

    for (const d of [a, b]) {
      const inboxes = (await d.db.projects.toArray()).filter((p) => p.isInbox && !p.deletedAt);
      expect(inboxes.map((p) => p.id)).toEqual([a.inbox.id]);
      const tasks = await d.live();
      expect(tasks.map((t) => t.content).sort()).toEqual(['From A', 'From B']);
      expect(new Set(tasks.map((t) => t.projectId))).toEqual(new Set([a.inbox.id]));
    }
  });

  it('keeps edits made on both devices and propagates deletions', async () => {
    const google = new FakeGoogle();
    const a = await device(google);
    const t1 = await a.add({ content: 'one' });
    const t2 = await a.add({ content: 'two' });
    const t3 = await a.add({ content: 'three' });
    await a.account.sync();
    const b = await device(google);
    await b.account.sync('replace');

    await a.edit(t1.id, { content: 'one (edited on A)' });
    await b.edit(t2.id, { content: 'two (edited on B)' });
    await b.edit(t3.id, { deletedAt: Date.now() });
    await a.account.sync();
    await b.account.sync();
    await a.account.sync();

    for (const d of [a, b]) {
      expect((await d.live()).map((t) => t.content).sort()).toEqual(['one (edited on A)', 'two (edited on B)']);
    }
  });

  it('resolves a conflict on the same task by keeping the newer edit', async () => {
    const google = new FakeGoogle();
    const a = await device(google);
    const t = await a.add({ content: 'original' });
    await a.account.sync();
    const b = await device(google);
    await b.account.sync('replace');

    await a.edit(t.id, { content: 'older edit' });
    await b.edit(t.id, { content: 'newer edit' });
    await a.account.sync();
    await b.account.sync();
    await a.account.sync();
    expect((await a.db.tasks.get(t.id))?.content).toBe('newer edit');
    expect((await b.db.tasks.get(t.id))?.content).toBe('newer edit');
  });

  it('merges without asking when signing back in to the same account', async () => {
    const google = new FakeGoogle();
    const a = await device(google);
    await a.add({ content: 'mine' });
    await a.account.sync();
    await AccountSync.unlink(a.db); // signed out
    await a.add({ content: 'added while signed out' });
    const fresh = new AccountSync(a.db, google);
    await expect(fresh.sync()).resolves.toMatchObject({ uploaded: true });
    expect(google.driveSnapshot()?.tables.tasks).toHaveLength(2);
  });

  it('does not upload when nothing changed', async () => {
    const google = new FakeGoogle();
    const a = await device(google);
    await a.add({ content: 'x' });
    await a.account.sync();
    google.log.length = 0;
    expect(await a.account.sync()).toEqual({ downloaded: false, uploaded: false });
    expect(google.log.some((l) => l.startsWith('PATCH'))).toBe(false);
  });
});

describe('calendar sync', () => {
  it('creates a "Doable" calendar with an event per dated task', async () => {
    const google = new FakeGoogle();
    const a = await device(google);
    await a.add({ content: 'Pay rent', due: on('2026-10-01'), priority: 1 });
    await a.add({ content: 'Call mom', due: on('2026-10-02', '17:00') });
    await a.add({ content: 'Someday' });
    await a.add({ content: 'Done already', due: on('2026-10-02'), completed: true });
    const r = await a.calendar.sync();
    expect(r.pushed).toBe(2);
    expect(google.calendar()?.summary).toBe('Doable');
    expect(google.events().map((e) => e.summary).sort()).toEqual(['Call mom', 'Pay rent']);
    expect(google.eventFor('Call mom')?.start).toEqual({ dateTime: '2026-10-02T17:00:00', timeZone: TZ });
    expect((await readMeta(a.db)).calendarId).toBe(google.calendar()?.id);

    // Nothing changed: nothing is written again.
    google.log.length = 0;
    expect(await a.calendar.sync()).toEqual({ pushed: 0, pulled: 0 });
    expect(google.log.filter((l) => !l.startsWith('GET'))).toEqual([]);
  });

  it('removes the event when the task is completed, loses its date or is deleted', async () => {
    const google = new FakeGoogle();
    const a = await device(google);
    const t1 = await a.add({ content: 'one', due: on('2026-10-01') });
    const t2 = await a.add({ content: 'two', due: on('2026-10-01') });
    const t3 = await a.add({ content: 'three', due: on('2026-10-01') });
    await a.calendar.sync();
    await a.edit(t1.id, { completed: true });
    await a.edit(t2.id, { due: null });
    await a.edit(t3.id, { deletedAt: Date.now() });
    await a.calendar.sync();
    expect(google.events()).toEqual([]);
    // Our own deletions are not mistaken for "deleted in Google Calendar".
    await a.calendar.sync();
    expect((await a.db.tasks.get(t1.id))?.completed).toBe(true);
  });

  it('moves the event when the task is rescheduled', async () => {
    const google = new FakeGoogle();
    const a = await device(google);
    const t = await a.add({ content: 'Dentist', due: on('2026-10-01') });
    await a.calendar.sync();
    await a.edit(t.id, { due: on('2026-10-05', '09:30') });
    await a.calendar.sync();
    expect(google.eventFor('Dentist')?.start).toEqual({ dateTime: '2026-10-05T09:30:00', timeZone: TZ });
  });

  it('applies events moved, renamed or deleted in Google Calendar to the tasks', async () => {
    const google = new FakeGoogle();
    const a = await device(google);
    const moved = await a.add({ content: 'Move me', due: on('2026-10-01') });
    const renamed = await a.add({ content: 'Rename me', due: on('2026-10-01') });
    const deleted = await a.add({ content: 'Delete me', due: on('2026-10-01') });
    await a.calendar.sync();
    await tick();

    google.userEdit(eventIdForTask(moved.id), { start: { date: '2026-10-07' }, end: { date: '2026-10-08' } });
    google.userEdit(eventIdForTask(renamed.id), { summary: 'Renamed in Google' });
    google.userDelete(eventIdForTask(deleted.id));
    const r = await a.calendar.sync();
    expect(r.pulled).toBe(3);
    expect((await a.db.tasks.get(moved.id))?.due?.date).toBe('2026-10-07');
    expect((await a.db.tasks.get(renamed.id))?.content).toBe('Renamed in Google');
    const del = await a.db.tasks.get(deleted.id);
    expect(del?.due).toBeNull();
    expect(del?.deletedAt).toBeNull();
    // ...and the calendar isn't rewritten with stale data afterwards.
    expect(google.eventFor('Renamed in Google')).toBeDefined();
    expect(google.events().find((e) => e.summary === 'Move me')?.start).toEqual({ date: '2026-10-07' });
  });

  it('keeps a task edit made after the calendar edit', async () => {
    const google = new FakeGoogle();
    const a = await device(google);
    const t = await a.add({ content: 'Plan', due: on('2026-10-01') });
    await a.calendar.sync();
    await tick();
    google.userEdit(eventIdForTask(t.id), { start: { date: '2026-10-09' }, end: { date: '2026-10-10' } });
    await a.edit(t.id, { due: on('2026-10-03') });
    await a.calendar.sync();
    expect((await a.db.tasks.get(t.id))?.due?.date).toBe('2026-10-03');
    expect(google.eventFor('Plan')?.start).toEqual({ date: '2026-10-03' });
  });

  it('turns events created in the Doable calendar into Inbox tasks', async () => {
    const google = new FakeGoogle();
    const a = await device(google);
    await a.calendar.sync();
    google.userCreate({ summary: 'Team lunch', description: 'At <b>noon</b>', start: { dateTime: new Date(Date.UTC(2026, 9, 4, 12)).toISOString() } });
    google.userCreate({ summary: 'Gym', start: { date: '2026-10-05' }, recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'] });
    await a.calendar.sync();
    const tasks = await a.live();
    const lunch = tasks.find((t) => t.content === 'Team lunch')!;
    expect(lunch.projectId).toBe(a.inbox.id);
    expect(lunch.description).toBe('At noon');
    expect(lunch.due?.time).not.toBeNull();
    const gym = tasks.find((t) => t.content === 'Gym')!;
    expect(gym.due?.recurrence?.rrule).toBe('FREQ=WEEKLY;BYDAY=MO');
    // The events are now linked to the tasks (one event each, no duplicates).
    expect(google.events()).toHaveLength(2);
    expect(google.events().every((e) => (e.extendedProperties as { private?: Record<string, string> })?.private?.doableTaskId)).toBe(true);
  });

  it('recovers when Google expires the sync token', async () => {
    const google = new FakeGoogle();
    const a = await device(google);
    await a.add({ content: 'x', due: on('2026-10-01') });
    await a.calendar.sync();
    google.expireSyncTokens();
    await expect(a.calendar.sync()).resolves.toEqual({ pushed: 0, pulled: 0 });
    expect(google.events()).toHaveLength(1);
  });

  it('shares one calendar between devices through account sync', async () => {
    const google = new FakeGoogle();
    const a = await device(google);
    const t = await a.add({ content: 'Shared', due: on('2026-10-01') });
    await a.calendar.sync();
    await a.account.sync();
    const b = await device(google);
    await b.account.sync('replace');
    await b.calendar.sync();
    expect(google.calendars.size).toBe(1);
    expect(google.events()).toHaveLength(1);

    // Completed on B: A's calendar event goes away and A sees the task completed.
    await b.edit(t.id, { completed: true });
    await b.calendar.sync();
    await b.account.sync();
    await a.account.sync();
    await a.calendar.sync();
    expect(google.events()).toHaveLength(0);
    expect((await a.db.tasks.get(t.id))?.completed).toBe(true);
  });

  it('starts a new calendar if the user deleted the Doable calendar', async () => {
    const google = new FakeGoogle();
    const a = await device(google);
    await a.add({ content: 'x', due: on('2026-10-01') });
    await a.calendar.sync();
    google.calendars.clear();
    await a.calendar.sync();
    expect(google.calendars.size).toBe(1);
    expect(google.events()).toHaveLength(1);
  });
});
