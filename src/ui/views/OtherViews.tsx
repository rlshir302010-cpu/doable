import { format } from 'date-fns';
import { CircleCheck, Droplet, Ellipsis, Heart, Pencil, Plus, Search, Tag, Trash } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useData } from '../../data/live';
import { deleteFilter, deleteLabel, uncompleteTask, updateFilter, updateLabel } from '../../data/repo';
import { dayHeader, toDateStr } from '../../domain/dates';
import { FilterError, matchesFilter, parseFilter, type FilterContext } from '../../domain/filterQuery';
import { compareTasks, visibleRoots, type SortMode } from '../../domain/taskUtils';
import type { Filter, ID, Label, Task } from '../../domain/types';
import { useSettings, useViewPrefs } from '../../state/settings';
import { routeKey, useUI } from '../../state/ui';
import { colorHex, ProjectIcon } from '../common/bits';
import { Menu, MenuItem, MenuSeparator } from '../common/Menu';
import { Popover, usePopover } from '../common/Popover';
import { TaskList, type ListGroup } from '../task/TaskList';
import { EmptyState, GroupHeader } from './shared';
import { ViewHeader, ViewOptions } from './ViewHeader';

/** Views without a manual order fall back to date order for "Default". */
const sortFor = (mode: SortMode) => compareTasks(mode === 'manual' ? 'date' : mode);

export function useFilterContext(): FilterContext {
  const { projectsById, sectionsById } = useData();
  return useMemo(() => ({ now: new Date(), projectsById, sectionsById }), [projectsById, sectionsById]);
}

export function filterTasks(filter: Filter, tasks: Task[], ctx: FilterContext): { groups: { label: string; tasks: Task[] }[]; error: string | null } {
  try {
    const parsed = parseFilter(filter.query, ctx.now);
    return { groups: parsed.groups.map((g) => ({ label: g.label, tasks: tasks.filter((t) => matchesFilter(g.node, t, ctx)) })), error: null };
  } catch (err) {
    return { groups: [], error: err instanceof FilterError ? err.message : String(err) };
  }
}

function LabelOrFilterMenu({ kind, item }: { kind: 'label' | 'filter'; item: Label | Filter }) {
  const menu = usePopover();
  const { openDialog, navigate } = useUI();
  const remove = () =>
    openDialog({
      kind: 'confirm',
      title: `Delete ${kind}?`,
      message: kind === 'label' ? `"${item.name}" will be removed from all tasks.` : `The filter "${item.name}" will be deleted. Your tasks stay as they are.`,
      confirmLabel: 'Delete',
      onConfirm: () => {
        void (kind === 'label' ? deleteLabel(item.id) : deleteFilter(item.id));
        navigate({ view: 'filters-labels' });
      },
    });
  const toggleFavorite = () => void (kind === 'label' ? updateLabel(item.id, { isFavorite: !item.isFavorite }) : updateFilter(item.id, { isFavorite: !item.isFavorite }));
  return (
    <>
      <button type="button" className="icon-btn" aria-label={`${kind} actions`} onClick={menu.toggle}>
        <Ellipsis size={18} />
      </button>
      {menu.anchor && (
        <Popover anchor={menu.anchor} onClose={menu.close} placement="bottom-end">
          <Menu>
            <MenuItem icon={<Pencil size={16} />} label={`Edit ${kind}`} onClick={() => (openDialog({ kind, id: item.id }), menu.close())} />
            <MenuItem icon={<Heart size={16} />} label={item.isFavorite ? 'Remove from favorites' : 'Add to favorites'} onClick={() => (toggleFavorite(), menu.close())} />
            <MenuSeparator />
            <MenuItem icon={<Trash size={16} />} label={`Delete ${kind}`} danger onClick={() => (remove(), menu.close())} />
          </Menu>
        </Popover>
      )}
    </>
  );
}

export function LabelView({ name }: { name: string }) {
  const { tasks, labels } = useData();
  const route = useUI((s) => s.route);
  const prefs = useViewPrefs(routeKey(route));
  const label = labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
  const visible = tasks.filter((t) => (prefs.showCompleted || !t.completed) && t.labels.some((l) => l.toLowerCase() === name.toLowerCase()));
  const roots = visibleRoots(visible).sort(sortFor(prefs.sort));
  return (
    <div className="view">
      <ViewHeader
        title={name}
        actions={
          <>
            <ViewOptions prefsKey={routeKey(route)} />
            {label && <LabelOrFilterMenu kind="label" item={label} />}
          </>
        }
      />
      <TaskList groups={[{ id: 'label', tasks: roots, addDefaults: { labels: [name] } }]} visible={visible} showProject showCompleted={prefs.showCompleted} />
      {roots.length === 0 && <EmptyState icon={<Tag size={48} />} title="No tasks with this label">Add one below, or type @{name} in Quick Add.</EmptyState>}
    </div>
  );
}

export function FilterView({ id }: { id: ID }) {
  const { tasks, filters } = useData();
  const route = useUI((s) => s.route);
  const openDialog = useUI((s) => s.openDialog);
  const prefs = useViewPrefs(routeKey(route));
  const ctx = useFilterContext();
  const filter = filters.find((f) => f.id === id);
  if (!filter) return <EmptyState icon={<Droplet size={48} />} title="This filter no longer exists" />;

  const pool = tasks.filter((t) => prefs.showCompleted || !t.completed);
  const { groups, error } = filterTasks(filter, pool, ctx);
  const visible = [...new Set(groups.flatMap((g) => g.tasks))];
  const listGroups: ListGroup[] = groups.map((g, i) => ({
    id: `g${i}`,
    header: groups.length > 1 ? <GroupHeader title={g.label} count={g.tasks.filter((t) => !t.completed).length} /> : undefined,
    tasks: visibleRoots(g.tasks).sort(sortFor(prefs.sort)),
    addDefaults: i === groups.length - 1 ? {} : undefined,
  }));

  return (
    <div className="view">
      <ViewHeader
        title={filter.name}
        subtitle={<code className="filter-query">{filter.query}</code>}
        actions={
          <>
            <ViewOptions prefsKey={routeKey(route)} />
            <LabelOrFilterMenu kind="filter" item={filter} />
          </>
        }
      />
      {error ? (
        <div className="error-box">
          <strong>This filter has a problem:</strong> {error}
          <button type="button" className="link-btn" onClick={() => openDialog({ kind: 'filter', id: filter.id })}>
            Edit filter
          </button>
        </div>
      ) : (
        <TaskList groups={listGroups} visible={visible} showProject showCompleted={prefs.showCompleted} />
      )}
    </div>
  );
}

export function FiltersLabelsView() {
  const { filters, labels, tasks } = useData();
  const { navigate, openDialog } = useUI();
  const ctx = useFilterContext();
  const active = tasks.filter((t) => !t.completed);
  const [showFilters, setShowFilters] = useState(true);
  const [showLabels, setShowLabels] = useState(true);

  return (
    <div className="view">
      <ViewHeader title="Filters & Labels" />
      <GroupHeader
        title="My Filters"
        collapsed={!showFilters}
        onToggle={() => setShowFilters((v) => !v)}
        actions={
          <button type="button" className="icon-btn" aria-label="Add filter" onClick={() => openDialog({ kind: 'filter' })}>
            <Plus size={18} />
          </button>
        }
      />
      {showFilters && (
        <div className="fl-list">
          {filters.map((f) => {
            const { groups, error } = filterTasks(f, active, ctx);
            const count = new Set(groups.flatMap((g) => g.tasks.map((t) => t.id))).size;
            return (
              <div key={f.id} className="fl-row" onClick={() => navigate({ view: 'filter', id: f.id })}>
                <Droplet size={18} style={{ color: colorHex(f.color) }} />
                <span className="fl-name">{f.name}</span>
                {f.isFavorite && <Heart size={14} className="muted" />}
                <span className="fl-count">{error ? '!' : count || ''}</span>
                <span className="fl-actions" onClick={(e) => e.stopPropagation()}>
                  <LabelOrFilterMenu kind="filter" item={f} />
                </span>
              </div>
            );
          })}
          {filters.length === 0 && <div className="fl-empty">Filters show tasks matching a query, like "today & p1". Create one with +.</div>}
        </div>
      )}
      <GroupHeader
        title="Labels"
        collapsed={!showLabels}
        onToggle={() => setShowLabels((v) => !v)}
        actions={
          <button type="button" className="icon-btn" aria-label="Add label" onClick={() => openDialog({ kind: 'label' })}>
            <Plus size={18} />
          </button>
        }
      />
      {showLabels && (
        <div className="fl-list">
          {labels.map((l) => {
            const count = active.filter((t) => t.labels.some((x) => x.toLowerCase() === l.name.toLowerCase())).length;
            return (
              <div key={l.id} className="fl-row" onClick={() => navigate({ view: 'label', name: l.name })}>
                <Tag size={18} style={{ color: colorHex(l.color) }} />
                <span className="fl-name">{l.name}</span>
                {l.isFavorite && <Heart size={14} className="muted" />}
                <span className="fl-count">{count || ''}</span>
                <span className="fl-actions" onClick={(e) => e.stopPropagation()}>
                  <LabelOrFilterMenu kind="label" item={l} />
                </span>
              </div>
            );
          })}
          {labels.length === 0 && <div className="fl-empty">Labels are tags like @errand. Type @name in Quick Add or create one with +.</div>}
        </div>
      )}
    </div>
  );
}

export function CompletedView() {
  const { completions, projectsById, tasksById } = useData();
  const timeFormat = useSettings((s) => s.timeFormat);
  const [limit, setLimit] = useState(100);
  const sorted = [...completions].sort((a, b) => b.completedAt - a.completedAt);
  const shown = sorted.slice(0, limit);
  const byDay = new Map<string, typeof shown>();
  for (const c of shown) {
    const day = toDateStr(new Date(c.completedAt));
    byDay.set(day, [...(byDay.get(day) ?? []), c]);
  }

  return (
    <div className="view">
      <ViewHeader title="Completed" subtitle={sorted.length ? `${sorted.length} completed task${sorted.length === 1 ? '' : 's'}` : undefined} />
      {[...byDay.entries()].map(([day, entries]) => (
        <section key={day} className="task-group">
          <GroupHeader title={dayHeader(day)} />
          {entries.map((c) => {
            const project = projectsById.get(c.projectId);
            const task = tasksById.get(c.taskId);
            const canUndo = !c.recurring && task?.completed;
            return (
              <div key={c.id} className="completed-row">
                <CircleCheck size={20} className="completed-icon" />
                <div className="completed-body">
                  <div>
                    <span className="muted">You completed a task: </span>
                    <strong>{c.content}</strong>
                  </div>
                  <div className="completed-meta">
                    {format(new Date(c.completedAt), timeFormat === '12h' ? 'h:mm a' : 'HH:mm')}
                    {project && (
                      <span className="meta-project">
                        <ProjectIcon project={project} size={12} /> {project.name}
                      </span>
                    )}
                  </div>
                </div>
                {canUndo && (
                  <button type="button" className="link-btn" onClick={() => void uncompleteTask(c.taskId)}>
                    Uncomplete
                  </button>
                )}
              </div>
            );
          })}
        </section>
      ))}
      {sorted.length > limit && (
        <button type="button" className="load-more" onClick={() => setLimit((l) => l + 100)}>
          Show more
        </button>
      )}
      {sorted.length === 0 && <EmptyState icon={<CircleCheck size={48} />} title="Nothing completed yet">Tasks you check off will show up here.</EmptyState>}
    </div>
  );
}

export function SearchView({ query }: { query: string }) {
  const { tasks } = useData();
  const q = query.trim().toLowerCase();
  const matches = tasks.filter((t) => t.content.toLowerCase().includes(q) || t.description.toLowerCase().includes(q));
  const active = matches.filter((t) => !t.completed);
  const done = matches.filter((t) => t.completed);
  const groups: ListGroup[] = [{ id: 'active', tasks: visibleRoots(active).sort(compareTasks('date')) }];
  if (done.length) groups.push({ id: 'done', header: <GroupHeader title="Completed" count={done.length} />, tasks: done });
  return (
    <div className="view">
      <ViewHeader title={`Search: ${query}`} subtitle={`${matches.length} result${matches.length === 1 ? '' : 's'}`} />
      <TaskList groups={groups} visible={matches} showProject showCompleted />
      {matches.length === 0 && <EmptyState icon={<Search size={48} />} title="No results">Try a different word.</EmptyState>}
    </div>
  );
}
