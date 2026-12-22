import { useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { hasNewerLayer, useLayer } from './layers';

interface ModalProps {
  onClose: () => void;
  children: ReactNode;
  className?: string;
  /** "top" places the dialog near the top of the window (Quick Add, Search). */
  align?: 'center' | 'top';
  label?: string;
}

export function Modal({ onClose, children, className = '', align = 'center', label }: ModalProps) {
  const ref = useRef<HTMLDivElement>(null);
  const layerId = useLayer(ref, onClose);
  return createPortal(
    <div
      className={`modal-backdrop align-${align}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !hasNewerLayer(layerId.current)) onClose();
      }}
    >
      <div ref={ref} className={`modal ${className}`} role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
