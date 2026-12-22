import type { DoableDB } from '../data/db';
import { keyAfterLast } from '../domain/ordering';
import type { Task } from '../domain/types';
import { readMeta, setCalendarId } from './accountSync';
import { dueFromFields, eventHash, eventToFields, taskIdForEvent, taskPatchFromEvent, taskToEvent, type CalendarEvent } from './calendarMapping';
import { call, GOOGLE_API, GoogleApiError, withQuery, type GoogleApi } from './googleApi';

/**
 * Two-way sync between tasks with a date and a dedicated "Doable" calendar in Google Calendar.
 * Each run first reads what changed in the calendar (using Google's sync tokens), then writes tasks
 * that changed in Doable. Per-device links remember each event's last etag, so our own writes aren't
 * mistaken for edits made in Google Calendar.
 */

const CALENDAR_NAME = 'Doable';
const tokenKey = (calendarId: string) => `calendarSyncToken:${calendarId}`;
const enc = encodeURIComponent;

export class CalendarSync {
  private readonly db: DoableDB;
  private readonly api: GoogleApi;
  private readonly timeZone: string;

  constructor(db: DoableDB, api: GoogleApi, timeZone: string) {
    this.db = db;
    this.api = api;
    this.timeZone = timeZone;
  }

  async sync(): Promise<{ pushed: number; pulled: number }> {
    let calendarId = (await readMeta(this.db)).calendarId ?? (await this.createCalendar());
    let pulled: number;
    try {
      pulled = await this.pull(calendarId);
    } catch (err) {
      if (!(err instanceof GoogleApiError && err.status === 404)) throw err;
      // The "Doable" calendar was deleted in Google Calendar: start a fresh one.
      calendarId = await this.createCalendar();
      pulled = 0;
    }
    const pushed = await this.push(calendarId);
    return { pushed, pulled };
  }

  /** Forget per-device calendar state (after signing out). */
  static async forget(db: DoableDB) {
    await db.calendarLinks.clear();
    const keys = (await db.syncState.toArray()).map((r) => r.key).filter((k) => k.startsWith('calendarSyncToken:'));
    await db.syncState.bulkDelete(keys);
  }

  private async createCalendar(): Promise<string> {
    const r = await call<{ id: string }>(this.api, 'POST', `${GOOGLE_API}/calendar/v3/calendars`, {
      body: { summary: CALENDAR_NAME, description: 'Tasks from Doable. Moving or editing an event here updates the task.', timeZone: this.timeZone },
    });
    await CalendarSync.forget(this.db);
    await setCalendarId(this.db, r.data.id);
    return r.data.id;
  }

  // ── Google Calendar → Doable ────────────────────────────────────────────

  private async pull(calendarId: string): Promise<number> {
    let token = (await this.db.syncState.get(tokenKey(calendarId)))?.value as string | undefined;
    let events: CalendarEvent[] = [];
    let pageToken: string | undefined;
    let nextSyncToken: string | undefined;
    for (;;) {
      const url = withQuery(`${GOOGLE_API}/calendar/v3/calendars/${enc(calendarId)}/events`, {
        syncToken: token,
        pageToken,
        showDeleted: true,
        maxResults: 250,
      });
      const r = await call<{ items?: CalendarEvent[]; nextPageToken?: string; nextSyncToken?: string }>(this.api, 'GET', url, { allow: [410] });
      if (r.status === 410) {
        // Google expired our sync token: read the whole calendar again.
        token = undefined;
        pageToken = undefined;
        events = [];
        continue;
      }
      events.push(...(r.data.items ?? []));
      pageToken = r.data.nextPageToken;
      nextSyncToken = r.data.nextSyncToken;
      if (!pageToken) break;
    }
    let changed = 0;
    for (const e of events) if (await this.applyEvent(e)) changed++;
    if (nextSyncToken) await this.db.syncState.put({ key: tokenKey(calendarId), value: nextSyncToken });
    return changed;
  }

  /** Applies one changed event to its task. Returns true if a task was created or changed. */
  private async applyEvent(event: CalendarEvent): Promise<boolean> {
    const link = await this.db.calendarLinks.get(event.id);
    if (link && link.etag === event.etag) return false; // our own write
    // Single occurrences of a repeating event the user made; Doable publishes repeats as single events.
    if (event.recurringEventId) return false;

    const { taskId, fromDoable } = link ? { taskId: link.taskId, fromDoable: true } : taskIdForEvent(event);
    const task = await this.db.tasks.get(taskId);

    if (event.status === 'cancelled') {
      if (link) await this.db.calendarLinks.delete(event.id);
      // Deleted in Google Calendar: keep the task, just without a date.
      if (task && !task.deletedAt && !task.completed && task.due) {
        await this.db.tasks.update(task.id, { due: null, updatedAt: Date.now() });
        return true;
      }
      return false;
    }

    const fields = eventToFields(event);
    if (!fields) return false;

    if (!task) {
      // A Doable task from another device that hasn't arrived here yet; account sync will bring it.
      if (fromDoable) return false;
      await this.createTaskFromEvent(taskId, fields);
      // Empty hash: the next push rewrites the event in Doable's format (adds the task link).
      await this.db.calendarLinks.put({ eventId: event.id, taskId, etag: event.etag ?? '', hash: '' });
      return true;
    }
    if (task.deletedAt || task.completed) return false; // the push step removes the event

    let current: Task = task;
    let changed = false;
    const patch = taskPatchFromEvent(task, fields);
    const eventTime = event.updated ? Date.parse(event.updated) : 0;
    if (patch && eventTime > task.updatedAt) {
      current = { ...task, ...patch, updatedAt: Date.now() };
      await this.db.tasks.update(task.id, { ...patch, updatedAt: current.updatedAt });
      changed = true;
    }
    // If the task changed after the event did, keep the old hash so the push step overwrites the event.
    const desired = taskToEvent(current, this.timeZone);
    const hash = patch && !changed ? (link?.hash ?? '') : desired ? eventHash(desired) : '';
    await this.db.calendarLinks.put({ eventId: event.id, taskId: task.id, etag: event.etag ?? '', hash });
    return changed;
  }

  private async createTaskFromEvent(taskId: string, fields: NonNullable<ReturnType<typeof eventToFields>>) {
    const projects = await this.db.projects.toArray();
    const inbox = projects.find((p) => p.isInbox && !p.deletedAt);
    if (!inbox) return;
    const siblings = (await this.db.tasks.where('projectId').equals(inbox.id).toArray()).filter((t) => !t.deletedAt && !t.parentId && !t.sectionId);
    const now = Date.now();
    await this.db.tasks.put({
      id: taskId,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      content: fields.content,
      description: fields.description,
      projectId: inbox.id,
      sectionId: null,
      parentId: null,
      order: keyAfterLast(siblings),
      priority: 4,
      labels: [],
      due: dueFromFields(fields),
      reminders: [],
      completed: false,
      completedAt: null,
      collapsed: false,
    });
  }

  // ── Doable → Google Calendar ────────────────────────────────────────────

  private async push(calendarId: string): Promise<number> {
    const tasks = await this.db.tasks.toArray();
    const linkByTask = new Map((await this.db.calendarLinks.toArray()).map((l) => [l.taskId, l]));
    const jobs: (() => Promise<void>)[] = [];

    for (const task of tasks) {
      const link = linkByTask.get(task.id);
      const body = taskToEvent(task, this.timeZone);
      if (!body) {
        if (link) {
          jobs.push(async () => {
            await call(this.api, 'DELETE', this.eventUrl(calendarId, link.eventId), { allow: [404, 410] });
            await this.db.calendarLinks.delete(link.eventId);
          });
        }
        continue;
      }
      const hash = eventHash(body);
      if (link && link.hash === hash) continue;
      const eventId = link?.eventId ?? body.id;
      jobs.push(async () => {
        const saved = await this.upsert(calendarId, eventId, { ...body, id: eventId });
        await this.db.calendarLinks.put({ eventId, taskId: task.id, etag: saved.etag ?? '', hash });
      });
    }

    // A few requests at a time: fast for the first sync of a long list, gentle on Google's limits.
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) await jobs[next++]();
    };
    await Promise.all(Array.from({ length: Math.min(4, jobs.length) }, worker));
    return jobs.length;
  }

  private eventUrl(calendarId: string, eventId: string) {
    return `${GOOGLE_API}/calendar/v3/calendars/${enc(calendarId)}/events/${enc(eventId)}`;
  }

  private async upsert(calendarId: string, eventId: string, body: CalendarEvent): Promise<CalendarEvent> {
    // Update first (also brings back an event deleted earlier); create it if it never existed.
    const updated = await call<CalendarEvent>(this.api, 'PUT', this.eventUrl(calendarId, eventId), { body, allow: [404] });
    if (updated.status !== 404) return updated.data;
    const created = await call<CalendarEvent>(this.api, 'POST', `${GOOGLE_API}/calendar/v3/calendars/${enc(calendarId)}/events`, { body, allow: [409] });
    if (created.status !== 409) return created.data;
    return (await call<CalendarEvent>(this.api, 'PUT', this.eventUrl(calendarId, eventId), { body })).data;
  }
}
