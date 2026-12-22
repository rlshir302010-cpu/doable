import { useMemo } from 'react';
import { completeTask, deleteTask, duplicateTask, uncompleteTask, updateTask, type TaskPatch } from '../../data/repo';
import { formatDue } from '../../domain/dates';
import type { Task } from '../../domain/types';
import { useSettings } from '../../state/settings';
import { useUI } from '../../state/ui';

/** Task actions that also show the "Undo" toast, shared by rows, cards, menus and the detail view. */
export function useTaskActions() {
  const toast = useUI((s) => s.toast);
  const timeFormat = useSettings((s) => s.timeFormat);
  return useMemo(
    () => ({
      complete: async (task: Task) => {
        const { undo, nextDue } = await completeTask(task.id);
        toast(nextDue ? `Completed. Next: ${formatDue(nextDue, new Date(), timeFormat)}` : '1 task completed', undo);
      },
      uncomplete: (task: Task) => uncompleteTask(task.id),
      remove: async (task: Task) => {
        const undo = await deleteTask(task.id);
        toast('Task deleted', undo);
      },
      update: async (task: Task, patch: TaskPatch, message?: string) => {
        const undo = await updateTask(task.id, patch);
        if (message) toast(message, undo);
      },
      duplicate: (task: Task) => duplicateTask(task.id),
    }),
    [toast, timeFormat],
  );
}
