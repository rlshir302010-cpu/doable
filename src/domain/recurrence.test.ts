import { nextOccurrence, parseRecurrence } from './recurrence';
import type { Due } from './types';

// Saturday, 26 Sep 2026
const NOW = new Date(2026, 8, 26, 10, 0);

function p(text: string) {
  const r = parseRecurrence(text, NOW);
  if (!r) throw new Error(`no recurrence in "${text}"`);
  return { rrule: r.recurrence.rrule, date: r.date, time: r.time, fromCompletion: r.recurrence.fromCompletion, phrase: text.slice(r.index, r.index + r.length) };
}

describe('parseRecurrence', () => {
  it.each([
    ['every day', 'FREQ=DAILY', '2026-09-26', null],
    ['daily at 9am', 'FREQ=DAILY', '2026-09-26', '09:00'],
    ['every 3 days', 'FREQ=DAILY;INTERVAL=3', '2026-09-26', null],
    ['every other week', 'FREQ=WEEKLY;INTERVAL=2', '2026-09-26', null],
    ['every monday', 'FREQ=WEEKLY;BYDAY=MO', '2026-09-28', null],
    ['every mon, wed and fri at 18:30', 'FREQ=WEEKLY;BYDAY=MO,WE,FR', '2026-09-28', '18:30'],
    ['every other friday', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR', '2026-10-02', null],
    ['every weekday', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', '2026-09-28', null],
    ['every weekend', 'FREQ=WEEKLY;BYDAY=SA,SU', '2026-09-26', null],
    ['every 15th', 'FREQ=MONTHLY;BYMONTHDAY=15', '2026-10-15', null],
    ['every 1st and 15th', 'FREQ=MONTHLY;BYMONTHDAY=1,15', '2026-10-01', null],
    ['every last day', 'FREQ=MONTHLY;BYMONTHDAY=-1', '2026-09-30', null],
    ['every 3rd friday', 'FREQ=MONTHLY;BYDAY=+3FR', '2026-10-16', null],
    ['every last monday', 'FREQ=MONTHLY;BYDAY=-1MO', '2026-09-28', null],
    ['every month', 'FREQ=MONTHLY', '2026-09-26', null],
    ['every jan 27', 'FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=27', '2027-01-27', null],
    ['every 4 july', 'FREQ=YEARLY;BYMONTH=7;BYMONTHDAY=4', '2027-07-04', null],
    ['every morning', 'FREQ=DAILY', '2026-09-26', '09:00'],
    ['every evening', 'FREQ=DAILY', '2026-09-26', '19:00'],
  ])('%s', (text, rrule, date, time) => {
    const r = p(text);
    expect(r.rrule).toBe(rrule);
    expect(r.date).toBe(date);
    expect(r.time).toBe(time);
    expect(r.phrase).toBe(text);
  });

  it('finds the phrase inside a longer task and reports its position', () => {
    const r = p('Pay rent every 1st p1 #Home');
    expect(r.phrase).toBe('every 1st');
    expect(r.rrule).toBe('FREQ=MONTHLY;BYMONTHDAY=1');
  });

  it('supports "every!" (repeat from completion date)', () => {
    const r = p('Water plants every! 3 days');
    expect(r.fromCompletion).toBe(true);
    expect(r.phrase).toBe('every! 3 days');
  });

  it('ignores words that merely start with "every"', () => {
    expect(parseRecurrence('Email everyone about the party', NOW)).toBeNull();
    expect(parseRecurrence('Tell every', NOW)).toBeNull();
  });
});

describe('nextOccurrence', () => {
  const due = (date: string, rrule: string, fromCompletion = false, time: string | null = null): Due => ({
    date,
    time,
    recurrence: { rrule, text: '', fromCompletion },
  });

  it('moves a weekly task to the following week', () => {
    const now = new Date(2026, 8, 28, 12);
    expect(nextOccurrence(due('2026-09-28', 'FREQ=WEEKLY;BYDAY=MO'), now)?.date).toBe('2026-10-05');
  });

  it('keeps the cadence of an overdue interval rule but lands in the future', () => {
    expect(nextOccurrence(due('2026-09-05', 'FREQ=WEEKLY;INTERVAL=2'), NOW)?.date).toBe('2026-10-03');
  });

  it('moves an overdue daily task to today', () => {
    expect(nextOccurrence(due('2026-09-20', 'FREQ=DAILY'), NOW)?.date).toBe('2026-09-26');
  });

  it('moves a daily task due today to tomorrow and keeps the time', () => {
    const next = nextOccurrence(due('2026-09-26', 'FREQ=DAILY', false, '08:15'), NOW);
    expect(next?.date).toBe('2026-09-27');
    expect(next?.time).toBe('08:15');
  });

  it('counts "every!" from the completion date', () => {
    expect(nextOccurrence(due('2026-09-20', 'FREQ=DAILY;INTERVAL=3', true), NOW)?.date).toBe('2026-09-29');
  });
});
