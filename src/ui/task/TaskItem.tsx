import { Bell, Calendar, Check, ChevronDown, ChevronRight, Ellipsis, GitBranch, GripVertical, MessageSquare, Pencil, Tag } from 'lucide-react';
import { createContext, useContext, useRef, useState } from 'react';
import { useData } from '../../data/live';
import { updateTask } from '../../data/repo';
import { PRIORITY_COLORS, type ID, type Priority, type Task } from '../../domain/types';
import { useUI } from '../../state/ui';
import { colorHex, DueLabel, ProjectIcon } from '../common/bits';
import { Popover, usePopover } from '../common/Popover';
import type { DragHandleProps } from '../dnd/MultiContainerDnd';
import { DatePicker } from '../pickers/DatePicker';
import { RichText } from './richText';
import { TaskEditor } from './TaskEditor';
import { TaskMenu } from './TaskMenu';
import { useTaskActions } from './useTaskActions';

export interface TaskListContextValue {
  /** Visible sub-tasks by parent id. */
  childrenMap: Map<ID | null, Task[]>;
  showProject: boolean;
  showCompleted: boolean;
}

export const TaskListContext = createContext<TaskListContextValue>({ childrenMap: new Map(), showProject: false, showCompleted: false });

export function TaskCheckbox({ priority, checked, onToggle, size = 18 }: { priority: Priority; checked: boolean; onToggle: () => void; size?: number }) {
  const color = PRIORITY_COLORS[priority];
  return (
    <button
      type="button"
      className={`task-checkbox p${priority}${checked ? ' checked' : ''}`}
      style={{ ['--p-color' as string]: color, width: size, height: size }}
      aria-label={checked ? 'Mark as not completed' : 'Complete task'}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <Check size={size - 6} strokeWidth={3} />
    </button>
  );
}

interface TaskItemProps {
  task: Task;
  handle?: DragHandleProps | null;
  variant?: 'row' | 'card';
  /** Don't draw sub-tasks below the row (the sub-task tree lays them out itself). */
  flat?: boolean;
}

export function TaskItem({ task, handle, variant = 'row', flat = false }: TaskItemProps) {
  const ctx = useContext(TaskListContext);
  const { tasks, projectsById, sectionsById, labels, commentCounts } = useData();
  const openTask = useUI((s) => s.openTask);
  const actions = useTaskActions();
  const [editing, setEditing] = useState(false);
  const [checking, setChecking] = useState(false);
  const menu = usePopover();
  const datePop = usePopover();
  const moreRef = useRef<HTMLButtonElement>(null);

  const visibleChildren = variant === 'row' ? (ctx.childrenMap.get(task.id) ?? []).filter((c) => ctx.showCompleted || !c.completed) : [];
  const allChildren = tasks.filter((t) => t.parentId === task.id);
  const doneChildren = allChildren.filter((c) => c.completed).length;
  const comments = commentCounts.get(task.id) ?? 0;
  const project = projectsById.get(task.projectId);
  const section = task.sectionId ? sectionsById.get(task.sectionId) : undefined;

  if (editing) {
    return (
      <div className="task-edit-wrap">
        <TaskEditor task={task} onClose={() => setEditing(false)} />
      </div>
    );
  }

  const toggle = () => {
    if (task.completed) {
      void actions.uncomplete(task);
      return;
    }
    setChecking(true);
    setTimeout(async () => {
      await actions.complete(task);
      setChecking(false);
    }, 280);
  };

  const rowHandle = variant === 'card' && handle ? { ...handle.attributes, ...handle.listeners } : {};
  const firstLine = task.description.split('\n')[0];

  return (
    <>
      <div
        className={`task-${variant}${task.completed ? ' completed' : ''}${checking ? ' checking' : ''}${menu.anchor || datePop.anchor ? ' menu-open' : ''}`}
        data-task-id={task.id}
        onClick={() => openTask(task.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          if (moreRef.current) menu.open(moreRef.current);
        }}
        {...rowHandle}
      >
        {variant === 'row' && handle && (
          <span className="drag-handle" {...handle.attributes} {...handle.listeners} onClick={(e) => e.stopPropagation()} aria-label="Drag to reorder">
            <GripVertical size={16} />
          </span>
        )}
        {visibleChildren.length > 0 && (
          <button
            type="button"
            className="collapse-toggle"
            aria-label={task.collapsed ? 'Expand sub-tasks' : 'Collapse sub-tasks'}
            onClick={(e) => {
              e.stopPropagation();
              void updateTask(task.id, { collapsed: !task.collapsed });
            }}
          >
            {task.collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
          </button>
        )}
        <TaskCheckbox priority={task.priority} checked={task.completed || checking} onToggle={toggle} />
        <div className="task-body">
          <div className="task-content">
            <RichText text={task.content} />
          </div>
          {firstLine && <div className="task-description">{firstLine}</div>}
          <div className="task-meta">
            {allChildren.length > 0 && (
              <span className="meta-item">
                <GitBranch size={12} /> {doneChildren}/{allChildren.length}
              </span>
            )}
            {task.due && <DueLabel due={task.due} />}
            {task.reminders.length > 0 && (
              <span className="meta-item">
                <Bell size={12} />
              </span>
            )}
            {comments > 0 && (
              <span className="meta-item">
                <MessageSquare size={12} /> {comments}
              </span>
            )}
            {task.labels.map((name) => {
              const label = labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
              return (
                <span key={name} className="meta-item label" style={{ color: label ? colorHex(label.color) : undefined }}>
                  <Tag size={12} /> {name}
                </span>
              );
            })}
            {ctx.showProject && project && (
              <span className="meta-project">
                {project.name}
                {section && ` / ${section.name}`}
                <ProjectIcon project={project} size={12} />
              </span>
            )}
          </div>
        </div>
        <div className="task-actions" onPointerDown={(e) => e.stopPropagation()}>
          {!task.completed && (
            <>
              <button type="button" className="icon-btn" title="Edit" onClick={(e) => (e.stopPropagation(), setEditing(true))}>
                <Pencil size={16} />
              </button>
              <button type="button" className="icon-btn" title="Set due date" onClick={datePop.toggle}>
                <Calendar size={16} />
              </button>
              <button type="button" className="icon-btn" title="Comment" onClick={(e) => (e.stopPropagation(), openTask(task.id, 'comments'))}>
                <MessageSquare size={16} />
              </button>
            </>
          )}
          <button type="button" ref={moreRef} className="icon-btn" title="More actions" onClick={menu.toggle}>
            <Ellipsis size={16} />
          </button>
        </div>
      </div>
      {!flat && visibleChildren.length > 0 && !task.collapsed && (
        <div className="task-children">
          {visibleChildren.map((c) => (
            <TaskItem key={c.id} task={c} />
          ))}
        </div>
      )}
      {menu.anchor && (
        <Popover anchor={menu.anchor} onClose={menu.close} placement="bottom-end">
          <TaskMenu task={task} onEdit={() => setEditing(true)} onClose={menu.close} />
        </Popover>
      )}
      {datePop.anchor && (
        <Popover anchor={datePop.anchor} onClose={datePop.close} placement="bottom-end">
          <DatePicker value={task.due} onChange={(due) => void actions.update(task, { due })} onClose={datePop.close} />
        </Popover>
      )}
    </>
  );
}
