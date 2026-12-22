import { db } from '../data/db';
import { formatDue, localDateTimeToMs, type TimeFormat } from '../domain/dates';
import type { ID, Task } from '../domain/types';
import { desktop } from './desktop';

const LAST_CHECK_KEY = 'doable-reminders-last-check';
/** Reminders missed while the app was closed are still shown if they're at most this old. */
const CATCH_UP_MS = 15 * 60_000;

export function reminderTimes(task: Task, defaultMinutes: number | null): number[] {
  const due = task.due;
  if (!due) return [];
  const dueMs = localDateTimeToMs(due.date, due.time ?? '09:00');
  if (task.reminders.length === 0) {
    return due.time && defaultMinutes !== null ? [dueMs - defaultMinutes * 60_000] : [];
  }
  return task.reminders.map((r) => {
    if (r.type === 'relative') return dueMs - r.minutesBefore * 60_000;
    const [date, time] = r.at.split('T');
    return localDateTimeToMs(date, time);
  });
}

function readLastCheck(): number {
  try {
    return Number(localStorage.getItem(LAST_CHECK_KEY)) || 0;
  } catch {
    return 0;
  }
}

function writeLastCheck(ms: number) {
  try {
    localStorage.setItem(LAST_CHECK_KEY, String(ms));
  } catch {
    /* reminders still work for this session */
  }
}

interface ReminderOptions {
  getDefaultMinutes: () => number | null;
  getTimeFormat: () => TimeFormat;
  onOpenTask: (id: ID) => void;
}

/** Checks every 15 s for reminders that became due and shows a system notification for each. */
export function startReminderService(opts: ReminderOptions): () => void {
  let last = Math.max(readLastCheck(), Date.now() - CATCH_UP_MS);
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission();

  const tick = async () => {
    const now = Date.now();
    const tasks = (await db.tasks.toArray()).filter((t) => !t.deletedAt && !t.completed && t.due);
    for (const task of tasks) {
      for (const at of reminderTimes(task, opts.getDefaultMinutes())) {
        if (at > last && at <= now) notify(task, opts);
      }
    }
    last = now;
    writeLastCheck(now);
  };

  void tick();
  const handle = setInterval(tick, 15_000);
  return () => clearInterval(handle);
}

function notify(task: Task, opts: ReminderOptions) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const n = new Notification(task.content, {
    body: task.due ? `Due ${formatDue(task.due, new Date(), opts.getTimeFormat())}` : undefined,
    tag: task.id,
  });
  n.onclick = () => {
    desktop?.showWindow();
    window.focus();
    opts.onOpenTask(task.id);
  };
}

/** Sends a sample notification so the user can check notifications are allowed. */
export async function testNotification(): Promise<boolean> {
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') return false;
  new Notification('Reminders are working', { body: 'You will be notified like this when a task is due.' });
  return true;
}
