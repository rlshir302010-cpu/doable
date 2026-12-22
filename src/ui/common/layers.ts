import { useEffect, useRef, type RefObject } from 'react';

/**
 * Stack of open overlays (modals, popovers, editors). Escape closes only the top one,
 * and a click inside a newer overlay doesn't count as "outside" an older one.
 */
interface Layer {
  id: number;
  ref: RefObject<HTMLElement | null>;
  onEscape?: () => void;
}

const stack: Layer[] = [];
let seq = 0;

if (typeof document !== 'undefined') {
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape') return;
      const top = [...stack].reverse().find((l) => l.onEscape);
      if (!top) return;
      e.preventDefault();
      e.stopPropagation();
      top.onEscape!();
    },
    true,
  );
}

export function useLayer(ref: RefObject<HTMLElement | null>, onEscape?: () => void, active = true): RefObject<number> {
  const escRef = useRef(onEscape);
  escRef.current = onEscape;
  const idRef = useRef(0);
  useEffect(() => {
    if (!active) return;
    const id = ++seq;
    idRef.current = id;
    stack.push({ id, ref, onEscape: () => escRef.current?.() });
    return () => {
      const i = stack.findIndex((l) => l.id === id);
      if (i >= 0) stack.splice(i, 1);
    };
  }, [active, ref]);
  return idRef;
}

export function isInsideNewerLayer(target: Node, id: number): boolean {
  const i = stack.findIndex((l) => l.id === id);
  return stack.slice(i + 1).some((l) => l.ref.current?.contains(target));
}

export function hasNewerLayer(id: number): boolean {
  const i = stack.findIndex((l) => l.id === id);
  return i >= 0 && i < stack.length - 1;
}

export function anyLayerOpen(): boolean {
  return stack.length > 0;
}
