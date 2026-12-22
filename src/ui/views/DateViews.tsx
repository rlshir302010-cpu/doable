import { addDays, addWeeks, format, startOfWeek } from 'date-fns';
import { CalendarCheck, ChevronLeft, ChevronRight, CircleCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useData } from '../../data/live';
import { rescheduleTasks } from '../../data/repo';
import { addDaysStr, dayHeader, diffDays, fromDateStr, toDateStr, todayStr } from '../../domain/dates';
import { compareTasks, compareWithinDay, visibleRoots } from '../../domain/taskUtils';
import type { Task } from '../../domain/types';
import { useSettings, useViewPrefs } from '../../state/settings';
import { useUI } from '../../state/ui';
import { Popover, usePopover } from '../common/Popover';
import { DatePicker } from '../pickers/DatePicker';
import { TaskList, type ListGroup } from '../task/TaskList';
import { useTaskActions } from '../task/useTaskActions';
import { EmptyState, GroupHeader } from './shared';
import { ViewHeader, ViewOptions } from './ViewHeader';

function useDayCompare(prefsKey: string) {
  const prefs = useViewPrefs(prefsKey);
  return { prefs, cmp: prefs.sort === 'manual' ? compareWithinDay : compareTasks(prefs.sort) };
}

function OverdueHeader({ overdue, collapsed, onToggle }: { overdue: Task[]; collapsed: boolean; onToggle: () => void }) {
  const pop = usePopover();
  const toast = useUI((s) => s.toast);
  return (
    <>
      <GroupHeader
        title="Overdue"
        count={overdue.length}
        collapsed={collapsed}
        onToggle={onToggle}
        actions={
          <button type="button" className="link-btn" onClick={pop.toggle}>
            Reschedule
          </button>
        }
      />
      {pop.anchor && (
        <Popover anchor={pop.anchor} onClose={pop.close} placement="bottom-end">
          <DatePicker
            value={null}
            onChange={async (due) => {
              const undo = await rescheduleTasks(
                overdue.map((t) => t.id),
                due?.date ?? null,
              );
              toast(`${overdue.length} task${overdue.length === 1 ? '' : 's'} rescheduled`, undo);
            }}
            onClose={pop.close}
          />
        </Popover>
      )}
    </>
  );
}

export function TodayView() {
  const { tasks } = useData();
  const { prefs, cmp } = useDayCompare('today');
  const [overdueCollapsed, setOverdueCollapsed] = useState(false);
  const today = todayStr();

  const dated = tasks.filter((t) => t.due && (prefs.showCompleted || !t.completed));
  const overdue = dated.filter((t) => !t.completed && t.due!.date < today);
  const todays = dated.filter((t) => t.due!.date === today);
  const visible = [...overdue, ...todays];
  const roots = new Set(visibleRoots(visible).map((t) => t.id));
  const count = overdue.length + todays.filter((t) => !t.completed).length;

  const groups: ListGroup[] = [];
  if (overdue.length) {
    groups.push({
      id: 'overdue',
      header: <OverdueHeader overdue={overdue} collapsed={overdueCollapsed} onToggle={() => setOverdueCollapsed((c) => !c)} />,
      tasks: overdue.filter((t) => roots.has(t.id)).sort(compareTasks('date')),
      collapsed: overdueCollapsed,
    });
  }
  groups.push({
    id: 'today',
    header: overdue.length ? <GroupHeader title={dayHeader(today)} count={todays.filter((t) => !t.completed).length} /> : undefined,
    tasks: todays.filter((t) => roots.has(t.id)).sort(cmp),
    addDefaults: { due: { date: today, time: null, recurrence: null } },
  });

  return (
    <div className="view">
      <ViewHeader
        title="Today"
        subtitle={
          count > 0 ? (
            <>
              <CircleCheck size={14} /> {count} task{count === 1 ? '' : 's'}
            </>
          ) : null
        }
        actions={<ViewOptions prefsKey="today" />}
      />
      <TaskList groups={groups} visible={visible} showProject showCompleted={prefs.showCompleted} />
      {visible.length === 0 && (
        <EmptyState icon={<CalendarCheck size={48} />} title="You're all done for today!">
          Enjoy the rest of your day, or add something new above.
        </EmptyState>
      )}
    </div>
  );
}

export function UpcomingView() {
  const { tasks, tasksById } = useData();
  const weekStart = useSettings((s) => s.weekStart);
  const { prefs, cmp } = useDayCompare('upcoming');
  const actions = useTaskActions();
  const today = todayStr();
  const [horizon, setHorizon] = useState(28);
  const [selected, setSelected] = useState(today);
  const [weekAnchor, setWeekAnchor] = useState(() => startOfWeek(new Date(), { weekStartsOn: weekStart }));
  const [overdueCollapsed, setOverdueCollapsed] = useState(false);

  const days = useMemo(() => Array.from({ length: horizon }, (_, i) => addDaysStr(today, i)), [horizon, today]);
  const last = days[days.length - 1];
  const active = tasks.filter((t) => t.due && (prefs.showCompleted || !t.completed));
  const overdue = active.filter((t) => !t.completed && t.due!.date < today);
  const inRange = active.filter((t) => t.due!.date >= today && t.due!.date <= last);
  const visible = [...overdue, ...inRange];
  const roots = new Set(visibleRoots(visible).map((t) => t.id));

  const groups: ListGroup[] = [];
  if (overdue.length) {
    groups.push({
      id: 'overdue',
      header: <OverdueHeader overdue={overdue} collapsed={overdueCollapsed} onToggle={() => setOverdueCollapsed((c) => !c)} />,
      tasks: overdue.filter((t) => roots.has(t.id)).sort(compareTasks('date')),
      collapsed: overdueCollapsed,
    });
  }
  for (const d of days) {
    const dayTasks = inRange.filter((t) => t.due!.date === d);
    groups.push({
      id: `day:${d}`,
      header: <GroupHeader id={`day-${d}`} className="day-header" title={dayHeader(d)} count={dayTasks.filter((t) => !t.completed).length} />,
      tasks: dayTasks.filter((t) => roots.has(t.id)).sort(cmp),
      addDefaults: { due: { date: d, time: null, recurrence: null } },
    });
  }

  const goTo = (d: string) => {
    if (d < today) return;
    if (d > last) setHorizon(diffDays(today, d) + 14);
    setSelected(d);
    requestAnimationFrame(() => document.getElementById(`day-${d}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };

  const weekDays = Array.from({ length: 7 }, (_, i) => toDateStr(addDays(weekAnchor, i)));

  return (
    <div className="view">
      <ViewHeader title="Upcoming" actions={<ViewOptions prefsKey="upcoming" />} />
      <div className="upcoming-strip">
        <div className="strip-head">
          <span className="strip-month">{format(weekAnchor, 'MMMM yyyy')}</span>
          <div className="strip-nav">
            <button type="button" className="icon-btn" aria-label="Previous week" disabled={toDateStr(weekAnchor) <= today} onClick={() => setWeekAnchor((w) => addWeeks(w, -1))}>
              <ChevronLeft size={18} />
            </button>
            <button type="button" className="icon-btn" aria-label="Next week" onClick={() => setWeekAnchor((w) => addWeeks(w, 1))}>
              <ChevronRight size={18} />
            </button>
            <button
              type="button"
              className="btn-ghost small"
              onClick={() => {
                setWeekAnchor(startOfWeek(new Date(), { weekStartsOn: weekStart }));
                goTo(today);
              }}
            >
              Today
            </button>
          </div>
        </div>
        <div className="strip-days">
          {weekDays.map((d) => {
            const count = active.filter((t) => !t.completed && t.due!.date === d).length;
            return (
              <button type="button" key={d} className={`strip-day${d === today ? ' today' : ''}${d === selected ? ' selected' : ''}`} disabled={d < today} onClick={() => goTo(d)}>
                <span className="strip-wd">{format(fromDateStr(d), 'EEE')}</span>
                <span className="strip-num">{fromDateStr(d).getDate()}</span>
                <span className={`strip-dot${count ? ' on' : ''}`} />
              </button>
            );
          })}
        </div>
      </div>
      <TaskList
        groups={groups}
        visible={visible}
        showProject
        showCompleted={prefs.showCompleted}
        onMove={(taskId, groupId) => {
          const t = tasksById.get(taskId);
          if (!t || !groupId.startsWith('day:')) return;
          const date = groupId.slice(4);
          if (t.due?.date === date) return;
          void actions.update(t, { due: { date, time: t.due?.time ?? null, recurrence: t.due?.recurrence ?? null } });
        }}
      />
      <button type="button" className="load-more" onClick={() => setHorizon((h) => h + 28)}>
        Show more days
      </button>
    </div>
  );
}
