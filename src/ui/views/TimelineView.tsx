import { CalendarRange, ChevronDown, ChevronLeft, ChevronRight, Diamond, Eraser, ExternalLink, Layers, Plus } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useData } from '../../data/live';
import { setProjectSpan, setSectionSpan, setTaskSpan, updateSection } from '../../data/repo';
import { addDaysStr, diffDays, fromDateStr, toDateStr, todayStr } from '../../domain/dates';
import { addMonths, endOfMonth, format } from 'date-fns';
import { byOrder } from '../../domain/ordering';
import { coverSpan, dragSpan, drawnSpan, formatSpan, isMilestone, monthsIn, overlaps, plannedSpan, snapSpanToWeeks, taskSpan, timelineRange, type DragMode, type Span } from '../../domain/timeline';
import { COLORS, type ColorKey, type ID, type Project, type Section, type Task } from '../../domain/types';
import { useUI } from '../../state/ui';
import { colorHex, ProjectIcon } from '../common/bits';
import { Menu, MenuItem, MenuSeparator } from '../common/Menu';
import { Popover, usePopover } from '../common/Popover';
import { projectTree } from '../pickers/Pickers';

const LABEL_W = 300;
const WEEKS = ['W1', 'W2', 'W3', 'W4'];
const DAYS_PER_MONTH = 30.44;
const ZOOMS = [
  { months: 3, label: '3M', title: 'Quarter' },
  { months: 6, label: '6M', title: 'Half year' },
  { months: 12, label: '1Y', title: 'Year' },
  { months: 24, label: '2Y', title: 'Two years' },
] as const;
/** Main projects (sections) without a chosen colour take these in turn, so neighbours always differ. */
const AUTO_COLORS: ColorKey[] = ['blue', 'orange', 'green', 'grape', 'red', 'teal', 'magenta', 'olive_green', 'sky_blue', 'berry_red', 'violet', 'taupe'];
const ALL = 'all';

export function sectionColor(section: Section, index: number): ColorKey {
  return section.color ?? AUTO_COLORS[index % AUTO_COLORS.length];
}

// ── view preferences (kept on this device) ─────────────────────────────────

/** A chosen time frame: from the first day of `from` to the last day of `to` ("YYYY-MM"). */
interface CustomRange {
  from: string;
  to: string;
}

interface Prefs {
  zoom: number;
  /** When set, the view fits exactly this time frame instead of a zoom preset. */
  custom: CustomRange | null;
  showUnscheduled: boolean;
  showCompleted: boolean;
  collapsed: ID[];
  /** Workspace (# project) shown, or "all". */
  workspace: string | null;
  /** A single month ("YYYY-MM") picked from the header: only what happens in it is shown. */
  focus: string | null;
}
const PREFS_KEY = 'doable-timeline-v2';
const DEFAULT_PREFS: Prefs = { zoom: 12, custom: null, showUnscheduled: true, showCompleted: false, collapsed: [], workspace: null, focus: null };

function usePrefs(): [Prefs, (patch: Partial<Prefs>) => void] {
  const [prefs, setPrefs] = useState<Prefs>(() => {
    try {
      return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') };
    } catch {
      return DEFAULT_PREFS;
    }
  });
  const update = useCallback((patch: Partial<Prefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  return [prefs, update];
}

// ── rows ───────────────────────────────────────────────────────────────────

type Target = { kind: 'task' | 'project' | 'section'; id: ID };

/** A workspace (# project) or a main project inside it (a section, or the tasks outside any section). */
interface GroupRow {
  kind: 'group';
  level: 'workspace' | 'main';
  key: string;
  /** What dragging on the row plans; null for "No main project", which has no dates of its own. */
  target: Target | null;
  name: string;
  depth: number;
  color: string;
  colorKey: ColorKey | null;
  project: Project;
  section: Section | null;
  planned: Span | null;
  covered: Span | null;
  spans: Span[];
  count: number;
  collapsed: boolean;
  chips: Chip[];
}

interface TaskRow {
  kind: 'task';
  key: string;
  task: Task;
  depth: number;
  /** 0 = major step, 1+ = sub-steps. */
  level: number;
  span: Span | null;
  /** Span of the task's open sub-steps. */
  cover: Span | null;
  color: string;
  hasKids: boolean;
  collapsed: boolean;
  chips: Chip[];
}

type Row = GroupRow | TaskRow;

/** A named mark shown inside a collapsed row for each thing folded into it. */
interface Chip {
  key: string;
  name: string;
  span: Span;
  color: string;
  /** Task to open on click. */
  taskId: ID | null;
}

interface Built {
  rows: Row[];
  /** Collapse keys of the main projects and of the steps that have sub-steps, for the "Show" control. */
  mainKeys: string[];
  stepKeys: string[];
}

function buildRows(projects: Project[], inbox: Project, sections: Section[], tasks: Task[], prefs: Prefs, workspace: string): Built {
  const focus = prefs.focus ? customRangeSpan({ from: prefs.focus, to: prefs.focus }) : null;
  const inFocus = (t: Task) => {
    if (!focus) return true;
    const s = taskSpan(t);
    return !!s && overlaps(s, focus);
  };
  const visible = (t: Task) => (prefs.showCompleted || !t.completed) && (prefs.showUnscheduled || !!t.due) && inFocus(t);
  const kids = new Map<ID | null, Task[]>();
  for (const t of tasks) kids.set(t.parentId, [...(kids.get(t.parentId) ?? []), t]);
  const keep = new Map<ID, boolean>();
  const keeps = (t: Task): boolean => {
    if (!keep.has(t.id)) keep.set(t.id, visible(t) || (kids.get(t.id) ?? []).some(keeps));
    return keep.get(t.id)!;
  };
  const chrono = (a: Task, b: Task) => {
    const sa = taskSpan(a);
    const sb = taskSpan(b);
    if (sa && sb) return sa.start.localeCompare(sb.start) || sa.end.localeCompare(sb.end) || byOrder(a, b);
    if (sa || sb) return sa ? -1 : 1;
    return byOrder(a, b);
  };
  const openSpans = (list: Task[]): Span[] => {
    const out: Span[] = [];
    const walk = (l: Task[]) => {
      for (const t of l) {
        if (t.completed) continue;
        const s = taskSpan(t);
        if (s) out.push(s);
        walk(kids.get(t.id) ?? []);
      }
    };
    walk(list);
    return out;
  };
  /** Where a task sits: its own dates, else the span of its open sub-steps. */
  const spanOrCover = (t: Task) => taskSpan(t) ?? coverSpan(openSpans(kids.get(t.id) ?? []));
  const taskChips = (list: Task[], color: string): Chip[] =>
    list.flatMap((t) => {
      const span = spanOrCover(t);
      return span ? [{ key: t.id, name: t.content, span, color, taskId: t.id }] : [];
    });
  const isCollapsed = (key: string) => prefs.collapsed.includes(key);
  const mainKeys: string[] = [];
  const stepKeys: string[] = [];

  const rows: Row[] = [];
  const all = workspace === ALL;
  const tree = all ? [{ project: inbox, depth: 0 }, ...projectTree(projects)] : [...[inbox, ...projects].filter((p) => p.id === workspace).map((project) => ({ project, depth: 0 }))];

  for (const { project } of tree) {
    const own = tasks.filter((t) => t.projectId === project.id);
    const roots = own.filter((t) => !t.parentId || !own.some((p) => p.id === t.parentId));
    if (all && (project.isInbox || focus) && !roots.some(keeps)) continue;
    const projColor = project.isInbox ? 'var(--inbox-blue)' : colorHex(project.color);
    const base = all ? 1 : 0;
    const projSections = sections.filter((s) => s.projectId === project.id);
    // A workspace without sections has no main projects: its tasks sit right under it, in its colour.
    const flat = projSections.length === 0;
    const secColor = (s: Section) => colorHex(sectionColor(s, projSections.indexOf(s)));
    if (all) {
      const key = `p${project.id}`;
      const collapsed = isCollapsed(key);
      const spans = openSpans(roots);
      const chips: Chip[] = !collapsed
        ? []
        : flat
          ? taskChips(roots.filter(keeps).sort(chrono), projColor)
          : [
              ...projSections.flatMap((s) => {
                const span = plannedSpan(s) ?? coverSpan(openSpans(roots.filter((t) => t.sectionId === s.id)));
                return span ? [{ key: s.id, name: s.name, span, color: secColor(s), taskId: null }] : [];
              }),
              ...taskChips(roots.filter((t) => !t.sectionId && keeps(t)).sort(chrono), 'var(--text-tertiary)'),
            ];
      rows.push({
        kind: 'group', level: 'workspace', key, target: project.isInbox ? null : { kind: 'project', id: project.id },
        name: project.name, depth: 0, color: projColor, colorKey: null, project, section: null,
        planned: plannedSpan(project), covered: coverSpan(spans), spans, count: own.filter((t) => !t.completed).length, collapsed, chips,
      });
      if (collapsed) continue;
    }

    const groups: { section: Section | null; color: string; colorKey: ColorKey | null }[] = [
      { section: null, color: flat ? projColor : 'var(--text-tertiary)', colorKey: null },
      ...projSections.map((s, i) => {
        const key = sectionColor(s, i);
        return { section: s, color: colorHex(key), colorKey: key };
      }),
    ];
    for (const g of groups) {
      const groupRoots = roots.filter((t) => (t.sectionId ?? null) === (g.section?.id ?? null));
      const shownRoots = groupRoots.filter(keeps).sort(chrono);
      // Tasks outside any section only get a group when there are some; empty sections still show, ready to plan.
      // When one month is picked, groups with nothing in it are left out.
      if ((!g.section || focus) && shownRoots.length === 0) continue;
      const key = g.section ? `s${g.section.id}` : `n${project.id}`;
      if (!flat) mainKeys.push(key);
      const collapsed = !flat && isCollapsed(key);
      const spans = openSpans(groupRoots);
      if (!flat) rows.push({
        kind: 'group', level: 'main', key, target: g.section ? { kind: 'section', id: g.section.id } : null,
        name: g.section?.name ?? 'No main project', depth: base, color: g.color, colorKey: g.colorKey, project, section: g.section,
        planned: g.section ? plannedSpan(g.section) : null, covered: coverSpan(spans), spans,
        count: groupRoots.reduce((n, t) => n + (t.completed ? 0 : 1), 0), collapsed,
        chips: collapsed ? taskChips(shownRoots, g.color) : [],
      });
      const walk = (list: Task[], level: number, hidden: boolean) => {
        for (const t of list) {
          const children = (kids.get(t.id) ?? []).filter(keeps).sort(chrono);
          const key = `t${t.id}`;
          if (children.length) stepKeys.push(key);
          const folded = isCollapsed(key);
          if (!hidden)
            rows.push({
              kind: 'task', key, task: t, depth: base + (flat ? 0 : 1) + level, level, span: taskSpan(t),
              cover: children.length ? coverSpan(openSpans(kids.get(t.id) ?? [])) : null, color: g.color, hasKids: children.length > 0,
              collapsed: folded, chips: folded ? taskChips(children, g.color) : [],
            });
          walk(children, level + 1, hidden || folded);
        }
      };
      // Walk folded groups too, so the "Show" control knows every step's key.
      walk(shownRoots, 0, collapsed);
    }
  }
  return { rows, mainKeys, stepKeys };
}

// ── label sizes (to keep every name whole) ──────────────────────────────────

let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(text: string, font: string): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 7;
  measureCtx.font = `${font} ${getComputedStyle(document.body).fontFamily}`;
  return measureCtx.measureText(text).width;
}

const LANE_H = 20;
/** Puts chips into as few lanes as possible without their bars or names overlapping. */
function packChips(chips: Chip[], x: (d: string) => number, w: (s: Span) => number) {
  const lanes: number[] = [];
  return [...chips]
    .sort((a, b) => a.span.start.localeCompare(b.span.start))
    .map((c) => {
      const left = x(c.span.start);
      const width = Math.max(isMilestone(c.span) ? 0 : 4, isMilestone(c.span) ? 0 : w(c.span));
      const label = textWidth(c.name, '600 11px') + 14;
      const inside = width >= label;
      const right = left + (inside ? width : width + (isMilestone(c.span) ? 10 : 4) + label);
      let lane = lanes.findIndex((end) => end + 6 <= left);
      if (lane < 0) lane = lanes.push(0) - 1;
      lanes[lane] = right;
      return { chip: c, left, width, inside, lane };
    });
}

// ── dragging ───────────────────────────────────────────────────────────────

interface Drag {
  target: Target;
  mode: DragMode | 'draw';
  from: Span;
  /** Day under the pointer when the drag began. */
  anchor: string;
  x0: number;
  moved: boolean;
}

interface MenuState {
  el: HTMLElement;
  target: Target;
}

export function TimelineView({ workspace: requested }: { workspace?: ID }) {
  const { projects, inbox, sections, tasks, tasksById, projectsById, sectionsById } = useData();
  const { openTask, navigate, toast, openQuickAdd } = useUI();
  const [prefs, setPrefs] = usePrefs();
  const today = todayStr();

  // Which workspace: the one asked for (from a project's "Timeline" button), else the last one, else the first.
  useEffect(() => {
    if (requested && requested !== prefs.workspace) setPrefs({ workspace: requested });
  }, [requested]); // eslint-disable-line react-hooks/exhaustive-deps
  const workspaces = useMemo(() => projectTree(projects).map((r) => r.project), [projects]);
  const ws =
    (requested && (projectsById.has(requested) ? requested : null)) ??
    (prefs.workspace === ALL || (prefs.workspace && projectsById.has(prefs.workspace)) ? prefs.workspace! : (workspaces[0]?.id ?? ALL));

  const scrollRef = useRef<HTMLDivElement>(null);
  const [viewW, setViewW] = useState(0);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewW(el.clientWidth));
    ro.observe(el);
    setViewW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const customSpan = useMemo(
    () => (prefs.focus ? customRangeSpan({ from: prefs.focus, to: prefs.focus }) : prefs.custom ? customRangeSpan(prefs.custom) : null),
    [prefs.custom, prefs.focus],
  );
  const { rows, mainKeys, stepKeys } = useMemo(() => buildRows(projects, inbox, sections, tasks, prefs, ws), [projects, inbox, sections, tasks, prefs, ws]);
  const range = useMemo(() => {
    const spans: (Span | null)[] = tasks.filter((t) => !t.completed).map(taskSpan);
    for (const p of projects) spans.push(plannedSpan(p));
    for (const s of sections) spans.push(plannedSpan(s));
    if (customSpan) spans.push(customSpan);
    return timelineRange(today, coverSpan(spans));
  }, [tasks, projects, sections, today, customSpan]);
  const months = useMemo(() => monthsIn(range), [range]);
  const totalDays = diffDays(range.start, range.end) + 1;
  const visibleDays = customSpan ? diffDays(customSpan.start, customSpan.end) + 1 : prefs.zoom * DAYS_PER_MONTH;
  const ppd = Math.max(0.5, (viewW - LABEL_W) / visibleDays) || 3;
  const totalW = totalDays * ppd;
  const x = (date: string) => diffDays(range.start, date) * ppd;
  const w = (s: Span) => (diffDays(s.start, s.end) + 1) * ppd;
  const todayX = x(today) + ppd / 2;
  const weekW = 7 * ppd;

  // Keep the same date at the left edge when zooming or when the range grows.
  const leftDate = useRef<string>(customSpan?.start ?? addDaysStr(today, -30));
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && viewW) el.scrollLeft = diffDays(range.start, leftDate.current) * ppd;
  }, [ppd, range.start, viewW, customSpan]);
  const applyCustom = (r: CustomRange | null) => {
    if (r) leftDate.current = customRangeSpan(r).start;
    setPrefs({ custom: r, focus: null });
  };
  /** Clicking a month in the header shows only that month; clicking it again goes back. */
  const toggleFocus = (ym: string) => {
    if (prefs.focus === ym) {
      leftDate.current = addDaysStr(`${ym}-01`, -7);
      setPrefs({ focus: null });
    } else {
      leftDate.current = `${ym}-01`;
      setPrefs({ focus: ym });
    }
  };
  const onScroll = () => {
    const el = scrollRef.current;
    if (el) leftDate.current = addDaysStr(range.start, Math.round(el.scrollLeft / ppd));
  };
  const scrollToDate = (date: string) => scrollRef.current?.scrollTo({ left: Math.max(0, x(date)), behavior: 'smooth' });
  const scrollByMonths = (n: number) => {
    // With one month picked, the arrows step to the month before or after it.
    if (prefs.focus) return toggleFocus(format(addMonths(fromDateStr(`${prefs.focus}-01`), n), 'yyyy-MM'));
    scrollRef.current?.scrollBy({ left: n * DAYS_PER_MONTH * ppd, behavior: 'smooth' });
  };

  // ── drag handling
  const [drag, setDrag] = useState<Drag | null>(null);
  const [preview, setPreview] = useState<Span | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [colorMenu, setColorMenu] = useState<{ el: HTMLElement; section: Section } | null>(null);
  const dayAt = (clientX: number, track: HTMLElement) => {
    const left = track.getBoundingClientRect().left;
    const idx = Math.max(0, Math.min(totalDays - 1, Math.floor((clientX - left) / ppd)));
    return addDaysStr(range.start, idx);
  };

  const begin = (e: ReactPointerEvent, target: Target, mode: Drag['mode'], from: Span | null) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const track = (e.currentTarget as HTMLElement).closest('.gantt-track') as HTMLElement;
    const anchor = dayAt(e.clientX, track);
    const span = from ?? { start: anchor, end: anchor };
    setDrag({ target, mode, from: span, anchor, x0: e.clientX, moved: false });
    setPreview(mode === 'draw' ? null : span);
  };

  const nameOf = useCallback(
    (t: Target) => (t.kind === 'task' ? tasksById.get(t.id)?.content : t.kind === 'project' ? projectsById.get(t.id)?.name : sectionsById.get(t.id)?.name) ?? '',
    [tasksById, projectsById, sectionsById],
  );

  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      const moved = drag.moved || Math.abs(e.clientX - drag.x0) > 3;
      if (!moved) return;
      if (!drag.moved) setDrag({ ...drag, moved: true });
      const delta = Math.round((e.clientX - drag.x0) / ppd);
      const raw = drag.mode === 'draw' ? drawnSpan(drag.anchor, addDaysStr(drag.anchor, delta)) : dragSpan(drag.from, drag.mode, delta);
      // Whole weeks by default; hold Alt for single days.
      setPreview(e.altKey ? raw : snapSpanToWeeks(raw, drag.mode, drag.from));
    };
    const onUp = () => {
      const d = drag;
      const span = preview;
      setDrag(null);
      setPreview(null);
      if (!d.moved) {
        if (d.target.kind === 'task' && d.mode !== 'draw') openTask(d.target.id);
        return;
      }
      if (!span) return;
      const name = nameOf(d.target);
      const save = d.target.kind === 'task' ? setTaskSpan : d.target.kind === 'project' ? setProjectSpan : setSectionSpan;
      void save(d.target.id, span.start, span.end).then((undo) => toast(`"${name}" → ${formatSpan(span)}`, undo));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [drag, preview, ppd, nameOf, openTask, toast]);

  const isDragging = (t: Target | null) => !!t && !!drag && drag.moved && drag.target.kind === t.kind && drag.target.id === t.id;
  const toggleCollapsed = (key: string) =>
    setPrefs({ collapsed: prefs.collapsed.includes(key) ? prefs.collapsed.filter((c) => c !== key) : [...prefs.collapsed, key] });

  // "Show" folds the whole view to a depth: main projects only, projects + steps, or everything.
  type Depth = 'projects' | 'steps' | 'all';
  const has = (k: string) => prefs.collapsed.includes(k);
  const depth: Depth | null =
    mainKeys.length && mainKeys.every(has) ? 'projects'
    : !mainKeys.some(has) && stepKeys.length && stepKeys.every(has) ? 'steps'
    : !mainKeys.some(has) && !stepKeys.some(has) ? 'all'
    : null;
  const showDepth = (d: Depth) => {
    const scopeKeys = new Set([...mainKeys, ...stepKeys]);
    const keepOthers = prefs.collapsed.filter((k) => !scopeKeys.has(k));
    // Projects-only also folds the steps, so opening one main project shows just its steps.
    const fold = d === 'projects' ? [...mainKeys, ...stepKeys] : d === 'steps' ? stepKeys : [];
    setPrefs({ collapsed: [...keepOthers, ...fold] });
  };

  const scope = ws === ALL ? tasks : tasks.filter((t) => t.projectId === ws);
  const scheduled = scope.filter((t) => !t.completed && t.due).length;
  const unscheduled = scope.filter((t) => !t.completed && !t.due).length;
  const current = ws === ALL ? null : projectsById.get(ws);

  // ── pieces
  const bar = (target: Target, span: Span, opts: { color: string; label: string; className?: string; recurring?: boolean; title: string }) => {
    const left = x(span.start);
    const width = w(span);
    const onContext = (e: ReactMouseEvent) => {
      e.preventDefault();
      setMenu({ el: e.currentTarget as HTMLElement, target });
    };
    if (isMilestone(span) && target.kind === 'task') {
      return (
        <div
          className={`gantt-milestone ${opts.className ?? ''}`}
          style={{ left: left + width / 2, ['--c' as string]: opts.color }}
          title={opts.title}
          onPointerDown={(e) => begin(e, target, 'move', span)}
          onContextMenu={onContext}
        >
          <span className="gm-diamond" />
          <span className="gm-label" dir="auto">
            {opts.label}
          </span>
        </div>
      );
    }
    const inside = textWidth(opts.label, opts.className?.includes('group') ? '700 12px' : '12px') + 20 <= width;
    return (
      <div
        className={`gantt-bar ${opts.className ?? ''}`}
        style={{ left, width: Math.max(width, 4), ['--c' as string]: opts.color }}
        title={opts.title}
        onPointerDown={(e) => begin(e, target, 'move', span)}
        onContextMenu={onContext}
      >
        {!opts.recurring && <span className="gb-handle start" onPointerDown={(e) => begin(e, target, 'start', span)} />}
        {inside && (
          <span className="gb-label" dir="auto">
            {opts.label}
          </span>
        )}
        {!opts.recurring && <span className="gb-handle end" onPointerDown={(e) => begin(e, target, 'end', span)} />}
        {!inside && (
          <span className="gb-label outside" dir="auto">
            {opts.label}
          </span>
        )}
      </div>
    );
  };

  /** Top of the first chip lane: under the row's own bar, or at the top when the row has none. */
  const chipTop = (row: Row) => {
    const ownBar = row.kind === 'group' ? !!row.planned : !!row.span;
    if (row.kind === 'task') return ownBar ? 29 : 7;
    return ownBar ? 36 : 9;
  };
  const packed = (row: Row) => (row.collapsed && row.chips.length ? packChips(row.chips, x, w) : []);
  const rowHeight = (row: Row, lanes: number) => {
    const base = row.kind === 'task' ? 32 : row.level === 'workspace' ? 58 : 50;
    if (!lanes) return undefined;
    const border = row.kind === 'task' ? 0 : row.level === 'workspace' ? 16 : 10;
    return Math.max(base, border + chipTop(row) + lanes * LANE_H + 4);
  };
  const renderChips = (row: Row, items: ReturnType<typeof packChips>) =>
    items.map(({ chip, left, width, inside, lane }) => {
      const ms = isMilestone(chip.span);
      return (
        <div
          key={chip.key}
          className={`gantt-chip${ms ? ' ms' : ''}${inside ? '' : ' out'}${chip.taskId ? ' link' : ''}`}
          style={{ left, width, top: chipTop(row) + lane * LANE_H, ['--c' as string]: chip.color }}
          title={`${chip.name}\n${formatSpan(chip.span)}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => chip.taskId && openTask(chip.taskId)}
        >
          {ms && <span className="gc-diamond" />}
          <span className="gc-label" dir="auto">
            {chip.name}
          </span>
        </div>
      );
    });

  const renderTrack = (row: Row, chips: ReturnType<typeof packChips>) => {
    if (row.kind === 'group') {
      const shown = isDragging(row.target) ? preview : row.planned;
      return (
        <>
          {renderChips(row, chips)}
          {row.covered && !row.collapsed && (
            <div
              className={`gantt-cover${shown ? '' : ' alone'}`}
              style={{ left: x(row.covered.start), width: w(row.covered), ['--c' as string]: row.color }}
              title={`Its tasks span ${formatSpan(row.covered)}${shown || !row.target ? '' : ' — drag across this row to set planned dates'}`}
            />
          )}
          {shown && row.target && bar(row.target, shown, { color: row.color, label: row.name, className: `group ${row.level === 'main' ? 'mainproj' : row.level}`, title: `${row.name}: planned ${formatSpan(shown)}` })}
        </>
      );
    }
    const target: Target = { kind: 'task', id: row.task.id };
    const span = isDragging(target) ? preview : row.span;
    const late = !!span && !row.task.completed && span.end < today;
    return (
      <>
        {renderChips(row, chips)}
        {row.cover && !row.collapsed && (
          <div
            className={`gantt-cover step${span ? '' : ' alone'}`}
            style={{ left: x(row.cover.start), width: w(row.cover), ['--c' as string]: row.color }}
            title={`Sub-steps span ${formatSpan(row.cover)}`}
          />
        )}
        {span &&
          bar(target, span, {
            color: row.color,
            label: row.task.content,
            recurring: !!row.task.due?.recurrence,
            className: `${row.level > 0 ? 'sub' : 'step'}${row.task.completed ? ' done' : ''}${late ? ' late' : ''}`,
            title: `${row.task.content}\n${formatSpan(span)}${row.task.due?.recurrence ? ` · ${row.task.due.recurrence.text}` : ''}${late ? ' · overdue' : ''}`,
          })}
      </>
    );
  };

  const drawTarget = (row: Row): Target | null => {
    if (row.kind === 'group') return row.planned ? null : row.target;
    return row.task.due?.recurrence ? null : { kind: 'task', id: row.task.id };
  };

  const groupLabel = (row: GroupRow) => (
    <>
      <button type="button" className="icon-btn tiny gl-toggle" aria-label={row.collapsed ? 'Expand' : 'Collapse'} title={row.collapsed ? 'Show steps' : 'Hide steps'} onClick={() => toggleCollapsed(row.key)}>
        {row.collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
      </button>
      {row.level === 'workspace' ? (
        <ProjectIcon project={row.project} size={16} />
      ) : row.section ? (
        <button type="button" className="gl-swatch" title="Change colour" aria-label="Change colour" onClick={(e) => setColorMenu({ el: e.currentTarget, section: row.section! })} />
      ) : (
        <span className="gl-swatch none" />
      )}
      <button
        type="button"
        className="gl-name"
        dir="auto"
        title={row.level === 'workspace' ? 'Open this workspace' : 'Open in the project'}
        onClick={() => navigate(row.project.isInbox ? { view: 'inbox' } : { view: 'project', id: row.project.id })}
      >
        {row.name}
      </button>
      {row.count > 0 && <span className="gl-count">{row.count}</span>}
      <button
        type="button"
        className="icon-btn tiny gl-add"
        aria-label="Add a step"
        title="Add a step"
        onClick={() => openQuickAdd({ projectId: row.project.id, sectionId: row.section?.id ?? null })}
      >
        <Plus size={14} />
      </button>
    </>
  );

  return (
    <div className={`timeline-view${drag?.moved ? ' dragging' : ''}`}>
      <div className="timeline-top">
        <div className="timeline-title">
          <h1 className="view-title">
            <span dir="auto">{current ? current.name : 'All workspaces'}</span> <span className="tl-kicker">Timeline</span>
          </h1>
          <div className="view-subtitle">
            <CalendarRange size={14} /> {scheduled} scheduled · {unscheduled} without a date · drag bars to move, edges to resize, or drag across a row to plan it — in whole weeks (hold Alt for days) · click a month to see only it
          </div>
        </div>
        <div className="timeline-tools">
          <button type="button" className={`btn-ghost${prefs.showUnscheduled ? ' active' : ''}`} onClick={() => setPrefs({ showUnscheduled: !prefs.showUnscheduled })}>
            <input type="checkbox" readOnly checked={prefs.showUnscheduled} tabIndex={-1} /> Unscheduled
          </button>
          <button type="button" className={`btn-ghost${prefs.showCompleted ? ' active' : ''}`} onClick={() => setPrefs({ showCompleted: !prefs.showCompleted })}>
            <input type="checkbox" readOnly checked={prefs.showCompleted} tabIndex={-1} /> Completed
          </button>
          <span className="tl-sep" />
          <span className="tl-label">Show</span>
          <div className="segmented" role="group" aria-label="Show">
            {(
              [
                ['projects', 'Projects', 'Only the main projects, with their steps named inside them'],
                ['steps', 'Steps', 'Main projects and their steps, with sub-steps folded'],
                ['all', 'Everything', 'Every step and sub-step'],
              ] as const
            ).map(([d, label, title]) => (
              <button key={d} type="button" className={depth === d ? 'on' : ''} title={title} onClick={() => showDepth(d)}>
                {label}
              </button>
            ))}
          </div>
          <span className="tl-sep" />
          <button type="button" className="icon-btn" aria-label="Previous month" title="Previous month" onClick={() => scrollByMonths(-1)}>
            <ChevronLeft size={18} />
          </button>
          <button type="button" className="btn-ghost small" onClick={() => scrollToDate(addDaysStr(today, -Math.round(visibleDays * 0.13)))}>
            Today
          </button>
          <button type="button" className="icon-btn" aria-label="Next month" title="Next month" onClick={() => scrollByMonths(1)}>
            <ChevronRight size={18} />
          </button>
          <div className="segmented" role="group" aria-label="Zoom">
            {ZOOMS.map((z) => (
              <button
                key={z.months}
                type="button"
                className={!prefs.custom && prefs.zoom === z.months ? 'on' : ''}
                title={`Show ${z.title.toLowerCase()}`}
                onClick={() => setPrefs({ zoom: z.months, custom: null, focus: null })}
              >
                {z.label}
              </button>
            ))}
            <RangeButton value={prefs.custom} today={today} onChange={applyCustom} />
          </div>
          {prefs.focus && (
            <button type="button" className="tl-focus" title="Show all months again" onClick={() => toggleFocus(prefs.focus!)}>
              Only {format(fromDateStr(`${prefs.focus}-01`), 'MMMM yyyy')} <span aria-hidden>✕</span>
            </button>
          )}
        </div>
        <div className="ws-tabs" role="tablist" aria-label="Workspace">
          {workspaces.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={ws === p.id}
              className={`ws-tab${ws === p.id ? ' on' : ''}`}
              style={{ ['--pc' as string]: colorHex(p.color) }}
              onClick={() => (setPrefs({ workspace: p.id }), requested && navigate({ view: 'timeline' }))}
            >
              <ProjectIcon project={p} size={15} />
              <span dir="auto">{p.name}</span>
            </button>
          ))}
          <button
            type="button"
            role="tab"
            aria-selected={ws === ALL}
            className={`ws-tab all${ws === ALL ? ' on' : ''}`}
            onClick={() => (setPrefs({ workspace: ALL }), requested && navigate({ view: 'timeline' }))}
          >
            <Layers size={15} /> All
          </button>
        </div>
      </div>

      <div className="gantt-scroll" ref={scrollRef} onScroll={onScroll}>
        <div className="gantt-inner" style={{ width: LABEL_W + totalW }}>
          <div className="gantt-head">
            <div className="gantt-corner" style={{ width: LABEL_W }}>
              {ws === ALL ? 'Workspaces & projects' : 'Projects · steps · sub-steps'}
            </div>
            <div className="gantt-scale" style={{ width: totalW }}>
              {months
                .filter((m) => m.month === 0 || m.key === months[0].key)
                .map((m, i, years) => (
                  // As wide as the year, so its label can stay in view while scrolling through it.
                  <div key={`y${m.key}`} className="gs-year" style={{ left: m.offset * ppd, width: ((years[i + 1]?.offset ?? totalDays) - m.offset) * ppd }}>
                    <span>{m.year}</span>
                  </div>
                ))}
              {months.map((m) => {
                const mw = m.days * ppd;
                return (
                  <button
                    type="button"
                    key={m.key}
                    className={`gs-month${m.month === 0 ? ' jan' : ''}${today.startsWith(m.key.slice(0, 7)) ? ' current' : ''}${prefs.focus === m.key.slice(0, 7) ? ' focus' : ''}`}
                    style={{ left: m.offset * ppd, width: mw }}
                    title={prefs.focus === m.key.slice(0, 7) ? 'Show all months again' : `Show only ${m.long} ${m.year}`}
                    onClick={() => toggleFocus(m.key.slice(0, 7))}
                  >
                    {mw > 90 ? m.long : mw > 34 ? m.short : m.short[0]}
                  </button>
                );
              })}
              {weekW >= 4 &&
                months.flatMap((m) =>
                  WEEKS.map((wk, i) => {
                    const days = i === 3 ? m.days - 21 : 7;
                    return (
                      <div
                        key={`${m.key}w${i}`}
                        className={`gs-week${i === 0 ? ' first' : ''}`}
                        style={{ left: (m.offset + i * 7) * ppd, width: days * ppd }}
                        title={`Week ${i + 1} of ${m.long}: ${m.short} ${i * 7 + 1}–${i * 7 + days}`}
                      >
                        {weekW >= 24 ? wk : weekW >= 11 ? i + 1 : ''}
                      </div>
                    );
                  }),
                )}
              <div className="gs-today" style={{ left: todayX }}>
                Today
              </div>
            </div>
          </div>

          <div className="gantt-body">
            <div className="gantt-grid" style={{ left: LABEL_W, width: totalW }}>
              {months.map((m) => (
                <div key={m.key} className={`gg-line${m.month === 0 ? ' year' : m.month % 3 === 0 ? ' quarter' : ''}`} style={{ left: m.offset * ppd }} />
              ))}
              {weekW >= 4 && months.flatMap((m) => [7, 14, 21].map((d) => <div key={`${m.key}-${d}`} className="gg-week" style={{ left: (m.offset + d) * ppd }} />))}
              <div className="gg-today" style={{ left: todayX }} />
            </div>

            {rows.map((row) => {
              const drawT = drawTarget(row);
              const cls = `${row.kind === 'group' ? `group ${row.level === 'main' ? 'mainproj' : row.level}` : `task level-${Math.min(row.level, 2)}`}${row.collapsed ? ' collapsed' : ''}`;
              const chips = packed(row);
              const lanes = chips.reduce((n, c) => Math.max(n, c.lane + 1), 0);
              return (
                <div key={row.key} className={`gantt-row ${cls}`} style={{ ['--pc' as string]: row.color, height: rowHeight(row, lanes) }}>
                  <div className="gantt-label" style={{ width: LABEL_W, paddingLeft: 8 + row.depth * 18 }}>
                    {row.kind === 'group' ? (
                      groupLabel(row)
                    ) : (
                      <>
                        {row.hasKids ? (
                          <button
                            type="button"
                            className="icon-btn tiny gl-toggle"
                            aria-label={row.collapsed ? 'Show sub-steps' : 'Hide sub-steps'}
                            title={row.collapsed ? 'Show sub-steps' : 'Hide sub-steps'}
                            onClick={() => toggleCollapsed(row.key)}
                          >
                            {row.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                          </button>
                        ) : (
                          <span className="gl-spacer" />
                        )}
                        <button type="button" className={`gl-name task${row.task.completed ? ' done' : ''}${row.span || row.cover ? '' : ' undated'}`} onClick={() => openTask(row.task.id)}>
                          <span className="gl-dot" />
                          <span className="gl-text" dir="auto">
                            {row.task.content}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                  <div className={`gantt-track${drawT ? ' drawable' : ''}`} style={{ width: totalW }} onPointerDown={(e) => drawT && begin(e, drawT, 'draw', null)}>
                    {renderTrack(row, chips)}
                  </div>
                </div>
              );
            })}
            {rows.length === 0 && (
              <div className="gantt-empty">
                {prefs.focus ? (
                  <>Nothing planned in {format(fromDateStr(`${prefs.focus}-01`), 'MMMM yyyy')}.</>
                ) : current ? (
                  <>
                    <b dir="auto">{current.name}</b> has no tasks yet. Add sections to it for its main projects, tasks inside them for the major steps, and sub-tasks for the smaller steps.
                  </>
                ) : (
                  'Nothing to show yet.'
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {menu && (
        <Popover anchor={menu.el} onClose={() => setMenu(null)}>
          <Menu>
            {menu.target.kind === 'task' ? (
              <>
                <MenuItem icon={<ExternalLink size={16} />} label="Open task" onClick={() => (openTask(menu.target.id), setMenu(null))} />
                <MenuItem
                  icon={<Diamond size={16} />}
                  label="Make it a one-day milestone"
                  onClick={() => {
                    const t = tasksById.get(menu.target.id);
                    if (t?.due) void setTaskSpan(t.id, null, t.due.date).then((undo) => toast(`"${t.content}" is now a milestone`, undo));
                    setMenu(null);
                  }}
                />
                <MenuSeparator />
                <MenuItem
                  icon={<Eraser size={16} />}
                  label="Remove dates"
                  danger
                  onClick={() => {
                    const t = tasksById.get(menu.target.id);
                    if (t) void setTaskSpan(t.id, null, null).then((undo) => toast(`Removed dates from "${t.content}"`, undo));
                    setMenu(null);
                  }}
                />
              </>
            ) : (
              <MenuItem
                icon={<Eraser size={16} />}
                label="Clear planned dates"
                danger
                onClick={() => {
                  const t = menu.target;
                  const name = nameOf(t);
                  void (t.kind === 'project' ? setProjectSpan : setSectionSpan)(t.id, null, null).then((undo) => toast(`Cleared the plan for "${name}"`, undo));
                  setMenu(null);
                }}
              />
            )}
          </Menu>
        </Popover>
      )}

      {colorMenu && (
        <Popover anchor={colorMenu.el} onClose={() => setColorMenu(null)}>
          <div className="color-grid" role="listbox" aria-label="Colour">
            {(Object.keys(COLORS) as ColorKey[]).map((k) => (
              <button
                key={k}
                type="button"
                className={`color-cell${colorMenu.section.color === k ? ' on' : ''}`}
                title={COLORS[k].name}
                style={{ background: COLORS[k].hex }}
                onClick={() => {
                  void updateSection(colorMenu.section.id, { color: k });
                  setColorMenu(null);
                }}
              />
            ))}
            <button
              type="button"
              className="color-auto"
              onClick={() => {
                void updateSection(colorMenu.section.id, { color: null });
                setColorMenu(null);
              }}
            >
              Automatic
            </button>
          </div>
        </Popover>
      )}
    </div>
  );
}

// ── custom time frame ──────────────────────────────────────────────────────

function customRangeSpan(r: CustomRange): Span {
  const a = r.from <= r.to ? r.from : r.to;
  const b = r.from <= r.to ? r.to : r.from;
  return { start: `${a}-01`, end: toDateStr(endOfMonth(fromDateStr(`${b}-01`))) };
}

const monthLabel = (ym: string) => format(fromDateStr(`${ym}-01`), 'MMM yyyy');

/** "Custom" in the zoom bar: pick the first and last month to fit on screen. */
function RangeButton({ value, today, onChange }: { value: CustomRange | null; today: string; onChange: (r: CustomRange | null) => void }) {
  const pop = usePopover();
  const thisMonth = today.slice(0, 7);
  const plus = (months: number) => format(addMonths(fromDateStr(`${thisMonth}-01`), months), 'yyyy-MM');
  const [from, setFrom] = useState(value?.from ?? thisMonth);
  const [to, setTo] = useState(value?.to ?? plus(11));
  const valid = /^\d{4}-\d{2}$/.test(from) && /^\d{4}-\d{2}$/.test(to) && from <= to;
  const open = (e: ReactMouseEvent<HTMLButtonElement>) => {
    setFrom(value?.from ?? thisMonth);
    setTo(value?.to ?? plus(11));
    pop.toggle(e);
  };
  const pick = (r: CustomRange) => {
    onChange(r);
    pop.close();
  };
  const endOfYear = (offset: number) => `${Number(thisMonth.slice(0, 4)) + offset}-12`;
  return (
    <>
      <button type="button" className={value ? 'on' : ''} title="Choose the months to show" onClick={open}>
        <CalendarRange size={13} /> {value ? `${monthLabel(value.from)} – ${monthLabel(value.to)}` : 'Custom'}
      </button>
      {pop.anchor && (
        <Popover anchor={pop.anchor} onClose={pop.close} placement="bottom-end">
          <div className="range-picker">
            <div className="vo-title">Show the time frame</div>
            <label className="rp-row">
              <span>From</span>
              <input type="month" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="rp-row">
              <span>Until</span>
              <input type="month" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
            </label>
            <div className="rp-quick">
              <button type="button" onClick={() => pick({ from: thisMonth, to: endOfYear(0) })}>
                Until end of {thisMonth.slice(0, 4)}
              </button>
              <button type="button" onClick={() => pick({ from: thisMonth, to: endOfYear(1) })}>
                Until end of {Number(thisMonth.slice(0, 4)) + 1}
              </button>
              <button type="button" onClick={() => pick({ from: thisMonth, to: plus(17) })}>
                Next 18 months
              </button>
            </div>
            <div className="rp-actions">
              {value && (
                <button type="button" className="btn btn-secondary btn-small" onClick={() => (onChange(null), pop.close())}>
                  Clear
                </button>
              )}
              <button type="button" className="btn btn-primary btn-small" disabled={!valid} onClick={() => pick({ from, to })}>
                Show
              </button>
            </div>
          </div>
        </Popover>
      )}
    </>
  );
}
