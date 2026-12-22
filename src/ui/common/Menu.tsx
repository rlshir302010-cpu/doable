import type { ReactNode } from 'react';
import { Check } from 'lucide-react';

export function Menu({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`menu ${className}`} role="menu">
      {children}
    </div>
  );
}

interface MenuItemProps {
  icon?: ReactNode;
  label: ReactNode;
  hint?: ReactNode;
  /** Receives the clicked item, e.g. to anchor a sub-menu to it. */
  onClick: (el: HTMLElement) => void;
  danger?: boolean;
  checked?: boolean;
  active?: boolean;
}

export function MenuItem({ icon, label, hint, onClick, danger, checked, active }: MenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`menu-item${danger ? ' danger' : ''}${active ? ' active' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e.currentTarget);
      }}
    >
      {icon !== undefined && <span className="menu-icon">{icon}</span>}
      <span className="menu-label">{label}</span>
      {hint && <span className="menu-hint">{hint}</span>}
      {checked && <Check size={16} className="menu-check" />}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="menu-sep" />;
}

export function MenuHeading({ children }: { children: ReactNode }) {
  return <div className="menu-heading">{children}</div>;
}
