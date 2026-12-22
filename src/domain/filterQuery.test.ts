import { FilterError, matchesFilter, parseFilter, type FilterContext } from './filterQuery';
import type { Task } from './types';

// Saturday, 26 Sep 2026, 10:00 local
const NOW = new Date(2026, 8, 26, 10, 0);

const ctx: FilterContext = {
  now: NOW,
  projectsById: new Map([
    ['inbox', { name: 'Inbox', parentId: null }],
    ['work', { name: 'Work', parentId: null }],
    ['clients', { name: 'Clients', parentId: 'work' }],
    ['home', { name: 'Home', parentId: null }],
  ]),
  sectionsById: new Map([['meet', { name: 'Meetings' }]]),
};

function task(overrides: Partial<Task>): Task {
  return {
    id: 't',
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

const on = (date: string, time: string | null = null) => ({ date, time, recurrence: null });

function matches(query: string, t: Task): boolean {
  const { groups } = parseFilter(query, NOW);
  return groups.some((g) => matchesFilter(g.node, t, ctx));
}

describe('filter queries', () => {
  it('matches dates', () => {
    expect(matches('today', task({ due: on('2026-09-26') }))).toBe(true);
    expect(matches('today', task({ due: on('2026-09-27') }))).toBe(false);
    expect(matches('tomorrow', task({ due: on('2026-09-27') }))).toBe(true);
    expect(matches('overdue', task({ due: on('2026-09-20') }))).toBe(true);
    expect(matches('overdue', task({ due: on('2026-09-26', '09:00') }))).toBe(true);
    expect(matches('overdue', task({ due: on('2026-09-26', '11:00') }))).toBe(false);
    expect(matches('no date', task({}))).toBe(true);
    expect(matches('7 days', task({ due: on('2026-10-02') }))).toBe(true);
    expect(matches('7 days', task({ due: on('2026-10-03') }))).toBe(false);
    expect(matches('due before: tomorrow', task({ due: on('2026-09-26') }))).toBe(true);
    expect(matches('due before: tomorrow', task({ due: on('2026-09-27') }))).toBe(false);
    expect(matches('due after: today', task({ due: on('2026-09-27') }))).toBe(true);
    expect(matches('friday', task({ due: on('2026-10-02') }))).toBe(true);
  });

  it('matches priorities, projects, sections and labels', () => {
    expect(matches('p1', task({ priority: 1 }))).toBe(true);
    expect(matches('no priority', task({ priority: 4 }))).toBe(true);
    expect(matches('#work', task({ projectId: 'work' }))).toBe(true);
    expect(matches('#Work', task({ projectId: 'clients' }))).toBe(false);
    expect(matches('##Work', task({ projectId: 'clients' }))).toBe(true);
    expect(matches('#Wo*', task({ projectId: 'work' }))).toBe(true);
    expect(matches('/Meetings', task({ sectionId: 'meet' }))).toBe(true);
    expect(matches('@phone', task({ labels: ['Phone'] }))).toBe(true);
    expect(matches('no labels', task({ labels: [] }))).toBe(true);
  });

  it('combines with & | ! and parentheses', () => {
    const t = task({ priority: 1, projectId: 'work', labels: ['phone'], due: on('2026-09-20') });
    expect(matches('p1 & #Work', t)).toBe(true);
    expect(matches('p2 | #Work', t)).toBe(true);
    expect(matches('!#Work', t)).toBe(false);
    expect(matches('(today | overdue) & @phone', t)).toBe(true);
    expect(matches('(today | tomorrow) & @phone', t)).toBe(false);
    expect(matches('!(p2 | p3) & !no date', t)).toBe(true);
  });

  it('supports search, recurring and subtask', () => {
    expect(matches('search: milk', task({ content: 'Buy Milk' }))).toBe(true);
    expect(matches('recurring', task({ due: { date: '2026-09-26', time: null, recurrence: { rrule: 'FREQ=DAILY', text: 'every day', fromCompletion: false } } }))).toBe(true);
    expect(matches('subtask', task({ parentId: 'x' }))).toBe(true);
    expect(matches('!subtask', task({ parentId: 'x' }))).toBe(false);
  });

  it('splits comma-separated queries into groups', () => {
    const { groups } = parseFilter('today, overdue', NOW);
    expect(groups.map((g) => g.label)).toEqual(['today', 'overdue']);
  });

  it('rejects invalid queries with a readable error', () => {
    expect(() => parseFilter('bananas', NOW)).toThrow(FilterError);
    expect(() => parseFilter('(today', NOW)).toThrow(/parenthesis/);
    expect(() => parseFilter('today &', NOW)).toThrow(FilterError);
  });
});
