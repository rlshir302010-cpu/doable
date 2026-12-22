import { ArrowRight, CalendarArrowUp, CalendarX, Copy, Ellipsis, MessageSquare, Pencil, Sofa, Sun, Sunrise, Trash } from 'lucide-react';
import { useData } from '../../data/live';
import { addDaysStr, todayStr } from '../../domain/dates';
import type { Priority, Task } from '../../domain/types';
import { useUI } from '../../state/ui';
import { PriorityFlag } from '../common/bits';
import { Menu, MenuItem, MenuSeparator } from '../common/Menu';
import { Popover, usePopover } from '../common/Popover';
import { DatePicker } from '../pickers/DatePicker';
import { ProjectPicker } from '../pickers/Pickers';
import { useTaskActions } from './useTaskActions';

interface TaskMenuProps {
  task: Task;
  onEdit: () => void;
  onClose: () => void;
}

/** The "…" / right-click menu of a task. */
export function TaskMenu({ task, onEdit, onClose }: TaskMenuProps) {
  const actions = useTaskActions();
  const openTask = useUI((s) => s.openTask);
  const { projectsById } = useData();
  const moreDates = usePopover();
  const moveTo = usePopover();

  const today = todayStr();
  const dow = new Date().getDay();
  const weekend = addDaysStr(today, dow === 6 || dow === 0 ? 0 : 6 - dow);
  const nextWeek = addDaysStr(today, (8 - dow) % 7 || 7);
  const setDate = (date: string | null) => {
    void actions.update(task, { due: date ? { date, time: task.due?.time ?? null, recurrence: task.due?.recurrence ?? null } : null });
    onClose();
  };

  return (
    <Menu className="task-menu">
      <MenuItem icon={<Pencil size={16} />} label="Edit" onClick={() => (onEdit(), onClose())} />
      <MenuItem icon={<MessageSquare size={16} />} label="Comment" onClick={() => (openTask(task.id, 'comments'), onClose())} />
      <MenuSeparator />
      <div className="menu-heading">Date</div>
      <div className="menu-icon-row">
        <button type="button" title="Today" className="qt-today" onClick={() => setDate(today)}>
          <Sun size={18} />
        </button>
        <button type="button" title="Tomorrow" className="qt-tomorrow" onClick={() => setDate(addDaysStr(today, 1))}>
          <Sunrise size={18} />
        </button>
        <button type="button" title="This weekend" className="qt-weekend" onClick={() => setDate(weekend)}>
          <Sofa size={18} />
        </button>
        <button type="button" title="Next week" className="qt-week" onClick={() => setDate(nextWeek)}>
          <CalendarArrowUp size={18} />
        </button>
        {task.due && (
          <button type="button" title="No date" className="qt-none" onClick={() => setDate(null)}>
            <CalendarX size={18} />
          </button>
        )}
        <button type="button" title="More dates" className="qt-none" onClick={moreDates.toggle}>
          <Ellipsis size={18} />
        </button>
      </div>
      <div className="menu-heading">Priority</div>
      <div className="menu-icon-row">
        {([1, 2, 3, 4] as Priority[]).map((p) => (
          <button
            type="button"
            key={p}
            title={`Priority ${p}`}
            className={task.priority === p ? 'selected' : ''}
            onClick={() => {
              void actions.update(task, { priority: p });
              onClose();
            }}
          >
            <PriorityFlag priority={p} size={18} />
          </button>
        ))}
      </div>
      <MenuSeparator />
      <MenuItem icon={<ArrowRight size={16} />} label="Move to…" onClick={moveTo.open} />
      <MenuItem icon={<Copy size={16} />} label="Duplicate" onClick={() => (void actions.duplicate(task), onClose())} />
      <MenuSeparator />
      <MenuItem icon={<Trash size={16} />} label="Delete" danger onClick={() => (void actions.remove(task), onClose())} />

      {moreDates.anchor && (
        <Popover anchor={moreDates.anchor} onClose={moreDates.close} placement="right-start">
          <DatePicker
            value={task.due}
            onChange={(due) => void actions.update(task, { due })}
            onClose={() => {
              moreDates.close();
              onClose();
            }}
          />
        </Popover>
      )}
      {moveTo.anchor && (
        <Popover anchor={moveTo.anchor} onClose={moveTo.close} placement="right-start">
          <ProjectPicker
            projectId={task.projectId}
            sectionId={task.sectionId}
            onChange={(projectId, sectionId) => {
              void actions.update(task, { projectId, sectionId }, `Moved to ${projectsById.get(projectId)?.name ?? 'project'}`);
              moveTo.close();
              onClose();
            }}
          />
        </Popover>
      )}
    </Menu>
  );
}
