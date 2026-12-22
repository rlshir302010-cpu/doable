import { Plus } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { useData } from '../../data/live';
import { childrenMap } from '../../domain/taskUtils';
import type { ID, Task } from '../../domain/types';
import type { TaskDefaults } from '../../state/ui';
import { MultiContainerDnd, SortableItem, SortableList } from '../dnd/MultiContainerDnd';
import { TaskEditor } from './TaskEditor';
import { TaskItem, TaskListContext } from './TaskItem';

export function AddTaskButton({ defaults, label = 'Add task' }: { defaults: TaskDefaults; label?: string }) {
  const [open, setOpen] = useState(false);
  if (open) return <TaskEditor defaults={defaults} onClose={() => setOpen(false)} stayOpen />;
  return (
    <button type="button" className="add-task" onClick={() => setOpen(true)}>
      <span className="add-task-icon">
        <Plus size={14} strokeWidth={2.5} />
      </span>
      {label}
    </button>
  );
}

export interface ListGroup {
  /** Unique id; also the drop-target id when dragging between groups. */
  id: string;
  header?: ReactNode;
  /** Top-level tasks of this group, already in display order. */
  tasks: Task[];
  /** Pre-filled values for "Add task"; omit to hide the button. */
  addDefaults?: TaskDefaults;
  collapsed?: boolean;
  /** Shown between the group and the next one (e.g. "Add section"). */
  after?: ReactNode;
}

interface TaskListProps {
  groups: ListGroup[];
  /** Every task visible in this view, used to nest sub-tasks under their parents. */
  visible: Task[];
  showProject?: boolean;
  showCompleted?: boolean;
  /** Enables drag and drop. `orderedIds` is the destination group's order after the drop. */
  onMove?: (taskId: ID, groupId: string, index: number, orderedIds: ID[]) => void;
}

export function TaskList({ groups, visible, showProject = false, showCompleted = false, onMove }: TaskListProps) {
  const { tasksById } = useData();
  const ctx = useMemo(() => ({ childrenMap: childrenMap(visible), showProject, showCompleted }), [visible, showProject, showCompleted]);

  const renderGroup = (g: ListGroup, body: ReactNode) => (
    <section key={g.id} className="task-group">
      {g.header}
      {!g.collapsed && (
        <>
          {body}
          {g.addDefaults && <AddTaskButton defaults={g.addDefaults} />}
        </>
      )}
      {g.after}
    </section>
  );

  if (!onMove) {
    return (
      <TaskListContext.Provider value={ctx}>
        {groups.map((g) =>
          renderGroup(
            g,
            <div className="task-list">
              {g.tasks.map((t) => (
                <TaskItem key={t.id} task={t} />
              ))}
            </div>,
          ),
        )}
      </TaskListContext.Provider>
    );
  }

  const containers = groups.map((g) => ({ id: g.id, items: g.collapsed ? [] : g.tasks.map((t) => t.id) }));
  return (
    <TaskListContext.Provider value={ctx}>
      <MultiContainerDnd
        containers={containers}
        onMove={onMove}
        renderOverlay={(id) => {
          const t = tasksById.get(id);
          return t ? <TaskItem task={t} /> : null;
        }}
      >
        {(items) =>
          groups.map((g) => {
            const ids = items.get(g.id) ?? [];
            // The whole group (header, rows, "Add task") accepts drops, so empty days/sections are easy targets.
            return (
              <SortableList key={g.id} id={g.id} items={ids} className="task-group">
                {g.header}
                {!g.collapsed && (
                  <>
                    <div className="task-list">
                      {ids.map((id) => {
                        const t = tasksById.get(id);
                        if (!t) return null;
                        return <SortableItem key={id} id={id}>{(handle) => <TaskItem task={t} handle={handle} />}</SortableItem>;
                      })}
                    </div>
                    {g.addDefaults && <AddTaskButton defaults={g.addDefaults} />}
                  </>
                )}
                {g.after}
              </SortableList>
            );
          })
        }
      </MultiContainerDnd>
    </TaskListContext.Provider>
  );
}
