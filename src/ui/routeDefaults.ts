import { todayStr } from '../domain/dates';
import type { ID } from '../domain/types';
import type { Route, TaskDefaults } from '../state/ui';

/** What a task added from the current view should be pre-filled with (Quick Add, "a"). */
export function defaultsForRoute(route: Route, inboxId: ID): TaskDefaults {
  switch (route.view) {
    case 'project':
      return { projectId: route.id };
    case 'inbox':
      return { projectId: inboxId };
    case 'today':
      return { due: { date: todayStr(), time: null, recurrence: null } };
    case 'label':
      return { labels: [route.name] };
    default:
      return {};
  }
}
