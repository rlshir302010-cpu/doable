import { addDays, differenceInCalendarDays, format, parse } from 'date-fns';
import type { Due } from './types';

export type TimeFormat = '12h' | '24h';
export type DueTone = 'overdue' | 'today' | 'tomorrow' | 'week' | 'later';

/** Local calendar date → "YYYY-MM-DD". */
export function toDateStr(d: Date): string {
  return format(d, 'yyyy-MM-dd');
}

/** "YYYY-MM-DD" → local midnight Date. */
export function fromDateStr(s: string): Date {
  return parse(s, 'yyyy-MM-dd', new Date(2000, 0, 1));
}

export function todayStr(now: Date = new Date()): string {
  return toDateStr(now);
}

export function addDaysStr(s: string, n: number): string {
  return toDateStr(addDays(fromDateStr(s), n));
}

/** Whole calendar days from a to b (positive when b is later). */
export function diffDays(a: string, b: string): number {
  return differenceInCalendarDays(fromDateStr(b), fromDateStr(a));
}

export function toTimeStr(d: Date): string {
  return format(d, 'HH:mm');
}

export function formatTime(time: string, fmt: TimeFormat): string {
  if (fmt === '24h') return time;
  const [h, m] = time.split(':').map(Number);
  const suffix = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** Short date label used on chips: "Today", "Tomorrow", "Monday", "Oct 12", "Jan 3 2028". */
export function formatDateLabel(date: string, now: Date = new Date()): string {
  const diff = diffDays(todayStr(now), date);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  const d = fromDateStr(date);
  if (diff > 1 && diff < 7) return format(d, 'EEEE');
  return d.getFullYear() === now.getFullYear() ? format(d, 'MMM d') : format(d, 'MMM d yyyy');
}

export function dueTone(due: Due, now: Date = new Date()): DueTone {
  const diff = diffDays(todayStr(now), due.date);
  if (diff < 0) return 'overdue';
  if (diff === 0) return due.time && due.time < toTimeStr(now) ? 'overdue' : 'today';
  if (diff === 1) return 'tomorrow';
  if (diff < 7) return 'week';
  return 'later';
}

export function formatDue(due: Due, now: Date = new Date(), fmt: TimeFormat = '24h'): string {
  const label = formatDateLabel(due.date, now);
  return due.time ? `${label} ${formatTime(due.time, fmt)}` : label;
}

/** True when the task's date is before today (time-of-day is ignored, matching Todoist's "Overdue" group). */
export function isOverdueDate(due: Due | null, now: Date = new Date()): boolean {
  return !!due && due.date < todayStr(now);
}

/** Header used in Today/Upcoming: "Sep 26 · Today · Saturday". */
export function dayHeader(date: string, now: Date = new Date()): string {
  const d = fromDateStr(date);
  const diff = diffDays(todayStr(now), date);
  const parts = [format(d, 'MMM d')];
  if (diff === 0) parts.push('Today');
  if (diff === 1) parts.push('Tomorrow');
  parts.push(format(d, 'EEEE'));
  return parts.join(' · ');
}

/** "2026-09-26T17:00" → epoch ms in local time. */
export function localDateTimeToMs(date: string, time: string): number {
  const [h, m] = time.split(':').map(Number);
  const d = fromDateStr(date);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}
