import * as chrono from 'chrono-node';
import { addDays, nextMonday } from 'date-fns';
import { toDateStr, toTimeStr } from './dates';
import { parseRecurrence, parseTimeSuffix } from './recurrence';
import type { Due, ID, Priority } from './types';

export interface QuickAddContext {
  now: Date;
  projects: { id: ID; name: string }[];
  sections: { id: ID; projectId: ID; name: string }[];
  /** Existing label names — lets multi-word labels match; any other "@word" becomes a new label. */
  labels: string[];
  /** Project whose sections "/Section" refers to when no "#Project" is typed. */
  defaultProjectId: ID;
  /** Set when the user dismissed the detected date, so date words stay part of the title. */
  ignoreDate?: boolean;
}

export type TokenKind = 'date' | 'priority' | 'project' | 'section' | 'label';

export interface Token {
  kind: TokenKind;
  start: number;
  end: number;
}

export interface QuickAddResult {
  content: string;
  due: Due | null;
  priority: Priority | null;
  projectId: ID | null;
  sectionId: ID | null;
  labels: string[];
  tokens: Token[];
}

const END_RE = /^(?:$|[\s,.;!?])/;

/** Finds the longest `names` entry that `text` starts with (case-insensitive) and that ends on a word boundary. */
function longestNameAt<T extends { name: string }>(text: string, items: T[]): T | null {
  const lower = text.toLowerCase();
  let best: T | null = null;
  for (const item of items) {
    const name = item.name.toLowerCase();
    if (!name || !lower.startsWith(name) || !END_RE.test(text.slice(name.length))) continue;
    if (!best || item.name.length > best.name.length) best = item;
  }
  return best;
}

/** Positions right after each trigger character that starts a word ("#", "@", "/"). */
function triggerPositions(text: string, trigger: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === trigger && (i === 0 || /\s/.test(text[i - 1]))) out.push(i);
  }
  return out;
}

function mask(text: string, tokens: Token[]): string {
  let out = text;
  for (const t of tokens) out = out.slice(0, t.start) + ' '.repeat(t.end - t.start) + out.slice(t.end);
  return out;
}

interface DateHit {
  date: string;
  time: string | null;
  start: number;
  end: number;
}

/** Todoist shortcuts chrono doesn't know: "tod", "tom", "next week" (= next Monday), "weekend". */
function parseSpecialDate(text: string, now: Date): DateHit | null {
  const dow = now.getDay();
  const upcomingSaturday = dow === 6 || dow === 0 ? now : addDays(now, 6 - dow);
  const specials: [RegExp, () => Date][] = [
    [/(^|\s)(tod)(?=$|[\s,.;!?])/i, () => now],
    [/(^|\s)(tom|tmr|tmrw)(?=$|[\s,.;!?])/i, () => addDays(now, 1)],
    [/(^|\s)(next week)(?=$|[\s,.;!?])/i, () => nextMonday(now)],
    [/(^|\s)(next weekend)(?=$|[\s,.;!?])/i, () => addDays(dow === 0 ? addDays(now, -1) : upcomingSaturday, 7)],
    [/(^|\s)((?:this )?weekend)(?=$|[\s,.;!?])/i, () => upcomingSaturday],
  ];
  for (const [re, resolve] of specials) {
    const m = re.exec(text);
    if (!m) continue;
    const start = m.index + m[1].length;
    let end = start + m[2].length;
    const suffix = parseTimeSuffix(text.slice(end));
    if (suffix) end += suffix.length;
    return { date: toDateStr(resolve()), time: suffix?.time ?? null, start, end };
  }
  return null;
}

function parseChronoDate(text: string, now: Date): DateHit | null {
  const results = chrono.casual.parse(text, now, { forwardDate: true });
  for (const r of results) {
    if (!/[a-z:]/i.test(r.text)) continue; // bare numbers are not dates
    const hasDay = r.start.isCertain('day') || r.start.isCertain('weekday');
    const hasTime = r.start.isCertain('hour');
    if (!hasDay && !hasTime) continue;
    const d = r.start.date();
    return { date: toDateStr(d), time: hasTime ? toTimeStr(d) : null, start: r.index, end: r.index + r.text.length };
  }
  return null;
}

/** A time mentioned on its own ("at 5pm"), used to complete a recurrence or date phrase that has no time. */
function parseChronoTime(text: string, now: Date): DateHit | null {
  for (const r of chrono.casual.parse(text, now)) {
    if (r.start.isCertain('hour') && !r.start.isCertain('day') && !r.start.isCertain('weekday')) {
      return { date: '', time: toTimeStr(r.start.date()), start: r.index, end: r.index + r.text.length };
    }
  }
  return null;
}

export function parseQuickAdd(input: string, ctx: QuickAddContext): QuickAddResult {
  const tokens: Token[] = [];
  let priority: Priority | null = null;
  let projectId: ID | null = null;
  let sectionId: ID | null = null;
  const labels: string[] = [];
  let due: Due | null = null;

  // Priority: the last "p1".."p4" wins.
  const prioMatches = [...input.matchAll(/(^|\s)(p([1-4]))(?=$|[\s,.;!?])/gi)];
  const lastPrio = prioMatches.at(-1);
  if (lastPrio) {
    const start = lastPrio.index! + lastPrio[1].length;
    priority = Number(lastPrio[3]) as Priority;
    tokens.push({ kind: 'priority', start, end: start + lastPrio[2].length });
  }

  // Project: "#Name" matching an existing project; the last one wins.
  for (const pos of triggerPositions(input, '#').reverse()) {
    const project = longestNameAt(input.slice(pos + 1), ctx.projects);
    if (!project) continue;
    projectId = project.id;
    tokens.push({ kind: 'project', start: pos, end: pos + 1 + project.name.length });
    break;
  }

  // Section: "/Name" within the chosen (or default) project.
  const sectionPool = ctx.sections.filter((s) => s.projectId === (projectId ?? ctx.defaultProjectId));
  for (const pos of triggerPositions(input, '/').reverse()) {
    const section = longestNameAt(input.slice(pos + 1), sectionPool);
    if (!section) continue;
    sectionId = section.id;
    tokens.push({ kind: 'section', start: pos, end: pos + 1 + section.name.length });
    break;
  }

  // Labels: "@existing label" or "@newword".
  for (const pos of triggerPositions(input, '@')) {
    const rest = input.slice(pos + 1);
    const existing = longestNameAt(rest, ctx.labels.map((name) => ({ name })));
    const name = existing?.name ?? /^[^\s@#]+/.exec(rest)?.[0];
    if (!name) continue;
    if (!labels.some((l) => l.toLowerCase() === name.toLowerCase())) labels.push(name);
    tokens.push({ kind: 'label', start: pos, end: pos + 1 + name.length });
  }

  if (!ctx.ignoreDate) {
    const masked = mask(input, tokens);
    const rec = parseRecurrence(masked, ctx.now);
    let hit: DateHit | null = null;
    if (rec) {
      due = { date: rec.date, time: rec.time, recurrence: rec.recurrence };
      hit = { date: rec.date, time: rec.time, start: rec.index, end: rec.index + rec.length };
    } else {
      hit = parseSpecialDate(masked, ctx.now) ?? parseChronoDate(masked, ctx.now);
      if (hit) due = { date: hit.date, time: hit.time, recurrence: null };
    }
    if (hit && due) {
      tokens.push({ kind: 'date', start: hit.start, end: hit.end });
      if (!due.time) {
        const timeHit = parseChronoTime(mask(input, tokens), ctx.now);
        if (timeHit) {
          due = { ...due, time: timeHit.time };
          tokens.push({ kind: 'date', start: timeHit.start, end: timeHit.end });
        }
      }
    }
  }

  tokens.sort((a, b) => a.start - b.start);
  let content = '';
  let cursor = 0;
  for (const t of tokens) {
    content += input.slice(cursor, t.start);
    cursor = t.end;
  }
  content += input.slice(cursor);

  return {
    content: content.replace(/\s+/g, ' ').trim(),
    due,
    priority,
    projectId,
    sectionId,
    labels,
    tokens,
  };
}
