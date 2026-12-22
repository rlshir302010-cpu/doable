import { RRule } from 'rrule';
import { addDaysStr, todayStr } from './dates';
import type { Due, Recurrence } from './types';

export interface ParsedRecurrence {
  recurrence: Recurrence;
  /** First occurrence on or after today. */
  date: string;
  time: string | null;
  /** Position of the recurrence phrase in the input. */
  index: number;
  length: number;
}

const END = '(?=$|\\s|[,.;!?])';
const WD = '(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)';
const MONTHS = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const ORD = '(?:st|nd|rd|th)?';
const MONTH_KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NTH: Record<string, number> = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, last: -1 };
const TIME_OF_DAY: Record<string, string> = { morning: '09:00', afternoon: '12:00', evening: '19:00', night: '22:00' };

const weekdayCode = (word: string) => word.slice(0, 2).toUpperCase();
const monthNumber = (word: string) => MONTH_KEYS.indexOf(word.slice(0, 3).toLowerCase()) + 1;

function interval(other: string | undefined, n: string | undefined): string {
  const i = other ? 2 : n ? Number(n) : 1;
  return i > 1 ? `;INTERVAL=${i}` : '';
}

interface Body {
  rule: string;
  length: number;
  time?: string;
}

type BodyMatcher = [RegExp, (m: RegExpExecArray) => Omit<Body, 'length'> | null];

const BODY_MATCHERS: BodyMatcher[] = [
  [new RegExp(`^\\s+(morning|afternoon|evening|night)${END}`, 'i'), (m) => ({ rule: 'FREQ=DAILY', time: TIME_OF_DAY[m[1].toLowerCase()] })],
  [new RegExp(`^\\s+(?:(other)\\s+|(\\d+)\\s+)?days?${END}`, 'i'), (m) => ({ rule: `FREQ=DAILY${interval(m[1], m[2])}` })],
  [new RegExp(`^\\s+(?:week|work)days?${END}`, 'i'), () => ({ rule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' })],
  [new RegExp(`^\\s+weekends?${END}`, 'i'), () => ({ rule: 'FREQ=WEEKLY;BYDAY=SA,SU' })],
  [new RegExp(`^\\s+(?:(other)\\s+|(\\d+)\\s+)?weeks?${END}`, 'i'), (m) => ({ rule: `FREQ=WEEKLY${interval(m[1], m[2])}` })],
  [new RegExp(`^\\s+(?:(other)\\s+|(\\d+)\\s+)?months?${END}`, 'i'), (m) => ({ rule: `FREQ=MONTHLY${interval(m[1], m[2])}` })],
  [new RegExp(`^\\s+(?:(other)\\s+|(\\d+)\\s+)?years?${END}`, 'i'), (m) => ({ rule: `FREQ=YEARLY${interval(m[1], m[2])}` })],
  [new RegExp(`^\\s+last\\s+day${END}`, 'i'), () => ({ rule: 'FREQ=MONTHLY;BYMONTHDAY=-1' })],
  [
    new RegExp(`^\\s+(first|second|third|fourth|last|1st|2nd|3rd|4th)\\s+(${WD})${END}`, 'i'),
    (m) => {
      const n = NTH[m[1].toLowerCase()];
      return { rule: `FREQ=MONTHLY;BYDAY=${n > 0 ? '+' : ''}${n}${weekdayCode(m[2])}` };
    },
  ],
  [
    new RegExp(`^\\s+(?:(other)\\s+)?(${WD}(?:\\s*(?:,|and|&)\\s*${WD})*)${END}`, 'i'),
    (m) => {
      const days = [...m[2].matchAll(new RegExp(WD, 'gi'))].map((d) => weekdayCode(d[0]));
      return { rule: `FREQ=WEEKLY${m[1] ? ';INTERVAL=2' : ''};BYDAY=${[...new Set(days)].join(',')}` };
    },
  ],
  [new RegExp(`^\\s+(${MONTHS})\\s+(\\d{1,2})${ORD}${END}`, 'i'), (m) => ({ rule: `FREQ=YEARLY;BYMONTH=${monthNumber(m[1])};BYMONTHDAY=${Number(m[2])}` })],
  [new RegExp(`^\\s+(\\d{1,2})${ORD}\\s+(${MONTHS})${END}`, 'i'), (m) => ({ rule: `FREQ=YEARLY;BYMONTH=${monthNumber(m[2])};BYMONTHDAY=${Number(m[1])}` })],
  [
    new RegExp(`^\\s+(\\d{1,2}${ORD}(?:\\s*(?:,|and|&)\\s*\\d{1,2}${ORD})*)${END}(?!\\s+(?:hours?|minutes?|mins?|h)\\b)`, 'i'),
    (m) => {
      const days = [...m[1].matchAll(/\d{1,2}/g)].map((d) => Number(d[0]));
      if (days.some((d) => d < 1 || d > 31)) return null;
      return { rule: `FREQ=MONTHLY;BYMONTHDAY=${days.join(',')}` };
    },
  ],
];

function matchBody(rest: string): Body | null {
  for (const [re, build] of BODY_MATCHERS) {
    const m = re.exec(rest);
    if (!m) continue;
    const body = build(m);
    if (body) return { ...body, length: m[0].length };
  }
  return null;
}

/** Parses " at 9am", " at 14:30", " 9:15pm", " 7pm" at the start of `s`. */
export function parseTimeSuffix(s: string): { time: string; length: number } | null {
  const patterns = [
    new RegExp(`^\\s+at\\s+(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?${END}`, 'i'),
    new RegExp(`^\\s+(\\d{1,2}):(\\d{2})\\s*(am|pm)?${END}`, 'i'),
    new RegExp(`^\\s+(\\d{1,2})()\\s*(am|pm)${END}`, 'i'),
  ];
  for (const re of patterns) {
    const m = re.exec(s);
    if (!m) continue;
    let h = Number(m[1]);
    const min = m[2] ? Number(m[2]) : 0;
    const mer = m[3]?.toLowerCase();
    if (mer === 'pm' && h < 12) h += 12;
    if (mer === 'am' && h === 12) h = 0;
    if (h > 23 || min > 59) return null;
    return { time: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`, length: m[0].length };
  }
  return null;
}

const SIMPLE_KEYWORDS: Record<string, string> = {
  daily: 'FREQ=DAILY',
  weekly: 'FREQ=WEEKLY',
  monthly: 'FREQ=MONTHLY',
  yearly: 'FREQ=YEARLY',
  annually: 'FREQ=YEARLY',
};

/** Finds a recurrence phrase ("every monday at 9am", "daily", "every! 3 days") anywhere in `text`. */
export function parseRecurrence(text: string, now: Date = new Date()): ParsedRecurrence | null {
  const re = /(^|\s)(every!?|daily|weekly|monthly|yearly|annually)(?=\s|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const start = m.index + m[1].length;
    const keyword = m[2].toLowerCase();
    let pos = start + m[2].length;
    let rule = SIMPLE_KEYWORDS[keyword];
    let time: string | null = null;
    if (!rule) {
      const body = matchBody(text.slice(pos));
      if (!body) continue;
      rule = body.rule;
      time = body.time ?? null;
      pos += body.length;
    }
    const suffix = parseTimeSuffix(text.slice(pos));
    if (suffix) {
      time = suffix.time;
      pos += suffix.length;
    }
    const phrase = text.slice(start, pos).replace(/\s+/g, ' ').toLowerCase();
    return {
      recurrence: { rrule: rule, text: phrase, fromCompletion: keyword === 'every!' },
      date: firstOccurrence(rule, todayStr(now)),
      time,
      index: start,
      length: pos - start,
    };
  }
  return null;
}

// rrule works best with "floating" dates expressed as UTC midnight.
function utc(date: string): Date {
  const [y, mo, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d));
}

function fromUtc(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function buildRule(rrule: string, anchor: string): RRule {
  return new RRule({ ...RRule.parseString(rrule), dtstart: utc(anchor) });
}

/** First date on or after `from` that matches the rule ("every other friday" starts on the next Friday). */
export function firstOccurrence(rrule: string, from: string): string {
  const withoutInterval = rrule.replace(/;?INTERVAL=\d+/, '');
  const next = buildRule(withoutInterval, from).after(utc(from), true);
  return next ? fromUtc(next) : from;
}

/** Due date after completing one occurrence of a recurring task, or null if the series has ended. */
export function nextOccurrence(due: Due, now: Date = new Date()): Due | null {
  const rec = due.recurrence;
  if (!rec) return null;
  const today = todayStr(now);
  let anchor: string;
  let from: string;
  if (rec.fromCompletion) {
    anchor = today;
    from = today;
  } else {
    anchor = due.date;
    // Overdue tasks jump to the first occurrence from today onwards, keeping the original cadence.
    from = due.date < today ? addDaysStr(today, -1) : due.date;
  }
  const next = buildRule(rec.rrule, anchor).after(utc(from), false);
  return next ? { ...due, date: fromUtc(next) } : null;
}
