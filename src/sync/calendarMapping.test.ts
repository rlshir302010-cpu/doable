import type { Task } from '../domain/types';
import { eventIdForTask, eventToFields, htmlToText, plainText, taskIdForEvent, taskPatchFromEvent, taskToEvent } from './calendarMapping';

const TZ = 'Asia/Jerusalem';

function task(overrides: Partial<Task>): Task {
  return {
    id: '1b4e28ba-2fa1-11d2-883f-0016d3cca427',
    createdAt: 0,
    updatedAt: 0,
    deletedAt: null,
    content: 'Task',
    description: '',
    projectId: 'inbox',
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

describe('calendar mapping', () => {
  it('derives valid, stable event ids from task ids', () => {
    const id = eventIdForTask('1b4e28ba-2fa1-11d2-883f-0016d3cca427');
    expect(id).toBe('1b4e28ba2fa111d2883f0016d3cca427');
    expect(id).toMatch(/^[a-v0-9]{5,}$/);
    expect(eventIdForTask('gcal-abc123')).toBe('abc123');
  });

  it('maps all-day tasks to all-day events', () => {
    const e = taskToEvent(task({ content: 'Pay **rent**', due: { date: '2026-10-01', time: null, recurrence: null }, priority: 1 }), TZ)!;
    expect(e.summary).toBe('Pay rent');
    expect(e.start).toEqual({ date: '2026-10-01' });
    expect(e.end).toEqual({ date: '2026-10-02' });
    expect(e.colorId).toBe('11');
    expect(e.extendedProperties?.private?.doableTaskId).toBe('1b4e28ba-2fa1-11d2-883f-0016d3cca427');
  });

  it('maps timed tasks to 30-minute events in the local time zone', () => {
    const e = taskToEvent(task({ due: { date: '2026-10-01', time: '23:45', recurrence: null } }), TZ)!;
    expect(e.start).toEqual({ dateTime: '2026-10-01T23:45:00', timeZone: TZ });
    expect(e.end).toEqual({ dateTime: '2026-10-02T00:15:00', timeZone: TZ });
  });

  it('leaves out tasks without a date, completed or deleted tasks', () => {
    expect(taskToEvent(task({}), TZ)).toBeNull();
    expect(taskToEvent(task({ due: { date: '2026-10-01', time: null, recurrence: null }, completed: true }), TZ)).toBeNull();
    expect(taskToEvent(task({ due: { date: '2026-10-01', time: null, recurrence: null }, deletedAt: 5 }), TZ)).toBeNull();
  });

  it('publishes a repeating task as a single event on its next date', () => {
    const e = taskToEvent(task({ due: { date: '2026-10-05', time: null, recurrence: { rrule: 'FREQ=WEEKLY;BYDAY=MO', text: 'every monday', fromCompletion: false } } }), TZ)!;
    expect(e.recurrence).toBeUndefined();
    expect(e.start).toEqual({ date: '2026-10-05' });
  });

  it('reads times, all-day dates and repeat rules from events', () => {
    const d = new Date(2026, 9, 3, 14, 30);
    expect(eventToFields({ id: 'x', summary: ' Dentist ', start: { dateTime: d.toISOString() } })).toMatchObject({ content: 'Dentist', date: '2026-10-03', time: '14:30' });
    expect(eventToFields({ id: 'x', start: { date: '2026-10-03' }, recurrence: ['RRULE:FREQ=DAILY'] })).toMatchObject({ content: '(No title)', time: null, rrule: 'FREQ=DAILY' });
    expect(eventToFields({ id: 'x' })).toBeNull();
  });

  it('turns a moved event into a date change and keeps the repeat rule', () => {
    const rec = { rrule: 'FREQ=DAILY', text: 'every day', fromCompletion: false };
    const t = task({ content: 'Water **plants**', due: { date: '2026-10-01', time: null, recurrence: rec } });
    expect(taskPatchFromEvent(t, { content: 'Water plants', description: '', date: '2026-10-01', time: null, rrule: null })).toBeNull();
    expect(taskPatchFromEvent(t, { content: 'Water plants', description: '', date: '2026-10-04', time: '08:00', rrule: null })).toEqual({
      due: { date: '2026-10-04', time: '08:00', recurrence: rec },
    });
  });

  it('knows which events came from Doable', () => {
    expect(taskIdForEvent({ id: 'e1', extendedProperties: { private: { doableTaskId: 't1' } } })).toEqual({ taskId: 't1', fromDoable: true });
    expect(taskIdForEvent({ id: 'e1' })).toEqual({ taskId: 'gcal-e1', fromDoable: false });
  });

  it('cleans up markdown and HTML', () => {
    expect(plainText('Read [the doc](https://x.y) _today_ `now`')).toBe('Read the doc today now');
    expect(htmlToText('Line 1<br>Line &amp; 2')).toBe('Line 1\nLine & 2');
    expect(htmlToText('plain <3 text')).toBe('plain <3 text');
  });
});
