import { LayoutList, SlidersHorizontal, SquareKanban } from 'lucide-react';
import type { ReactNode } from 'react';
import type { SortMode } from '../../domain/taskUtils';
import type { ProjectView } from '../../domain/types';
import { useSettings, useViewPrefs } from '../../state/settings';
import { Popover, usePopover } from '../common/Popover';

interface ViewHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  wide?: boolean;
}

export function ViewHeader({ title, subtitle, actions, wide }: ViewHeaderProps) {
  return (
    <>
      <div className={`view-topbar${wide ? ' wide' : ''}`}>
        <div className="view-topbar-actions">{actions}</div>
      </div>
      <header className="view-header">
        <h1 className="view-title">{title}</h1>
        {subtitle && <div className="view-subtitle">{subtitle}</div>}
      </header>
    </>
  );
}

const SORT_LABELS: Record<SortMode, string> = { manual: 'Default', date: 'Date', priority: 'Priority', name: 'Name' };

interface ViewOptionsProps {
  prefsKey: string;
  layout?: ProjectView;
  onLayout?: (v: ProjectView) => void;
}

/** The "View" button: layout (projects), sorting and show-completed. */
export function ViewOptions({ prefsKey, layout, onLayout }: ViewOptionsProps) {
  const pop = usePopover();
  const prefs = useViewPrefs(prefsKey);
  const setViewPrefs = useSettings((s) => s.setViewPrefs);

  return (
    <>
      <button type="button" className={`btn-ghost${pop.anchor ? ' active' : ''}`} onClick={pop.toggle}>
        <SlidersHorizontal size={16} /> View
      </button>
      {pop.anchor && (
        <Popover anchor={pop.anchor} onClose={pop.close} placement="bottom-end">
          <div className="view-options">
            {layout && onLayout && (
              <>
                <div className="vo-title">Layout</div>
                <div className="vo-layouts">
                  <button type="button" className={layout === 'list' ? 'on' : ''} onClick={() => onLayout('list')}>
                    <LayoutList size={20} /> List
                  </button>
                  <button type="button" className={layout === 'board' ? 'on' : ''} onClick={() => onLayout('board')}>
                    <SquareKanban size={20} /> Board
                  </button>
                </div>
              </>
            )}
            <label className="vo-row">
              <span>Completed tasks</span>
              <input type="checkbox" className="switch" checked={prefs.showCompleted} onChange={(e) => setViewPrefs(prefsKey, { showCompleted: e.target.checked })} />
            </label>
            <label className="vo-row">
              <span>Sort by</span>
              <select value={prefs.sort} onChange={(e) => setViewPrefs(prefsKey, { sort: e.target.value as SortMode })}>
                {(Object.keys(SORT_LABELS) as SortMode[]).map((m) => (
                  <option key={m} value={m}>
                    {SORT_LABELS[m]}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </Popover>
      )}
    </>
  );
}
