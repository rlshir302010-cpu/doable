import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { Undo } from '../data/repo';
import type { Due, ID, Priority } from '../domain/types';

export type Route =
  | { view: 'inbox' }
  | { view: 'today' }
  | { view: 'upcoming' }
  | { view: 'timeline'; projectId?: ID }
  | { view: 'project'; id: ID }
  | { view: 'label'; name: string }
  | { view: 'filter'; id: ID }
  | { view: 'filters-labels' }
  | { view: 'completed' }
  | { view: 'search'; query: string };

/** Pre-filled values for a new task, taken from the view it's added from. */
export interface TaskDefaults {
  projectId?: ID;
  sectionId?: ID | null;
  parentId?: ID | null;
  due?: Due | null;
  priority?: Priority;
  labels?: string[];
}

export type Dialog =
  | { kind: 'project'; id?: ID; parentId?: ID | null }
  | { kind: 'label'; id?: ID }
  | { kind: 'filter'; id?: ID }
  | { kind: 'confirm'; title: string; message: string; confirmLabel: string; onConfirm: () => void }
  | { kind: 'settings' }
  | { kind: 'shortcuts' }
  | { kind: 'search' };

export interface Toast {
  id: number;
  message: string;
  undo?: Undo;
}

interface UIState {
  route: Route;
  navigate: (route: Route) => void;
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  openTaskId: ID | null;
  /** Focus the comment box when the detail view opens. */
  openTaskFocus: 'comments' | null;
  openTask: (id: ID | null, focus?: 'comments') => void;
  quickAdd: TaskDefaults | null;
  openQuickAdd: (defaults?: TaskDefaults) => void;
  closeQuickAdd: () => void;
  dialog: Dialog | null;
  openDialog: (d: Dialog) => void;
  closeDialog: () => void;
  toasts: Toast[];
  toast: (message: string, undo?: Undo) => void;
  dismissToast: (id: number) => void;
  /** Most recent undoable action, for Ctrl+Z. */
  lastUndo: Undo | null;
  runLastUndo: () => void;
}

let toastSeq = 0;

export const useUI = create<UIState>()(
  persist(
    (set, get) => ({
      route: { view: 'today' },
      navigate: (route) => set({ route, openTaskId: null }),
      sidebarOpen: true,
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
      openTaskId: null,
      openTaskFocus: null,
      openTask: (id, focus) => set({ openTaskId: id, openTaskFocus: focus ?? null }),
      quickAdd: null,
      openQuickAdd: (defaults = {}) => set({ quickAdd: defaults }),
      closeQuickAdd: () => set({ quickAdd: null }),
      dialog: null,
      openDialog: (dialog) => set({ dialog }),
      closeDialog: () => set({ dialog: null }),
      toasts: [],
      toast: (message, undo) => {
        const id = ++toastSeq;
        set((s) => ({ toasts: [...s.toasts.slice(-2), { id, message, undo }], lastUndo: undo ?? s.lastUndo }));
        setTimeout(() => get().dismissToast(id), 6000);
      },
      dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
      lastUndo: null,
      runLastUndo: () => {
        const undo = get().lastUndo;
        if (!undo) return;
        set({ lastUndo: null, toasts: [] });
        void undo();
      },
    }),
    {
      name: 'doable-ui',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ sidebarOpen: s.sidebarOpen }),
    },
  ),
);

export function routeKey(route: Route): string {
  switch (route.view) {
    case 'project':
    case 'filter':
      return `${route.view}:${route.id}`;
    case 'label':
      return `label:${route.name}`;
    default:
      return route.view;
  }
}
