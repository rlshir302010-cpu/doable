import { describe, expect, it } from 'vitest';
import { coverSpan, dragSpan, drawnSpan, monthsIn, taskSpan, timelineRange } from './timeline';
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
