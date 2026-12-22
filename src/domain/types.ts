export type ID = string;

/** 1 = highest (red flag), 4 = no priority — same numbering the user types ("p1"). */
export type Priority = 1 | 2 | 3 | 4;

export interface Recurrence {
  /** RFC 5545 rule without DTSTART, e.g. "FREQ=WEEKLY;BYDAY=MO". */
  rrule: string;
  /** Human text shown in the UI, e.g. "every monday". */
  text: string;
  /** "every!" — next date counts from the completion date instead of the due date. */
  fromCompletion: boolean;
}

export interface Due {
  /** Floating local date, "YYYY-MM-DD". */
  date: string;
  /** Floating local time, "HH:mm", or null for all-day. */
  time: string | null;
  recurrence: Recurrence | null;
}

export type Reminder =
  | { id: ID; type: 'relative'; minutesBefore: number }
  | { id: ID; type: 'absolute'; at: string /* "YYYY-MM-DDTHH:mm" */ };

/** Every stored record carries these so a cloud sync can be added later without migrations. */
export interface Base {
  id: ID;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export type ProjectView = 'list' | 'board';

export interface Project extends Base {
  name: string;
  color: ColorKey;
  parentId: ID | null;
  order: string;
  isInbox: boolean;
  isFavorite: boolean;
  view: ProjectView;
  /** Planned span on the Timeline ("YYYY-MM-DD"); absent on projects made before the Timeline existed. */
  startDate?: string | null;
  endDate?: string | null;
}

export interface Section extends Base {
  projectId: ID;
  name: string;
  order: string;
  collapsed: boolean;
  /** Colour of this main project on the Timeline; unset = picked automatically from its position. */
  color?: ColorKey | null;
  /** Planned span on the Timeline ("YYYY-MM-DD"). */
  startDate?: string | null;
  endDate?: string | null;
}

export interface Task extends Base {
  content: string;
  description: string;
  projectId: ID;
  sectionId: ID | null;
  parentId: ID | null;
  order: string;
  priority: Priority;
  /** Label names (like Todoist, labels are referenced by name). */
  labels: string[];
  due: Due | null;
  /** First day of work ("YYYY-MM-DD"); with due.date it makes the task's bar on the Timeline. */
  startDate?: string | null;
  reminders: Reminder[];
  completed: boolean;
  completedAt: number | null;
  collapsed: boolean;
}

export interface Label extends Base {
  name: string;
  color: ColorKey;
  order: string;
  isFavorite: boolean;
}

export interface Filter extends Base {
  name: string;
  query: string;
  color: ColorKey;
  order: string;
  isFavorite: boolean;
}

export interface Comment extends Base {
  taskId: ID;
  content: string;
}

/** History entry written every time a task (or an occurrence of a recurring task) is completed. */
export interface Completion {
  id: ID;
  taskId: ID;
  content: string;
  projectId: ID;
  completedAt: number;
  recurring: boolean;
  /** Set on entries written since account sync existed; older ones fall back to completedAt. */
  updatedAt?: number;
  deletedAt?: number | null;
}

export const COLORS = {
  berry_red: { name: 'Berry Red', hex: '#b8255f' },
  red: { name: 'Red', hex: '#db4035' },
  orange: { name: 'Orange', hex: '#ff9933' },
  yellow: { name: 'Yellow', hex: '#fad000' },
  olive_green: { name: 'Olive Green', hex: '#afb83b' },
  lime_green: { name: 'Lime Green', hex: '#7ecc49' },
  green: { name: 'Green', hex: '#299438' },
  mint_green: { name: 'Mint Green', hex: '#6accbc' },
  teal: { name: 'Teal', hex: '#158fad' },
  sky_blue: { name: 'Sky Blue', hex: '#14aaf5' },
  light_blue: { name: 'Light Blue', hex: '#96c3eb' },
  blue: { name: 'Blue', hex: '#4073ff' },
  grape: { name: 'Grape', hex: '#884dff' },
  violet: { name: 'Violet', hex: '#af38eb' },
  lavender: { name: 'Lavender', hex: '#eb96eb' },
  magenta: { name: 'Magenta', hex: '#e05194' },
  salmon: { name: 'Salmon', hex: '#ff8d85' },
  charcoal: { name: 'Charcoal', hex: '#808080' },
  grey: { name: 'Grey', hex: '#b8b8b8' },
  taupe: { name: 'Taupe', hex: '#ccac93' },
} as const;

export type ColorKey = keyof typeof COLORS;

export const PRIORITY_COLORS: Record<Priority, string> = {
  1: '#d1453b',
  2: '#eb8909',
  3: '#246fe0',
  4: 'var(--text-tertiary)',
};
