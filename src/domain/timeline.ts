import { addMonths, endOfMonth, format, startOfMonth } from 'date-fns';
import { addDaysStr, diffDays, fromDateStr, toDateStr } from './dates';
import type { Project, Task } from './types';

/** Inclusive day range, "YYYY-MM-DD". */
export interface Span {
  start: string;
  end: string;
}

/** Where a task sits on the Timeline: from its start date (if any) to its due date. */
export function taskSpan(task: Task): Span | null {
  if (!task.due) return null;
  const end = task.due.date;
  const start = task.startDate && task.startDate < end && !task.due.recurrence ? task.startDate : end;
  return { start, end };
}

export function isMilestone(span: Span): boolean {
  return span.start === span.end;
}

/** The smallest span covering all the given spans. */
export function coverSpan(spans: (Span | null)[]): Span | null {
  let out: Span | null = null;
  for (const s of spans) {
    if (!s) continue;
    if (!out) out = { ...s };
    else {
      if (s.start < out.start) out.start = s.start;
      if (s.end > out.end) out.end = s.end;
    }
  }
  return out;
}

export function plannedSpan(project: Pick<Project, 'startDate' | 'endDate'>): Span | null {
  if (!project.startDate || !project.endDate) return null;
  return project.startDate <= project.endDate ? { start: project.startDate, end: project.endDate } : { start: project.endDate, end: project.startDate };
}

export type DragMode = 'move' | 'start' | 'end';

/** New span after dragging the bar body (move) or one of its edges by `delta` days. */
export function dragSpan(span: Span, mode: DragMode, delta: number): Span {
  if (mode === 'move') return { start: addDaysStr(span.start, delta), end: addDaysStr(span.end, delta) };
  if (mode === 'start') {
    const start = addDaysStr(span.start, delta);
    return { start: start > span.end ? span.end : start, end: span.end };
  }
  const end = addDaysStr(span.end, delta);
  return { start: span.start, end: end < span.start ? span.start : end };
}

/** Span drawn by dragging across an empty row, in either direction. */
export function drawnSpan(a: string, b: string): Span {
  return a <= b ? { start: a, end: b } : { start: b, end: a };
}

/**
 * The days the Timeline can scroll over: whole months, at least from 3 months back
 * to 18 months ahead, stretched to include everything planned.
 */
export function timelineRange(today: string, content: Span | null): Span {
  const t = fromDateStr(today);
  let start = toDateStr(startOfMonth(addMonths(t, -3)));
  let end = toDateStr(endOfMonth(addMonths(t, 18)));
  if (content) {
    if (content.start < start) start = toDateStr(startOfMonth(addMonths(fromDateStr(content.start), -1)));
    if (content.end > end) end = toDateStr(endOfMonth(addMonths(fromDateStr(content.end), 2)));
  }
  return { start, end };
}

export interface MonthCell {
  key: string;
  /** Day offset of the month's first day from the range start. */
  offset: number;
  days: number;
  month: number;
  year: number;
  short: string;
  long: string;
}

export function monthsIn(range: Span): MonthCell[] {
  const out: MonthCell[] = [];
  let m = startOfMonth(fromDateStr(range.start));
  const last = fromDateStr(range.end);
  while (m <= last) {
    const first = toDateStr(m);
    const days = diffDays(first, toDateStr(endOfMonth(m))) + 1;
    out.push({
      key: first,
      offset: diffDays(range.start, first),
      days,
      month: m.getMonth(),
      year: m.getFullYear(),
      short: format(m, 'MMM'),
      long: format(m, 'MMMM'),
    });
    m = addMonths(m, 1);
  }
  return out;
}

/** "Mar 4 – Jun 30" (with years when they differ from the current one), or a single date. */
export function formatSpan(span: Span, now: Date = new Date()): string {
  const fmt = (s: string) => {
    const d = fromDateStr(s);
    return d.getFullYear() === now.getFullYear() ? format(d, 'MMM d') : format(d, 'MMM d, yyyy');
  };
  if (span.start === span.end) return fmt(span.start);
  const days = diffDays(span.start, span.end) + 1;
  const weeks = days >= 14 ? ` · ${Math.round(days / 7)} wks` : ` · ${days} days`;
  return `${fmt(span.start)} – ${fmt(span.end)}${weeks}`;
}
