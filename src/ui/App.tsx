import { PanelLeft } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DataProvider, useData } from '../data/live';
import { startAutoBackup } from '../services/autoBackup';
import { desktop } from '../services/desktop';
import { startReminderService } from '../services/reminders';
import { startSyncService } from '../sync/syncService';
import { useSettings } from '../state/settings';
import { useUI, type Route } from '../state/ui';
import { anyLayerOpen } from './common/layers';
import { DialogHost, QuickAddModal } from './dialogs/Dialogs';
import { FirstSyncDialog } from './dialogs/GoogleSettings';
import { defaultsForRoute } from './routeDefaults';
import { Sidebar } from './Sidebar';
import { TaskDetail } from './task/TaskDetail';
import { Toasts } from './Toasts';
import { TodayView, UpcomingView } from './views/DateViews';
import { CompletedView, FiltersLabelsView, FilterView, LabelView, SearchView } from './views/OtherViews';
import { ProjectView } from './views/ProjectView';
import { TimelineView } from './views/TimelineView';

function useTheme() {
  const theme = useSettings((s) => s.theme);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = () => setMatches(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

const GO_TO: Record<string, Route> = {
  i: { view: 'inbox' },
  t: { view: 'today' },
  u: { view: 'upcoming' },
  l: { view: 'timeline' },
  v: { view: 'filters-labels' },
  c: { view: 'completed' },
};

function useKeyboardShortcuts(inboxId: string) {
  const inboxRef = useRef(inboxId);
  inboxRef.current = inboxId;
  useEffect(() => {
    let awaitingG = false;
    let gTimer: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      const ui = useUI.getState();
      const typing = (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable="true"]');
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        ui.openDialog({ kind: 'search' });
        return;
      }
      if (typing) return;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        ui.runLastUndo();
        return;
      }
      if (mod || e.altKey || anyLayerOpen()) return;
      if (awaitingG) {
        awaitingG = false;
        clearTimeout(gTimer);
        const target = GO_TO[e.key.toLowerCase()];
        if (target) {
          e.preventDefault();
          ui.navigate(target);
        }
        return;
      }
      switch (e.key) {
        case 'q':
        case 'a':
          e.preventDefault();
          ui.openQuickAdd(defaultsForRoute(ui.route, inboxRef.current));
          break;
        case '/':
          e.preventDefault();
          ui.openDialog({ kind: 'search' });
          break;
        case 'm':
          ui.toggleSidebar();
          break;
        case '?':
          ui.openDialog({ kind: 'shortcuts' });
          break;
        case 'g':
          awaitingG = true;
          gTimer = setTimeout(() => (awaitingG = false), 1500);
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function useBackgroundServices(inboxId: string) {
  const inboxRef = useRef(inboxId);
  inboxRef.current = inboxId;
  useEffect(() => {
    const stopReminders = startReminderService({
      getDefaultMinutes: () => useSettings.getState().defaultReminderMinutes,
      getTimeFormat: () => useSettings.getState().timeFormat,
      onOpenTask: (id) => useUI.getState().openTask(id),
    });
    const stopBackup = startAutoBackup();
    const stopSync = startSyncService();
    const stopQuickAdd = desktop?.onQuickAdd(() => {
      const ui = useUI.getState();
      ui.openQuickAdd(defaultsForRoute(ui.route, inboxRef.current));
    });
    return () => {
      stopReminders();
      stopBackup();
      stopSync();
      stopQuickAdd?.();
    };
  }, []);
}

function RouteView() {
  const route = useUI((s) => s.route);
  const { inbox, projectsById, filters } = useData();
  switch (route.view) {
    case 'inbox':
      return <ProjectView projectId={inbox.id} />;
    case 'today':
      return <TodayView />;
    case 'upcoming':
      return <UpcomingView />;
    case 'timeline':
      return <TimelineView workspace={route.projectId} />;
    case 'project':
      return projectsById.has(route.id) ? <ProjectView key={route.id} projectId={route.id} /> : <ProjectView projectId={inbox.id} />;
    case 'label':
      return <LabelView key={route.name} name={route.name} />;
    case 'filter':
      return filters.some((f) => f.id === route.id) ? <FilterView key={route.id} id={route.id} /> : <FiltersLabelsView />;
    case 'filters-labels':
      return <FiltersLabelsView />;
    case 'completed':
      return <CompletedView />;
    case 'search':
      return <SearchView key={route.query} query={route.query} />;
  }
}

function Shell() {
  const { inbox } = useData();
  const sidebarOpen = useUI((s) => s.sidebarOpen);
  const setSidebarOpen = useUI((s) => s.setSidebarOpen);
  const openTaskId = useUI((s) => s.openTaskId);
  const route = useUI((s) => s.route);
  const narrow = useMediaQuery('(max-width: 750px)');
  const mainRef = useRef<HTMLElement>(null);
  useKeyboardShortcuts(inbox.id);
  useBackgroundServices(inbox.id);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [route]);

  return (
    <div className={`app${sidebarOpen ? '' : ' sidebar-closed'}${narrow ? ' narrow' : ''}${route.view === 'timeline' ? ' full-bleed' : ''}`}>
      {sidebarOpen && <Sidebar onNavigate={narrow ? () => setSidebarOpen(false) : undefined} />}
      {narrow && sidebarOpen && <div className="sidebar-scrim" onClick={() => setSidebarOpen(false)} />}
      <main className="main" ref={mainRef}>
        {!sidebarOpen && (
          <button type="button" className="icon-btn sidebar-open" aria-label="Open sidebar (M)" title="Open sidebar (M)" onClick={() => setSidebarOpen(true)}>
            <PanelLeft size={18} />
          </button>
        )}
        <RouteView />
      </main>
      {openTaskId && <TaskDetail key={openTaskId} taskId={openTaskId} />}
      <QuickAddModal />
      <DialogHost />
      <FirstSyncDialog />
      <Toasts />
    </div>
  );
}

export function App() {
  useTheme();
  return (
    <DataProvider fallback={<div className="splash">Loading…</div>}>
      <Shell />
    </DataProvider>
  );
}
