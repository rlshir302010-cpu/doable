import * as chrono from 'chrono-node';
import { addDaysStr, toDateStr, toTimeStr, todayStr } from './dates';
import type { ID, Task } from './types';

/** Todoist-style filter language: `(today | overdue) & #Work & !@waiting, p1`. */

export class FilterError extends Error {}

export interface FilterContext {
  now: Date;
  projectsById: Map<ID, { name: string; parentId: ID | null }>;
  sectionsById: Map<ID, { name: string }>;
}

type Predicate = (task: Task, ctx: FilterContext) => boolean;

export type FilterNode =
  | { type: 'and' | 'or'; left: FilterNode; right: FilterNode }
  | { type: 'not'; child: FilterNode }
  | { type: 'atom'; text: string; test: Predicate };

export interface ParsedFilter {
  groups: { label: string; node: FilterNode }[];
}

// ── atoms ──────────────────────────────────────────────────────────────────

function nameMatcher(pattern: string): (name: string) => boolean {
  const p = pattern.trim().toLowerCase();
  if (!p.includes('*')) return (name) => name.toLowerCase() === p;
  const re = new RegExp(`^${p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
  return (name) => re.test(name);
}

function resolveDate(text: string, now: Date): string | null {
  const t = text.trim().toLowerCase();
  const today = todayStr(now);
  if (t === 'today' || t === 'tod') return today;
  if (t === 'tomorrow' || t === 'tom') return addDaysStr(today, 1);
  if (t === 'yesterday') return addDaysStr(today, -1);
  const rel = /^([+-]?\d+)\s*days?$/.exec(t);
  if (rel) return addDaysStr(today, Number(rel[1]));
  const results = chrono.casual.parse(text, now, { forwardDate: true });
  const r = results[0];
  if (!r || r.text.trim().length !== text.trim().length) return null;
  if (!r.start.isCertain('day') && !r.start.isCertain('weekday')) return null;
  return toDateStr(r.start.date());
}

function isOverdue(t: Task, now: Date): boolean {
  if (!t.due) return false;
  const today = todayStr(now);
  return t.due.date < today || (t.due.date === today && !!t.due.time && t.due.time < toTimeStr(now));
}

function projectAndAncestors(id: ID, ctx: FilterContext): string[] {
  const names: string[] = [];
  let cur: ID | null = id;
  for (let guard = 0; cur && guard < 20; guard++) {
    const p = ctx.projectsById.get(cur);
    if (!p) break;
    names.push(p.name);
    cur = p.parentId;
  }
  return names;
}

function atomPredicate(raw: string, now: Date): Predicate {
  const text = raw.trim();
  const t = text.toLowerCase();
  const today = todayStr(now);

  switch (t) {
    case 'today':
    case 'tod':
      return (task) => task.due?.date === today;
    case 'tomorrow':
    case 'tom':
      return (task) => task.due?.date === addDaysStr(today, 1);
    case 'yesterday':
      return (task) => task.due?.date === addDaysStr(today, -1);
    case 'overdue':
    case 'od':
      return (task, c) => isOverdue(task, c.now);
    case 'no date':
      return (task) => !task.due;
    case 'no time':
      return (task) => !!task.due && !task.due.time;
    case 'recurring':
      return (task) => !!task.due?.recurrence;
    case 'no labels':
      return (task) => task.labels.length === 0;
    case 'no priority':
      return (task) => task.priority === 4;
    case 'subtask':
      return (task) => task.parentId !== null;
    case 'all':
    case 'view all':
      return () => true;
  }

  const prio = /^p([1-4])$/.exec(t);
  if (prio) return (task) => task.priority === Number(prio[1]);

  const days = /^(?:next\s+)?(\d+)\s+days?$/.exec(t);
  if (days) {
    const last = addDaysStr(today, Number(days[1]) - 1);
    return (task) => !!task.due && task.due.date >= today && task.due.date <= last;
  }

  if (t.startsWith('##')) {
    const m = nameMatcher(text.slice(2));
    return (task, c) => projectAndAncestors(task.projectId, c).some(m);
  }
  if (t.startsWith('#')) {
    const m = nameMatcher(text.slice(1));
    return (task, c) => m(c.projectsById.get(task.projectId)?.name ?? '');
  }
  if (t.startsWith('/')) {
    const m = nameMatcher(text.slice(1));
    return (task, c) => !!task.sectionId && m(c.sectionsById.get(task.sectionId)?.name ?? '');
  }
  if (t.startsWith('@')) {
    const m = nameMatcher(text.slice(1));
    return (task) => task.labels.some(m);
  }

  const search = /^search:\s*(.*)$/i.exec(text);
  if (search) {
    const needle = search[1].trim().toLowerCase();
    return (task) => task.content.toLowerCase().includes(needle) || task.description.toLowerCase().includes(needle);
  }

  const cmp = /^(?:due|date)\s*(before|after)?:\s*(.+)$/i.exec(text);
  if (cmp) {
    const date = resolveDate(cmp[2], now);
    if (!date) throw new FilterError(`Couldn't understand the date "${cmp[2].trim()}"`);
    const op = cmp[1]?.toLowerCase();
    if (op === 'before') return (task) => !!task.due && task.due.date < date;
    if (op === 'after') return (task) => !!task.due && task.due.date > date;
    return (task) => task.due?.date === date;
  }

  const date = resolveDate(text, now);
  if (date) return (task) => task.due?.date === date;

  throw new FilterError(`Unknown filter "${text}"`);
}

// ── parser ─────────────────────────────────────────────────────────────────

type Tok = { kind: 'op'; value: '&' | '|' | '!' | '(' | ')' } | { kind: 'atom'; value: string };

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let buf = '';
  const flush = () => {
    if (buf.trim()) toks.push({ kind: 'atom', value: buf.trim() });
    buf = '';
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const atomStart = !buf.trim();
    if (ch === '&' || ch === '|' || ch === '(' || ch === ')' || (ch === '!' && atomStart)) {
      flush();
      toks.push({ kind: 'op', value: ch });
    } else {
      buf += ch;
    }
  }
  flush();
  return toks;
}

function parseGroup(src: string, now: Date): FilterNode {
  const toks = tokenize(src);
  let i = 0;
  const peek = () => toks[i];
  const isOp = (v: string) => peek()?.kind === 'op' && peek()!.value === v;

  function expr(): FilterNode {
    let left = term();
    while (isOp('|')) {
      i++;
      left = { type: 'or', left, right: term() };
    }
    return left;
  }
  function term(): FilterNode {
    let left = factor();
    while (isOp('&')) {
      i++;
      left = { type: 'and', left, right: factor() };
    }
    return left;
  }
  function factor(): FilterNode {
    const tok = peek();
    if (!tok) throw new FilterError('The filter ends unexpectedly');
    if (tok.kind === 'op' && tok.value === '!') {
      i++;
      return { type: 'not', child: factor() };
    }
    if (tok.kind === 'op' && tok.value === '(') {
      i++;
      const node = expr();
      if (!isOp(')')) throw new FilterError('Missing closing parenthesis');
      i++;
      return node;
    }
    if (tok.kind === 'atom') {
      i++;
      return { type: 'atom', text: tok.value, test: atomPredicate(tok.value, now) };
    }
    throw new FilterError(`Unexpected "${tok.value}"`);
  }

  const node = expr();
  if (i < toks.length) {
    const tok = toks[i];
    throw new FilterError(tok.kind === 'op' && tok.value === ')' ? 'Unmatched closing parenthesis' : `Unexpected "${tok.value}"`);
  }
  return node;
}

/** Splits on top-level commas: each part becomes its own list, like Todoist. */
function splitGroups(query: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let buf = '';
  for (const ch of query) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(buf);
      buf = '';
    } else buf += ch;
  }
  parts.push(buf);
  return parts.map((p) => p.trim()).filter(Boolean);
}

export function parseFilter(query: string, now: Date = new Date()): ParsedFilter {
  const parts = splitGroups(query);
  if (parts.length === 0) throw new FilterError('The filter is empty');
  return { groups: parts.map((label) => ({ label, node: parseGroup(label, now) })) };
}

export function matchesFilter(node: FilterNode, task: Task, ctx: FilterContext): boolean {
  switch (node.type) {
    case 'and':
      return matchesFilter(node.left, task, ctx) && matchesFilter(node.right, task, ctx);
    case 'or':
      return matchesFilter(node.left, task, ctx) || matchesFilter(node.right, task, ctx);
    case 'not':
      return !matchesFilter(node.child, task, ctx);
    case 'atom':
      return node.test(task, ctx);
  }
}
