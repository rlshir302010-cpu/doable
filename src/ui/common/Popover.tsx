import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isInsideNewerLayer, useLayer } from './layers';

export type Placement = 'bottom-start' | 'bottom-end' | 'right-start';

interface PopoverProps {
  anchor: HTMLElement;
  onClose: () => void;
  children: ReactNode;
  placement?: Placement;
  className?: string;
}

/** Floating panel anchored to an element; flips above when there's no room below. */
export function Popover({ anchor, onClose, children, placement = 'bottom-start', className = '' }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const layerId = useLayer(ref, onClose);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const p = el.getBoundingClientRect();
      let top: number;
      let left: number;
      if (placement === 'right-start') {
        top = a.top;
        left = a.right + 4;
        if (left + p.width > window.innerWidth - 8) left = a.left - p.width - 4;
      } else {
        top = a.bottom + 4;
        left = placement === 'bottom-end' ? a.right - p.width : a.left;
        if (top + p.height > window.innerHeight - 8) top = Math.max(8, a.top - p.height - 4);
      }
      top = Math.max(8, Math.min(top, window.innerHeight - p.height - 8));
      left = Math.max(8, Math.min(left, window.innerWidth - p.width - 8));
      setPos({ top, left });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [anchor, placement]);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || anchor.contains(target) || isInsideNewerLayer(target, layerId.current)) return;
      onCloseRef.current();
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  }, [anchor, layerId]);

  return createPortal(
    <div
      ref={ref}
      className={`popover ${className}`}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, visibility: pos ? 'visible' : 'hidden' }}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}

/** `const menu = usePopover(); <button onClick={menu.toggle}/> {menu.anchor && <Popover anchor={menu.anchor} onClose={menu.close}>}` */
export function usePopover() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = useCallback(() => setAnchor(null), []);
  const toggle = useCallback((e: { currentTarget: HTMLElement; stopPropagation?: () => void }) => {
    e.stopPropagation?.();
    const el = e.currentTarget;
    setAnchor((cur) => (cur ? null : el));
  }, []);
  const open = useCallback((el: HTMLElement) => setAnchor(el), []);
  return { anchor, close, toggle, open };
}
