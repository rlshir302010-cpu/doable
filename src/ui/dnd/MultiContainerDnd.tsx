import {
  closestCenter,
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy, type SortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { createContext, useContext, useMemo, useState, type CSSProperties, type ReactNode } from 'react';

export interface DndContainer {
  id: string;
  items: string[];
}

interface MultiContainerDndProps {
  containers: DndContainer[];
  /** Called once when an item is dropped in a new position. `items` is the destination list after the move. */
  onMove: (itemId: string, containerId: string, index: number, items: string[]) => void;
  renderOverlay: (itemId: string) => ReactNode;
  children: (items: Map<string, string[]>) => ReactNode;
}

/** Which list the dragged item would land in, so that list can highlight itself. */
const DropTargetContext = createContext<{ target: string | null; source: string | null }>({ target: null, source: null });

/**
 * Sortable lists that items can also be dragged between (sections, board columns, Upcoming days).
 * Within a list the rows make room live; across lists the target list is highlighted and the item
 * is inserted on drop. (Moving it live between lists shifts the layout under the pointer, which
 * made drops cascade into later lists.)
 */
export function MultiContainerDnd({ containers, onMove, renderOverlay, children }: MultiContainerDndProps) {
  const items = useMemo(() => new Map(containers.map((c) => [c.id, c.items])), [containers]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ target: string | null; source: string | null }>({ target: null, source: null });

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const containerOf = (id: UniqueIdentifier): string | undefined => {
    const key = String(id);
    if (items.has(key)) return key;
    for (const [cid, arr] of items) if (arr.includes(key)) return cid;
    return undefined;
  };

  const collision: CollisionDetection = (args) => {
    const pointer = pointerWithin(args);
    const hits = pointer.length ? pointer : rectIntersection(args);
    const itemHit = hits.find((h) => !items.has(String(h.id)));
    if (itemHit) return [itemHit];
    const containerHit = hits.find((h) => items.has(String(h.id)));
    if (!containerHit) return [];
    const ids = items.get(String(containerHit.id)) ?? [];
    if (ids.length) {
      const within = closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => ids.includes(String(c.id))) });
      if (within.length) return [within[0]];
    }
    return [containerHit];
  };

  const reset = () => {
    setActiveId(null);
    setDrop({ target: null, source: null });
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    setActiveId(String(active.id));
    const source = containerOf(active.id) ?? null;
    setDrop({ target: source, source });
  };

  const onDragOver = ({ over }: DragOverEvent) => {
    const target = over ? (containerOf(over.id) ?? null) : null;
    setDrop((d) => (d.target === target ? d : { ...d, target }));
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const id = String(active.id);
    const from = containerOf(id);
    const to = over ? containerOf(over.id) : undefined;
    reset();
    if (!over || !from || !to) return;

    let arr: string[];
    if (from === to) {
      const list = items.get(to)!;
      const oldIndex = list.indexOf(id);
      const overIndex = over.id === to ? list.length - 1 : list.indexOf(String(over.id));
      if (overIndex < 0 || overIndex === oldIndex) return;
      arr = arrayMove(list, oldIndex, overIndex);
    } else {
      arr = [...items.get(to)!];
      const overIndex = arr.indexOf(String(over.id));
      const translated = active.rect.current.translated;
      const below = translated && over.rect ? translated.top + translated.height / 2 > over.rect.top + over.rect.height / 2 : true;
      arr.splice(overIndex >= 0 ? overIndex + (below ? 1 : 0) : arr.length, 0, id);
    }
    onMove(id, to, arr.indexOf(id), arr);
  };

  return (
    <DndContext sensors={sensors} collisionDetection={collision} onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={reset}>
      <DropTargetContext.Provider value={drop}>{children(items)}</DropTargetContext.Provider>
      <DragOverlay dropAnimation={null}>{activeId ? <div className="drag-overlay">{renderOverlay(activeId)}</div> : null}</DragOverlay>
    </DndContext>
  );
}

/** One list (section, column, day). The whole element accepts drops, so empty lists are easy targets. */
export function SortableList({ id, items, strategy = verticalListSortingStrategy, className, children }: { id: string; items: string[]; strategy?: SortingStrategy; className?: string; children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id });
  const drop = useContext(DropTargetContext);
  const highlighted = drop.target === id && drop.source !== id;
  return (
    <SortableContext id={id} items={items} strategy={strategy}>
      <div ref={setNodeRef} className={`${className ?? ''}${highlighted ? ' drop-over' : ''}`}>
        {children}
      </div>
    </SortableContext>
  );
}

export interface DragHandleProps {
  attributes: Record<string, unknown>;
  listeners: Record<string, unknown> | undefined;
}

/** A draggable item. `handle` goes on the grip element; the whole item moves. */
export function SortableItem({ id, disabled, children }: { id: string; disabled?: boolean; children: (handle: DragHandleProps | null, dragging: boolean) => ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  const style: CSSProperties = { transform: CSS.Translate.toString(transform), transition };
  return (
    <div ref={setNodeRef} style={style} className={isDragging ? 'sortable-dragging' : undefined}>
      {children(disabled ? null : { attributes: attributes as unknown as Record<string, unknown>, listeners: listeners as Record<string, unknown> | undefined }, isDragging)}
    </div>
  );
}
