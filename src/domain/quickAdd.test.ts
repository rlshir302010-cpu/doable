import { parseQuickAdd, type QuickAddContext } from './quickAdd';

// Saturday, 26 Sep 2026, 10:00 local
const NOW = new Date(2026, 8, 26, 10, 0);

const ctx: QuickAddContext = {
  now: NOW,
  projects: [
    { id: 'inbox', name: 'Inbox' },
    { id: 'family', name: 'Family' },
    { id: 'home', name: 'Home' },
    { id: 'work', name: 'Work' },
    { id: 'mp', name: 'My Project' },
  ],
  sections: [{ id: 'meet', projectId: 'work', name: 'Meetings' }],
  labels: ['phone', 'deep work'],
  defaultProjectId: 'inbox',
};

describe('parseQuickAdd', () => {
  it('leaves plain text alone', () => {
    const r = parseQuickAdd('Buy milk', ctx);
    expect(r.content).toBe('Buy milk');
    expect(r.due).toBeNull();
    expect(r.priority).toBeNull();
    expect(r.projectId).toBeNull();
    expect(r.tokens).toEqual([]);
  });

  it('extracts date, time, priority, project and label', () => {
    const r = parseQuickAdd('Call mom tomorrow at 5pm p1 #Family @phone', ctx);
    expect(r.content).toBe('Call mom');
    expect(r.due).toEqual({ date: '2026-09-27', time: '17:00', recurrence: null });
    expect(r.priority).toBe(1);
    expect(r.projectId).toBe('family');
    expect(r.labels).toEqual(['phone']);
  });

  it('reports highlight tokens in input order', () => {
    const r = parseQuickAdd('Call mom tomorrow p1', ctx);
    expect(r.tokens).toEqual([
      { kind: 'date', start: 9, end: 17 },
      { kind: 'priority', start: 18, end: 20 },
    ]);
  });

  it('parses recurring due dates', () => {
    const r = parseQuickAdd('Pay rent every 1st at 9am p2 #Home', ctx);
    expect(r.content).toBe('Pay rent');
    expect(r.due?.date).toBe('2026-10-01');
    expect(r.due?.time).toBe('09:00');
    expect(r.due?.recurrence?.rrule).toBe('FREQ=MONTHLY;BYMONTHDAY=1');
    expect(r.due?.recurrence?.text).toBe('every 1st at 9am');
  });

  it('combines a recurrence with a separately written time', () => {
    const r = parseQuickAdd('Stretch at 8am every day', ctx);
    expect(r.content).toBe('Stretch');
    expect(r.due?.time).toBe('08:00');
    expect(r.due?.recurrence?.rrule).toBe('FREQ=DAILY');
  });

  it('matches sections inside the chosen project', () => {
    const r = parseQuickAdd('Team sync every monday at 10:00 #Work /Meetings', ctx);
    expect(r.projectId).toBe('work');
    expect(r.sectionId).toBe('meet');
    expect(r.content).toBe('Team sync');
  });

  it.each([
    ['Read book tom', '2026-09-27'],
    ['Plan trip next week', '2026-09-28'],
    ['Clean garage this weekend', '2026-09-26'],
    ['Submit report friday', '2026-10-02'],
    ['Renew passport in 3 days', '2026-09-29'],
    ['Dentist oct 12', '2026-10-12'],
  ])('%s', (input, date) => {
    expect(parseQuickAdd(input, ctx).due?.date).toBe(date);
  });

  it('supports multi-word project and label names', () => {
    const r = parseQuickAdd('Draft essay #My Project @deep work p3', ctx);
    expect(r.projectId).toBe('mp');
    expect(r.labels).toEqual(['deep work']);
    expect(r.priority).toBe(3);
    expect(r.content).toBe('Draft essay');
  });

  it('accepts new labels but not unknown projects', () => {
    const r = parseQuickAdd('Fix bike @errands #Nowhere', ctx);
    expect(r.labels).toEqual(['errands']);
    expect(r.projectId).toBeNull();
    expect(r.content).toBe('Fix bike #Nowhere');
  });

  it('does not treat "everyone" or fractions as dates/sections', () => {
    expect(parseQuickAdd('Email everyone', ctx).due).toBeNull();
    expect(parseQuickAdd('Email everyone', ctx).content).toBe('Email everyone');
  });

  it('can be told to ignore dates', () => {
    const r = parseQuickAdd('Watch Friday Night Lights', { ...ctx, ignoreDate: true });
    expect(r.due).toBeNull();
    expect(r.content).toBe('Watch Friday Night Lights');
  });
});
