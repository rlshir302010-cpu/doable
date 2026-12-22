import { addDaysStr, dayHeader, diffDays, dueTone, formatDue, formatTime } from './dates';

// Saturday, 26 Sep 2026, 10:00 local
const NOW = new Date(2026, 8, 26, 10, 0);

describe('dates', () => {
  it('adds and diffs days across month boundaries', () => {
    expect(addDaysStr('2026-09-30', 1)).toBe('2026-10-01');
    expect(diffDays('2026-09-26', '2026-10-03')).toBe(7);
  });

  it('formats times in 12h and 24h', () => {
    expect(formatTime('17:05', '24h')).toBe('17:05');
    expect(formatTime('17:05', '12h')).toBe('5:05 PM');
    expect(formatTime('00:30', '12h')).toBe('12:30 AM');
  });

  it('labels due dates relative to today', () => {
    const d = (date: string, time: string | null = null) => ({ date, time, recurrence: null });
    expect(formatDue(d('2026-09-26'), NOW)).toBe('Today');
    expect(formatDue(d('2026-09-27', '09:00'), NOW)).toBe('Tomorrow 09:00');
    expect(formatDue(d('2026-09-29'), NOW)).toBe('Tuesday');
    expect(formatDue(d('2026-10-12'), NOW)).toBe('Oct 12');
    expect(formatDue(d('2027-01-03'), NOW)).toBe('Jan 3 2027');
    expect(formatDue(d('2026-09-25'), NOW)).toBe('Yesterday');
  });

  it('assigns a color tone', () => {
    const d = (date: string, time: string | null = null) => ({ date, time, recurrence: null });
    expect(dueTone(d('2026-09-20'), NOW)).toBe('overdue');
    expect(dueTone(d('2026-09-26', '09:00'), NOW)).toBe('overdue');
    expect(dueTone(d('2026-09-26', '11:00'), NOW)).toBe('today');
    expect(dueTone(d('2026-09-27'), NOW)).toBe('tomorrow');
    expect(dueTone(d('2026-10-01'), NOW)).toBe('week');
    expect(dueTone(d('2026-10-05'), NOW)).toBe('later');
  });

  it('builds day headers', () => {
    expect(dayHeader('2026-09-26', NOW)).toBe('Sep 26 · Today · Saturday');
    expect(dayHeader('2026-09-28', NOW)).toBe('Sep 28 · Monday');
  });
});
