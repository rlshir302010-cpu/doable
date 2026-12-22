import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { TimeFormat } from '../domain/dates';
import type { SortMode } from '../domain/taskUtils';

export type Theme = 'light' | 'dark' | 'system';
export type StartView = 'inbox' | 'today' | 'upcoming';

export interface ViewPrefs {
  sort: SortMode;
  showCompleted: boolean;
}

export const DEFAULT_VIEW_PREFS: ViewPrefs = { sort: 'manual', showCompleted: false };

interface SettingsState {
  theme: Theme;
  startView: StartView;
  timeFormat: TimeFormat;
  /** 0 = Sunday, 1 = Monday */
  weekStart: 0 | 1;
  /** Automatic reminder for tasks with a time: minutes before, or null for none. */
  defaultReminderMinutes: number | null;
  /** Keep tasks synced with the Google account (when signed in). */
  accountSync: boolean;
  /** Two-way sync of dated tasks with the "Doable" Google Calendar (when signed in). */
  calendarSync: boolean;
  viewPrefs: Record<string, ViewPrefs>;
  set: (patch: Partial<Omit<SettingsState, 'set' | 'setViewPrefs'>>) => void;
  setViewPrefs: (key: string, patch: Partial<ViewPrefs>) => void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      theme: 'system',
      startView: 'today',
      timeFormat: '24h',
      weekStart: 1,
      defaultReminderMinutes: 0,
      accountSync: true,
      calendarSync: true,
      viewPrefs: {},
      set: (patch) => set(patch),
      setViewPrefs: (key, patch) =>
        set((s) => ({ viewPrefs: { ...s.viewPrefs, [key]: { ...DEFAULT_VIEW_PREFS, ...s.viewPrefs[key], ...patch } } })),
    }),
    { name: 'doable-settings', storage: createJSONStorage(() => localStorage) },
  ),
);

export function useViewPrefs(key: string): ViewPrefs {
  return useSettings((s) => s.viewPrefs[key]) ?? DEFAULT_VIEW_PREFS;
}
