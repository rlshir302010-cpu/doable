import { addMinutes, format } from 'date-fns';
import { RRule } from 'rrule';
import { addDaysStr, fromDateStr, toDateStr, toTimeStr } from '../domain/dates';
import type { Due, Task } from '../domain/types';

/** How a task looks as a Google Calendar event, and how calendar edits translate back into the task. */

export interface EventTime {
  date?: string;
  dateTime?: string;
  timeZone?: string;
}

export interface CalendarEvent {
  id: string;
  status?: 'confirmed' | 'tentative' | 'cancelled';
  etag?: string;
  updated?: string;
  summary?: string;
  description?: string;
  start?: EventTime;
  end?: EventTime;
  recurrence?: string[];
  recurringEventId?: string;
  colorId?: string;
  transparency?: 'opaque' | 'transparent';
  reminders?: { useDefault: boolean };
  extendedProperties?: { private?: Record<string, string> };
}

/** Timed tasks have no duration yet, so they show as a short block. */
export const TIMED_EVENT_MINUTES = 30;
/** Google Calendar colors: Tomato, Tangerine, Blueberry — close to Doable's p1–p3 flags. */
const PRIORITY_COLOR: Record<number, string> = { 1: '11', 2: '6', 3: '9' };

/**
 * Events get ids derived from task ids, so every device writes the same event for a task.
 * Google allows only [a-v0-9] in event ids; UUID hex digits fit once the dashes are removed.
 */
export function eventIdForTask(taskId: string): string {
  return taskId.startsWith('gcal-') ? taskId.slice(5) : taskId.replace(/-/g, '').toLowerCase();
}

/** Task for an event: Doable's own events carry the task id; events the user created get a derived id. */
export function taskIdForEvent(event: CalendarEvent): { taskId: string; fromDoable: boolean } {
  const own = event.extendedProperties?.private?.doableTaskId;
  return own ? { taskId: own, fromDoable: true } : { taskId: `gcal-${event.id}`, fromDoable: false };
}

/** Task names may contain **bold**, _italic_, `code` and [links](url); calendar titles are plain text. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, '$1$2')
    .replace(/\*([^*\s][^*]*)\*|_([^_\s][^_]*)_/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

/** Google Calendar's editor may save descriptions as simple HTML. */
export function htmlToText(html: string): string {
  if (!/<[a-z/][^>]*>/i.test(html)) return html;
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

const localIso = (d: Date) => format(d, "yyyy-MM-dd'T'HH:mm:ss");

/**
 * The event a task should have, or null if it shouldn't be in the calendar (no date, completed, deleted).
 * Repeating tasks appear once, on their next date; completing them moves the event.
 */
export function taskToEvent(task: Task, timeZone: string): CalendarEvent | null {
  if (!task.due || task.completed || task.deletedAt) return null;
  const { date, time } = task.due;
  let start: EventTime;
  let end: EventTime;
  if (time) {
    const s = fromDateStr(date);
    const [h, m] = time.split(':').map(Number);
    s.setHours(h, m, 0, 0);
    start = { dateTime: localIso(s), timeZone };
    end = { dateTime: localIso(addMinutes(s, TIMED_EVENT_MINUTES)), timeZone };
  } else {
    start = { date };
    end = { date: addDaysStr(date, 1) };
  }
  const event: CalendarEvent = {
    id: eventIdForTask(task.id),
    status: 'confirmed',
    summary: plainText(task.content) || '(No title)',
    description: task.description,
    start,
    end,
    // Tasks shouldn't make you look busy, and Doable already sends its own reminders.
    transparency: 'transparent',
    reminders: { useDefault: false },
    extendedProperties: { private: { doableTaskId: task.id } },
  };
  if (PRIORITY_COLOR[task.priority]) event.colorId = PRIORITY_COLOR[task.priority];
  return event;
}

export function eventHash(event: CalendarEvent): string {
  return JSON.stringify(event);
}

export interface EventFields {
  content: string;
  description: string;
  date: string;
  time: string | null;
  rrule: string | null;
}

export function eventToFields(event: CalendarEvent): EventFields | null {
  const start = event.start;
  let date: string;
  let time: string | null = null;
  if (start?.date) date = start.date;
  else if (start?.dateTime) {
    const d = new Date(start.dateTime);
    if (Number.isNaN(d.getTime())) return null;
    date = toDateStr(d);
    time = toTimeStr(d);
  } else return null;
  const rule = event.recurrence?.find((r) => r.startsWith('RRULE:'));
  return {
    content: event.summary?.trim() || '(No title)',
    description: htmlToText(event.description ?? ''),
    date,
    time,
    rrule: rule ? rule.slice('RRULE:'.length) : null,
  };
}

function describeRule(rrule: string): string {
  try {
    return RRule.fromString(rrule).toText();
  } catch {
    return 'repeats';
  }
}

/** Due date for a task created from a calendar event. */
export function dueFromFields(f: EventFields): Due {
  return { date: f.date, time: f.time, recurrence: f.rrule ? { rrule: f.rrule, text: describeRule(f.rrule), fromCompletion: false } : null };
}

/**
 * Changes to make to the task so it matches an event edited in Google Calendar, or null if it already matches.
 * The task's own repeat rule is kept, since Doable publishes repeating tasks as single events.
 */
export function taskPatchFromEvent(task: Task, f: EventFields): Partial<Task> | null {
  const patch: Partial<Task> = {};
  if (plainText(task.content) !== f.content) patch.content = f.content;
  if ((task.description ?? '') !== f.description) patch.description = f.description;
  if (!task.due || task.due.date !== f.date || task.due.time !== f.time) {
    patch.due = { date: f.date, time: f.time, recurrence: task.due?.recurrence ?? null };
  }
  return Object.keys(patch).length ? patch : null;
}
