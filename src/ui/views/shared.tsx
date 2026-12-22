import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { keyBetween } from '../../domain/ordering';
import type { ID, Task } from '../../domain/types';

interface GroupHeaderProps {
  title: ReactNode;
  count?: number;
  collapsed?: boolean;
  onToggle?: () => void;
  actions?: ReactNode;
  id?: string;
  className?: string;
}

export function GroupHeader({ title, count, collapsed, onToggle, actions, id, className = '' }: GroupHeaderProps) {
  return (
    <div className={`group-header ${className}`} id={id}>
      {onToggle && (
        <button type="button" className="collapse-toggle" onClick={onToggle} aria-label={collapsed ? 'Expand' : 'Collapse'}>
          {collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
        </button>
      )}
      <span className="group-title">{title}</span>
      {count !== undefined && count > 0 && <span className="group-count">{count}</span>}
      {actions && <div className="group-actions">{actions}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-icon">{icon}</div>
      <div className="empty-title">{title}</div>
      {children && <div className="empty-text">{children}</div>}
    </div>
  );
}

/** Order key for the item that ended up at `index` of `orderedIds` after a drag. */
export function orderAt(orderedIds: ID[], index: number, tasksById: Map<ID, Task>): string {
  const prev = index > 0 ? tasksById.get(orderedIds[index - 1])?.order : null;
  const next = index < orderedIds.length - 1 ? tasksById.get(orderedIds[index + 1])?.order : null;
  return keyBetween(prev ?? null, next ?? null);
}
