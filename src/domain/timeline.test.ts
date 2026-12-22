import { describe, expect, it } from 'vitest';
import { coverSpan, dragSpan, drawnSpan, monthsIn, overlaps, snapSpanToWeeks, taskSpan, timelineRange, weekEnd, weekStart } from './timeline';
import type { Task } from './types';

const task = (over: Partial<Task>): Task =>
  ({
    id: 't', createdAt: 0, updatedAt: 0, deletedAt: null, content: 'x', description: '', projectId: 'p', sectionId: null, parentId: null,
    order: 'a0', priority: 4, labels: [], due: null, reminders: [], completed: false, completedAt: null, collapsed: false, ...over,
  }) as Task;

describe('timeline', () => {
  it('spans a task from its start date to its due date', () => {
    expect(taskSpan(task({}))).toBeNull();
    expect(taskSpan(task({ due: { date: '2027-03-10', time: null, recurrence: null } }))).toEqual({ start: '2027-03-10', end: '2027-03-10' });
    expect(taskSpan(task({ startDate: '2027-02-01', due: { date: '2027-03-10', time: null, recurrence: null } }))).toEqual({ start: '2027-02-01', end: '2027-03-10' });
    // A start date after the due date (e.g. due moved earlier elsewhere) falls back to a milestone.
    expect(taskSpan(task({ startDate: '2027-04-01', due: { date: '2027-03-10', time: null, recurrence: null } }))).toEqual({ start: '2027-03-10', end: '2027-03-10' });
  });

  it('drags bodies and edges, never inverting the span', () => {
    const s = { start: '2027-01-10', end: '2027-01-20' };
    expect(dragSpan(s, 'move', 5)).toEqual({ start: '2027-01-15', end: '2027-01-25' });
    expect(dragSpan(s, 'start', -3)).toEqual({ start: '2027-01-07', end: '2027-01-20' });
    expect(dragSpan(s, 'start', 30)).toEqual({ start: '2027-01-20', end: '2027-01-20' });
    expect(dragSpan(s, 'end', -30)).toEqual({ start: '2027-01-10', end: '2027-01-10' });
    expect(drawnSpan('2027-05-01', '2027-04-01')).toEqual({ start: '2027-04-01', end: '2027-05-01' });
  });

  it('covers whole months around today and the planned work', () => {
    expect(timelineRange('2026-12-16', null)).toEqual({ start: '2026-09-01', end: '2028-06-30' });
    const r = timelineRange('2026-12-16', coverSpan([{ start: '2026-01-15', end: '2026-02-01' }, null]));
    expect(r.start).toBe('2025-12-01');
    const months = monthsIn({ start: '2027-01-01', end: '2027-03-31' });
    expect(months.map((m) => [m.short, m.offset, m.days])).toEqual([
      ['Jan', 0, 31],
      ['Feb', 31, 28],
      ['Mar', 59, 31],
    ]);
  });
});

describe('week snapping', () => {
  it('finds the W1–W4 week of a date', () => {
    expect(weekStart('2027-03-10')).toBe('2027-03-08');
    expect(weekStart('2027-03-30')).toBe('2027-03-22');
    expect(weekEnd('2027-03-25')).toBe('2027-03-31');
    expect(weekEnd('2027-02-03')).toBe('2027-02-07');
  });
  it('moves a bar onto the nearest week, keeping its length', () => {
    const from = { start: '2027-03-03', end: '2027-03-12' };
    expect(snapSpanToWeeks({ start: '2027-03-13', end: '2027-03-22' }, 'move', from)).toEqual({ start: '2027-03-15', end: '2027-03-24' });
  });
  it('snaps edges to the start and end of weeks', () => {
    const from = { start: '2027-03-03', end: '2027-03-12' };
    expect(snapSpanToWeeks({ start: '2027-03-06', end: '2027-03-12' }, 'start', from)).toEqual({ start: '2027-03-08', end: '2027-03-12' });
    expect(snapSpanToWeeks({ start: '2027-03-03', end: '2027-03-20' }, 'end', from)).toEqual({ start: '2027-03-03', end: '2027-03-21' });
  });
  it('draws whole weeks', () => {
    expect(snapSpanToWeeks({ start: '2027-03-10', end: '2027-03-17' }, 'draw', { start: '2027-03-10', end: '2027-03-10' })).toEqual({ start: '2027-03-08', end: '2027-03-21' });
  });
  it('tells whether spans overlap', () => {
    expect(overlaps({ start: '2027-03-01', end: '2027-03-31' }, { start: '2027-02-20', end: '2027-03-01' })).toBe(true);
    expect(overlaps({ start: '2027-03-01', end: '2027-03-31' }, { start: '2027-04-01', end: '2027-04-02' })).toBe(false);
  });
});
