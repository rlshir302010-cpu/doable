import { format } from 'date-fns';
import { Bell, Calendar, ChevronDown, ChevronRight, Ellipsis, Plus, Tag, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useData } from '../../data/live';
import { addComment, deleteComment, updateComment } from '../../data/repo';
import { descendantsOf } from '../../domain/taskUtils';
import type { Comment, ID, Task } from '../../domain/types';
import { useSettings } from '../../state/settings';
import { useUI } from '../../state/ui';
import { colorHex, DueLabel, PriorityFlag, ProjectIcon } from '../common/bits';
import { useLayer } from '../common/layers';
import { Modal } from '../common/Modal';
import { Popover, usePopover } from '../common/Popover';
import { DatePicker } from '../pickers/DatePicker';
import { describeReminder, LabelPicker, PriorityPicker, ProjectPicker, ReminderPicker } from '../pickers/Pickers';
import { RichText } from './richText';
import { TaskCheckbox } from './TaskItem';
import { TaskMenu } from './TaskMenu';
import { SubtaskTree } from './SubtaskTree';
import { AddTaskButton } from './TaskList';
import { useTaskActions } from './useTaskActions';

/** A textarea that looks like plain text until focused; saves on blur/Enter, Escape reverts. */
function InlineText({ value, onSave, className, placeholder, multiline }: { value: string; onSave: (v: string) => void; className: string; placeholder: string; multiline?: boolean }) {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!focused) setDraft(value);
  }, [value, focused]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);
  useLayer(
    ref,
    () => {
      setDraft(value);
      ref.current?.blur();
    },
    focused,
  );
  const commit = () => {
    const v = multiline ? draft.trimEnd() : draft.trim();
    if (v !== value && (multiline || v)) onSave(v);
    else setDraft(value);
  };
  return (
    <textarea
      ref={ref}
      rows={1}
      className={className}
      placeholder={placeholder}
      value={draft}
      onChange={(e) => setDraft(multiline ? e.target.value : e.target.value.replace(/\n/g, ' '))}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (!multiline || e.ctrlKey)) {
          e.preventDefault();
          ref.current?.blur();
        }
      }}
    />
  );
}

function SideField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="td-field">
      <div className="td-field-label">{label}</div>
      {children}
    </div>
  );
}

function CommentItem({ comment }: { comment: Comment }) {
  const timeFormat = useSettings((s) => s.timeFormat);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.content);
  return (
    <div className="comment">
      <div className="avatar">Y</div>
      <div className="comment-body">
        <div className="comment-head">
          <strong>You</strong>
          <span className="muted">{format(new Date(comment.createdAt), timeFormat === '12h' ? 'MMM d h:mm a' : 'MMM d HH:mm')}</span>
          {!editing && (
            <span className="comment-actions">
              <button type="button" className="link-btn" onClick={() => setEditing(true)}>
                Edit
              </button>
              <button type="button" className="link-btn danger" onClick={() => void deleteComment(comment.id)}>
                Delete
              </button>
            </span>
          )}
        </div>
        {editing ? (
          <div className="comment-edit">
            <textarea autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} />
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => (setDraft(comment.content), setEditing(false))}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!draft.trim()}
                onClick={() => {
                  void updateComment(comment.id, draft.trim());
                  setEditing(false);
                }}
              >
                Save
              </button>
            </div>
          </div>
        ) : (
          <div className="comment-text">
            {comment.content.split('\n').map((line, i) => (
              <div key={i}>
                <RichText text={line} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function TaskDetail({ taskId }: { taskId: ID }) {
  const { tasksById, tasks, projectsById, sectionsById, comments, labels, inbox } = useData();
  const openTask = useUI((s) => s.openTask);
  const focus = useUI((s) => s.openTaskFocus);
  const timeFormat = useSettings((s) => s.timeFormat);
  const actions = useTaskActions();
  const [showSubtasks, setShowSubtasks] = useState(true);
  const [showCompletedSubs, setShowCompletedSubs] = useState(false);
  const [comment, setComment] = useState('');
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const moreMenu = usePopover();
  const projectPop = usePopover();
  const datePop = usePopover();
  const prioPop = usePopover();
  const labelPop = usePopover();
  const reminderPop = usePopover();

  useEffect(() => {
    if (focus === 'comments') commentRef.current?.focus();
  }, [focus, taskId]);

  const task = tasksById.get(taskId);
  useEffect(() => {
    if (!task) openTask(null);
  }, [task, openTask]);
  if (!task) return null;

  const close = () => openTask(null);
  const project = projectsById.get(task.projectId) ?? inbox;
  const section = task.sectionId ? sectionsById.get(task.sectionId) : undefined;
  const parent = task.parentId ? tasksById.get(task.parentId) : undefined;
  const allDescendants = descendantsOf(task.id, tasks);
  const directChildren = tasks.filter((t) => t.parentId === task.id);
  const doneChildren = directChildren.filter((t) => t.completed).length;
  const visibleSubs = allDescendants.filter((t) => showCompletedSubs || !t.completed);
  const taskComments = comments.filter((c) => c.taskId === task.id);
  const update = (patch: Partial<Task>) => void actions.update(task, patch);

  const submitComment = () => {
    if (!comment.trim()) return;
    void addComment(task.id, comment.trim());
    setComment('');
  };

  return (
    <Modal onClose={close} className="task-detail" label="Task details">
      <div className="td-header">
        <div className="td-breadcrumb">
          <ProjectIcon project={project} size={14} />
          <span>{project.name}</span>
          {section && <span className="muted">/ {section.name}</span>}
        </div>
        <div className="td-header-actions">
          <button type="button" className="icon-btn" aria-label="More actions" onClick={moreMenu.toggle}>
            <Ellipsis size={18} />
          </button>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
            <X size={18} />
          </button>
        </div>
      </div>

      <div className="td-body">
        <div className="td-main">
          {parent && (
            <button type="button" className="td-parent" onClick={() => openTask(parent.id)}>
              <ChevronRight size={12} /> Sub-task of <strong>{parent.content}</strong>
            </button>
          )}
          <div className="td-title-row">
            <TaskCheckbox priority={task.priority} checked={task.completed} size={22} onToggle={() => void (task.completed ? actions.uncomplete(task) : actions.complete(task))} />
            <div className="td-texts">
              <InlineText className={`td-title${task.completed ? ' done' : ''}`} value={task.content} placeholder="Task name" onSave={(content) => update({ content })} />
              <InlineText className="td-description" value={task.description} placeholder="Description" multiline onSave={(description) => update({ description })} />
            </div>
          </div>

          <div className="td-section">
            <button type="button" className="td-section-head" onClick={() => setShowSubtasks((s) => !s)}>
              {showSubtasks ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              Sub-tasks
              {directChildren.length > 0 && (
                <span className="muted">
                  {doneChildren}/{directChildren.length}
                </span>
              )}
            </button>
            {showSubtasks && (
              <div className="td-subtasks">
                <SubtaskTree root={task} visible={visibleSubs} showCompleted={showCompletedSubs} />
                <AddTaskButton label="Add sub-task" defaults={{ parentId: task.id, projectId: task.projectId, sectionId: task.sectionId }} />
                {doneChildren > 0 && (
                  <button type="button" className="link-btn small" onClick={() => setShowCompletedSubs((s) => !s)}>
                    {showCompletedSubs ? 'Hide completed' : `Show ${doneChildren} completed`}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="td-section">
            <div className="td-section-head static">
              Comments {taskComments.length > 0 && <span className="muted">{taskComments.length}</span>}
            </div>
            {taskComments.map((c) => (
              <CommentItem key={c.id} comment={c} />
            ))}
            <div className="comment-composer">
              <div className="avatar">Y</div>
              <div className="composer-box">
                <textarea
                  ref={commentRef}
                  placeholder="Comment"
                  rows={comment ? 3 : 1}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      submitComment();
                    }
                  }}
                />
                {comment && (
                  <div className="form-actions">
                    <button type="button" className="btn btn-secondary" onClick={() => setComment('')}>
                      Cancel
                    </button>
                    <button type="button" className="btn btn-primary" onClick={submitComment}>
                      Comment
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        <aside className="td-side">
          <SideField label="Project">
            <button type="button" className="td-value" onClick={projectPop.toggle}>
              <ProjectIcon project={project} size={14} /> {project.name}
              {section && <span className="muted"> / {section.name}</span>}
            </button>
          </SideField>
          <SideField label="Date">
            <button type="button" className="td-value" onClick={datePop.toggle}>
              {task.due ? <DueLabel due={task.due} /> : (
                <span className="muted">
                  <Calendar size={14} /> No date
                </span>
              )}
            </button>
            {task.due?.recurrence && <div className="td-hint">Repeats {task.due.recurrence.text}</div>}
          </SideField>
          <SideField label="Priority">
            <button type="button" className="td-value" onClick={prioPop.toggle}>
              <PriorityFlag priority={task.priority} size={14} /> P{task.priority}
            </button>
          </SideField>
          <SideField label="Labels">
            <div className="td-labels">
              {task.labels.map((l) => {
                const label = labels.find((x) => x.name.toLowerCase() === l.toLowerCase());
                return (
                  <span key={l} className="label-pill" style={{ color: label ? colorHex(label.color) : undefined }}>
                    <Tag size={12} /> {l}
                    <button type="button" aria-label={`Remove ${l}`} onClick={() => update({ labels: task.labels.filter((x) => x !== l) })}>
                      <X size={12} />
                    </button>
                  </span>
                );
              })}
              <button type="button" className="icon-btn" aria-label="Add label" onClick={labelPop.toggle}>
                <Plus size={16} />
              </button>
            </div>
          </SideField>
          <SideField label="Reminders">
            <button type="button" className="td-value" onClick={reminderPop.toggle}>
              <Bell size={14} />
              {task.reminders.length ? (
                <span>{task.reminders.map((r) => describeReminder(r, task.due, timeFormat)).join(', ')}</span>
              ) : (
                <span className="muted">Add reminder</span>
              )}
            </button>
          </SideField>
          <div className="td-created">Created {format(new Date(task.createdAt), 'MMM d, yyyy')}</div>
        </aside>
      </div>

      {moreMenu.anchor && (
        <Popover anchor={moreMenu.anchor} onClose={moreMenu.close} placement="bottom-end">
          <TaskMenu task={task} onEdit={() => document.querySelector<HTMLTextAreaElement>('.td-title')?.focus()} onClose={moreMenu.close} />
        </Popover>
      )}
      {projectPop.anchor && (
        <Popover anchor={projectPop.anchor} onClose={projectPop.close} placement="bottom-end">
          <ProjectPicker projectId={task.projectId} sectionId={task.sectionId} onChange={(projectId, sectionId) => (update({ projectId, sectionId }), projectPop.close())} />
        </Popover>
      )}
      {datePop.anchor && (
        <Popover anchor={datePop.anchor} onClose={datePop.close} placement="bottom-end">
          <DatePicker value={task.due} onChange={(due) => update({ due })} onClose={datePop.close} />
        </Popover>
      )}
      {prioPop.anchor && (
        <Popover anchor={prioPop.anchor} onClose={prioPop.close} placement="bottom-end">
          <PriorityPicker value={task.priority} onChange={(priority) => (update({ priority }), prioPop.close())} />
        </Popover>
      )}
      {labelPop.anchor && (
        <Popover anchor={labelPop.anchor} onClose={labelPop.close} placement="bottom-end">
          <LabelPicker value={task.labels} onChange={(ls) => update({ labels: ls })} />
        </Popover>
      )}
      {reminderPop.anchor && (
        <Popover anchor={reminderPop.anchor} onClose={reminderPop.close} placement="bottom-end">
          <ReminderPicker value={task.reminders} due={task.due} onChange={(reminders) => update({ reminders })} />
        </Popover>
      )}
    </Modal>
  );
}
