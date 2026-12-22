import { closestCenter, DndContext, DragOverlay, PointerSensor, useSensor, useSensors, type DragEndEvent, type DragMoveEvent, type DragOverEvent, type DragStartEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { CornerLeftUp } from 'lucide-react';
import { useMemo, useState, type CSSProperties } from 'react';
import { useData } from '../../data/live';
import { flattenTree, OUTSIDE, placementFor, projectDepth, withoutDescendants, type FlatRow } from '../../domain/subtaskTree';
import { childrenMap } from '../../domain/taskUtils';
import type { ID, Task } from '../../domain/types';
import { TaskItem, TaskListContext } from './TaskItem';
import { useTaskActions } from './useTaskActions';

/** Horizontal distance for one nesting level (same as .task-children). */
const INDENT = 30;

interface Projection {
  rows: FlatRow[];
  index: number;
  depth: number;
}

/**
 * The opened task's sub-tasks as one tree. Drag a row up/down to reorder it, and left/right to
 * change its level: right makes it a sub-task of the row above, left lifts it a level, and far
 * left takes it out of the opened task altogether (it lands right after it).
 */
export function SubtaskTree({ root, visible, showCompleted }: { root: Task; visible: Task[]; showCompleted: boolean }) {
  const { tasks: all, tasksById } = useData();
  const actions = useTaskActions();
  const [activeId, setActiveId] = useState<ID | null>(null);
  const [overId, setOverId] = useState<ID | null>(null);
  const [offsetX, setOffsetX] = useState(0);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const ctx = useMemo(() => ({ childrenMap: childrenMap(visible), showProject: false, showCompleted }), [visible, showCompleted]);
  const flat = useMemo(() => flattenTree(root.id, visible), [root.id, visible]);
  const rows = useMemo(() => (activeId ? withoutDescendants(flat, activeId) : flat), [flat, activeId]);
  const ids = useMemo(() => rows.map((r) => r.task.id), [rows]);

  const projection = useMemo((): Projection | null => {
    if (!activeId || !overId) return null;
    const from = ids.indexOf(activeId);
    const to = ids.indexOf(overId);
    if (from < 0 || to < 0) return null;
    const moved = arrayMove(rows, from, to);
    return { rows: moved, index: to, depth: projectDepth(moved, to, rows[from].depth + Math.round(offsetX / INDENT)) };
  }, [activeId, overId, ids, rows, offsetX]);

  const reset = () => {
    setActiveId(null);
    setOverId(null);
    setOffsetX(0);
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    setActiveId(String(active.id));
    setOverId(String(active.id));
  };
  const onDragMove = ({ delta }: DragMoveEvent) => setOffsetX(delta.x);
  const onDragOver = ({ over }: DragOverEvent) => setOverId(over ? String(over.id) : null);

  const onDragEnd = (_e: DragEndEvent) => {
    const p = projection;
    const id = activeId;
    reset();
    if (!p || !id) return;
    const t = tasksById.get(id);
    if (!t) return;
    const original = flat.find((r) => r.task.id === id);
    if (original && p.depth === original.depth && ids.indexOf(id) === p.index) return;

    const { parentId, order } = placementFor(p.rows, p.index, p.depth, root, all);
    const newParent = parentId ? tasksById.get(parentId) : undefined;
    let message: string | undefined;
    if (p.depth === OUTSIDE) message = `Moved out of “${root.content}”`;
    else if (parentId !== t.parentId) message = parentId === root.id ? `Now a sub-task of “${root.content}”` : `Now a sub-task of “${newParent?.content ?? ''}”`;
    // Open a collapsed new parent so the task doesn't seem to vanish.
    if (newParent && newParent.id !== root.id && newParent.collapsed) void actions.update(newParent, { collapsed: false });
    void actions.update(t, { parentId, order }, message);
  };

  const active = activeId ? tasksById.get(activeId) : undefined;
  const movingCount = activeId ? flat.length - rows.length : 0;

  return (
    <TaskListContext.Provider value={ctx}>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={onDragStart} onDragMove={onDragMove} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={reset}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <div className="task-list subtask-tree">
            {rows.map((r) => {
              const isActive = r.task.id === activeId;
              const depth = isActive && projection ? projection.depth : r.depth;
              return <TreeRow key={r.task.id} task={r.task} depth={depth} />;
            })}
          </div>
        </SortableContext>
        <DragOverlay dropAnimation={null}>
          {active ? (
            <div className="drag-overlay">
              <TaskItem task={active} flat />
              {movingCount > 0 && <span className="drag-count">+{movingCount} sub-task{movingCount > 1 ? 's' : ''}</span>}
              {projection?.depth === OUTSIDE && (
                <div className="tree-outside-hint">
                  <CornerLeftUp size={14} /> Release to take it out of “{root.content}”
                </div>
              )}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </TaskListContext.Provider>
  );
}

function TreeRow({ task, depth }: { task: Task; depth: number }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id });
  const style: CSSProperties = { transform: CSS.Translate.toString(transform), transition, marginLeft: Math.max(depth, 0) * INDENT };
  return (
    <div ref={setNodeRef} style={style} className={`tree-row${isDragging ? ' tree-ghost' : ''}${depth === OUTSIDE ? ' tree-outside' : ''}`}>
      <TaskItem task={task} flat handle={{ attributes: attributes as unknown as Record<string, unknown>, listeners: listeners as Record<string, unknown> | undefined }} />
    </div>
  );
}
