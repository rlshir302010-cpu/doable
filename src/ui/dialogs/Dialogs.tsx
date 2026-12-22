import { ChevronDown, Droplet, FolderOpen, LayoutList, Search, SquareKanban, Tag, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { exportAll, importAll } from '../../data/backup';
import { useData } from '../../data/live';
import { addFilter, addLabel, addProject, updateFilter, updateLabel, updateProject } from '../../data/repo';
import { FilterError, matchesFilter, parseFilter } from '../../domain/filterQuery';
import { COLORS, type ColorKey, type ID, type ProjectView } from '../../domain/types';
import { isArtifact } from '../../platform';
import { desktop } from '../../services/desktop';
import { testNotification } from '../../services/reminders';
import { useSettings, type StartView, type Theme } from '../../state/settings';
import { useUI, type Dialog } from '../../state/ui';
import { colorHex, ColorDot, ProjectIcon } from '../common/bits';
import { Modal } from '../common/Modal';
import { Popover, usePopover } from '../common/Popover';
import { projectTree } from '../pickers/Pickers';
import { TaskEditor } from '../task/TaskEditor';
import { useFilterContext } from '../views/OtherViews';
import { useSync } from '../../sync/syncService';
import { GoogleSettings } from './GoogleSettings';

function ColorSelect({ value, onChange }: { value: ColorKey; onChange: (c: ColorKey) => void }) {
  const pop = usePopover();
  return (
    <>
      <button type="button" className="select-btn" onClick={pop.toggle}>
        <ColorDot color={value} size={12} /> {COLORS[value].name}
        <ChevronDown size={14} className="select-chevron" />
      </button>
      {pop.anchor && (
        <Popover anchor={pop.anchor} onClose={pop.close} className="color-popover">
          <div className="menu">
            {(Object.keys(COLORS) as ColorKey[]).map((c) => (
              <button
                type="button"
                key={c}
                className={`menu-item${c === value ? ' active' : ''}`}
                onClick={() => {
                  onChange(c);
                  pop.close();
                }}
              >
                <span className="menu-icon">
                  <ColorDot color={c} size={12} />
                </span>
                <span className="menu-label">{COLORS[c].name}</span>
              </button>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}

function DialogFrame({ title, onClose, onSubmit, submitLabel, canSubmit = true, children, danger }: { title: string; onClose: () => void; onSubmit: () => void; submitLabel: string; canSubmit?: boolean; children: ReactNode; danger?: boolean }) {
  return (
    <Modal onClose={onClose} className="dialog" label={title}>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (canSubmit) onSubmit();
        }}
      >
        <div className="dialog-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        <div className="dialog-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={!canSubmit}>
            {submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ProjectDialog({ id, parentId, onClose }: { id?: ID; parentId?: ID | null; onClose: () => void }) {
  const { projectsById, projects } = useData();
  const navigate = useUI((s) => s.navigate);
  const existing = id ? projectsById.get(id) : undefined;
  const [name, setName] = useState(existing?.name ?? '');
  const [color, setColor] = useState<ColorKey>(existing?.color ?? 'charcoal');
  const [parent, setParent] = useState<ID | null>(existing?.parentId ?? parentId ?? null);
  const [favorite, setFavorite] = useState(existing?.isFavorite ?? false);
  const [view, setView] = useState<ProjectView>(existing?.view ?? 'list');

  // A project can't be moved under itself or one of its own sub-projects.
  const excluded = new Set<ID>();
  if (existing) {
    excluded.add(existing.id);
    let grew = true;
    while (grew) {
      grew = false;
      for (const p of projects) if (p.parentId && excluded.has(p.parentId) && !excluded.has(p.id)) (excluded.add(p.id), (grew = true));
    }
  }
  const parentOptions = projectTree(projects).filter(({ project }) => !excluded.has(project.id));

  const submit = async () => {
    const values = { name: name.trim(), color, parentId: parent, isFavorite: favorite, view };
    if (existing) await updateProject(existing.id, values);
    else {
      const p = await addProject(values);
      navigate({ view: 'project', id: p.id });
    }
    onClose();
  };

  return (
    <DialogFrame title={existing ? 'Edit project' : 'Add project'} onClose={onClose} onSubmit={() => void submit()} submitLabel={existing ? 'Save' : 'Add'} canSubmit={!!name.trim()}>
      <label className="field">
        <span>Name</span>
        <input autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="field">
        <span>Color</span>
        <ColorSelect value={color} onChange={setColor} />
      </div>
      <label className="field">
        <span>Parent project</span>
        <select value={parent ?? ''} onChange={(e) => setParent(e.target.value || null)}>
          <option value="">No parent</option>
          {parentOptions.map(({ project, depth }) => (
            <option key={project.id} value={project.id}>
              {'  '.repeat(depth)}
              {project.name}
            </option>
          ))}
        </select>
      </label>
      <label className="toggle-row">
        <input type="checkbox" className="switch" checked={favorite} onChange={(e) => setFavorite(e.target.checked)} />
        Add to favorites
      </label>
      <div className="field">
        <span>Layout</span>
        <div className="layout-choice">
          <button type="button" className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>
            <LayoutList size={20} /> List
          </button>
          <button type="button" className={view === 'board' ? 'on' : ''} onClick={() => setView('board')}>
            <SquareKanban size={20} /> Board
          </button>
        </div>
      </div>
    </DialogFrame>
  );
}

function LabelDialog({ id, onClose }: { id?: ID; onClose: () => void }) {
  const { labels } = useData();
  const existing = id ? labels.find((l) => l.id === id) : undefined;
  const [name, setName] = useState(existing?.name ?? '');
  const [color, setColor] = useState<ColorKey>(existing?.color ?? 'charcoal');
  const [favorite, setFavorite] = useState(existing?.isFavorite ?? false);
  const clean = name.trim().replace(/\s+/g, ' ').replace(/^@/, '');
  const duplicate = labels.some((l) => l.id !== id && l.name.toLowerCase() === clean.toLowerCase());

  const submit = async () => {
    if (existing) await updateLabel(existing.id, { name: clean, color, isFavorite: favorite });
    else await addLabel({ name: clean, color, isFavorite: favorite });
    onClose();
  };

  return (
    <DialogFrame title={existing ? 'Edit label' : 'Add label'} onClose={onClose} onSubmit={() => void submit()} submitLabel={existing ? 'Save' : 'Add'} canSubmit={!!clean && !duplicate}>
      <label className="field">
        <span>Label name</span>
        <input autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        {duplicate && <small className="field-error">A label with this name already exists.</small>}
      </label>
      <div className="field">
        <span>Color</span>
        <ColorSelect value={color} onChange={setColor} />
      </div>
      <label className="toggle-row">
        <input type="checkbox" className="switch" checked={favorite} onChange={(e) => setFavorite(e.target.checked)} />
        Add to favorites
      </label>
    </DialogFrame>
  );
}

const FILTER_EXAMPLES = ['today | overdue', 'p1 & 7 days', '#Work & !@waiting', 'no date', '(today | overdue) & #Personal', '@errand', 'recurring', 'search: report'];

function FilterDialog({ id, onClose }: { id?: ID; onClose: () => void }) {
  const { filters, tasks } = useData();
  const navigate = useUI((s) => s.navigate);
  const ctx = useFilterContext();
  const existing = id ? filters.find((f) => f.id === id) : undefined;
  const [name, setName] = useState(existing?.name ?? '');
  const [query, setQuery] = useState(existing?.query ?? '');
  const [color, setColor] = useState<ColorKey>(existing?.color ?? 'charcoal');
  const [favorite, setFavorite] = useState(existing?.isFavorite ?? false);

  const check = useMemo(() => {
    if (!query.trim()) return { error: null as string | null, count: 0 };
    try {
      const parsed = parseFilter(query, ctx.now);
      const count = tasks.filter((t) => !t.completed && parsed.groups.some((g) => matchesFilter(g.node, t, ctx))).length;
      return { error: null, count };
    } catch (err) {
      return { error: err instanceof FilterError ? err.message : String(err), count: 0 };
    }
  }, [query, tasks, ctx]);

  const submit = async () => {
    const values = { name: name.trim(), query: query.trim(), color, isFavorite: favorite };
    if (existing) await updateFilter(existing.id, values);
    else {
      const f = await addFilter(values);
      navigate({ view: 'filter', id: f.id });
    }
    onClose();
  };

  return (
    <DialogFrame title={existing ? 'Edit filter' : 'Add filter'} onClose={onClose} onSubmit={() => void submit()} submitLabel={existing ? 'Save' : 'Add'} canSubmit={!!name.trim() && !!query.trim() && !check.error}>
      <label className="field">
        <span>Name</span>
        <input autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>Filter query</span>
        <textarea rows={2} value={query} placeholder="e.g. (today | overdue) & #Work" onChange={(e) => setQuery(e.target.value)} />
        {check.error ? <small className="field-error">{check.error}</small> : query.trim() && <small className="field-ok">{check.count} task{check.count === 1 ? '' : 's'} match right now</small>}
      </label>
      <div className="filter-examples">
        {FILTER_EXAMPLES.map((ex) => (
          <button type="button" key={ex} className="example-chip" onClick={() => setQuery(ex)}>
            {ex}
          </button>
        ))}
      </div>
      <small className="muted filter-help">
        Combine with <code>&amp;</code> (and), <code>|</code> (or), <code>!</code> (not) and parentheses. Use <code>#Project</code>, <code>@label</code>, <code>p1</code>–<code>p4</code>, <code>today</code>,{' '}
        <code>overdue</code>, <code>7 days</code>, <code>due before: friday</code>. A comma shows separate lists.
      </small>
      <div className="field">
        <span>Color</span>
        <ColorSelect value={color} onChange={setColor} />
      </div>
      <label className="toggle-row">
        <input type="checkbox" className="switch" checked={favorite} onChange={(e) => setFavorite(e.target.checked)} />
        Add to favorites
      </label>
    </DialogFrame>
  );
}

function ConfirmDialog({ title, message, confirmLabel, onConfirm, onClose }: { title: string; message: string; confirmLabel: string; onConfirm: () => void; onClose: () => void }) {
  return (
    <DialogFrame
      title={title}
      onClose={onClose}
      onSubmit={() => {
        onConfirm();
        onClose();
      }}
      submitLabel={confirmLabel}
      danger
    >
      <p className="confirm-text">{message}</p>
    </DialogFrame>
  );
}

function SettingsDialog({ onClose }: { onClose: () => void }) {
  const settings = useSettings();
  const syncedToGoogle = useSync((s) => s.account.signedIn) && settings.accountSync;
  const toast = useUI((s) => s.toast);
  const [autoStart, setAutoStart] = useState<boolean | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void desktop?.getAutoStart().then(setAutoStart);
  }, []);

  const doExport = async () => {
    const json = await exportAll();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    a.download = `doable-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const openDialog = useUI((s) => s.openDialog);
  const doImport = async (file: File) => {
    const text = await file.text();
    openDialog({
      kind: 'confirm',
      title: 'Restore this backup?',
      message: 'This replaces ALL current tasks and projects with the contents of the backup file.',
      confirmLabel: 'Replace everything',
      onConfirm: () =>
        void importAll(text).then(
          () => toast('Backup restored'),
          (err: unknown) => toast(err instanceof Error ? err.message : 'Could not read that file'),
        ),
    });
  };
  // Downloads are blocked inside Claude, so the Claude edition copies the backup instead.
  const doCopy = async () => {
    try {
      await navigator.clipboard.writeText(await exportAll());
      toast('Backup copied — paste it into a text file to keep it');
    } catch {
      toast('Copying was blocked by the browser');
    }
  };

  return (
    <Modal onClose={onClose} className="dialog settings-dialog" label="Settings">
      <div className="dialog-head">
        <h2>Settings</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      <div className="dialog-body settings-body">
        <h3>Theme</h3>
        <div className="theme-choice">
          {(['light', 'dark', 'system'] as Theme[]).map((t) => (
            <button type="button" key={t} className={`theme-card theme-${t}${settings.theme === t ? ' on' : ''}`} onClick={() => settings.set({ theme: t })}>
              <span className="theme-preview" />
              {t === 'system' ? 'Match system' : t[0].toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>

        <h3>General</h3>
        <label className="setting-row">
          <span>Start page</span>
          <select value={settings.startView} onChange={(e) => settings.set({ startView: e.target.value as StartView })}>
            <option value="today">Today</option>
            <option value="inbox">Inbox</option>
            <option value="upcoming">Upcoming</option>
          </select>
        </label>
        <label className="setting-row">
          <span>Time format</span>
          <select value={settings.timeFormat} onChange={(e) => settings.set({ timeFormat: e.target.value as '12h' | '24h' })}>
            <option value="24h">13:00</option>
            <option value="12h">1:00 PM</option>
          </select>
        </label>
        <label className="setting-row">
          <span>Week starts on</span>
          <select value={settings.weekStart} onChange={(e) => settings.set({ weekStart: Number(e.target.value) as 0 | 1 })}>
            <option value={1}>Monday</option>
            <option value={0}>Sunday</option>
          </select>
        </label>

        <h3>Reminders</h3>
        <label className="setting-row">
          <span>Automatic reminder for tasks with a time</span>
          <select value={settings.defaultReminderMinutes ?? 'none'} onChange={(e) => settings.set({ defaultReminderMinutes: e.target.value === 'none' ? null : Number(e.target.value) })}>
            <option value="none">None</option>
            <option value={0}>At time of task</option>
            <option value={10}>10 minutes before</option>
            <option value={30}>30 minutes before</option>
            <option value={60}>1 hour before</option>
          </select>
        </label>
        <div className="setting-row">
          <span>Check that notifications work</span>
          <button type="button" className="btn btn-secondary" onClick={() => void testNotification().then((ok) => !ok && toast('Notifications are blocked by the system'))}>
            Send test
          </button>
        </div>

        {desktop && (
          <>
            <h3>Desktop</h3>
            <label className="setting-row">
              <span>Open Doable when Windows starts</span>
              <input
                type="checkbox"
                className="switch"
                checked={!!autoStart}
                disabled={autoStart === null}
                onChange={async (e) => {
                  await desktop!.setAutoStart(e.target.checked);
                  setAutoStart(e.target.checked);
                }}
              />
            </label>
          </>
        )}

        <GoogleSettings />

        <h3>Data</h3>
        <p className="muted small">
          {isArtifact
            ? 'Your tasks are saved in your Claude account.'
            : syncedToGoogle
              ? 'Your tasks are stored on this computer and synced to your Google account.'
              : 'Your tasks are stored only on this computer.'}
          {desktop ? ' A backup file is also saved automatically every day (the last 14 are kept).' : ''}
        </p>
        <div className="data-actions">
          {isArtifact ? (
            <button type="button" className="btn btn-secondary" onClick={() => void doCopy()}>
              Copy backup
            </button>
          ) : (
            <button type="button" className="btn btn-secondary" onClick={() => void doExport()}>
              Export backup…
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={() => fileRef.current?.click()}>
            Import backup…
          </button>
          {desktop && (
            <button type="button" className="btn btn-secondary" onClick={() => void desktop!.openBackupsFolder()}>
              <FolderOpen size={14} /> Open backups folder
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void doImport(f);
              e.target.value = '';
            }}
          />
        </div>
      </div>
    </Modal>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Q', 'Quick Add a task'],
  ['A', 'Add a task to the current view'],
  ['/  or  Ctrl K', 'Search'],
  ['G then I', 'Go to Inbox'],
  ['G then T', 'Go to Today'],
  ['G then U', 'Go to Upcoming'],
  ['G then L', 'Go to Timeline'],
  ['G then V', 'Go to Filters & Labels'],
  ['G then C', 'Go to Completed'],
  ['M', 'Show / hide sidebar'],
  ['Ctrl Z', 'Undo the last action'],
  ['Esc', 'Close the open window or menu'],
  ['Ctrl Alt A', 'Quick Add from anywhere in Windows'],
  ['?', 'Show this list'],
];

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal onClose={onClose} className="dialog" label="Keyboard shortcuts">
      <div className="dialog-head">
        <h2>Keyboard shortcuts</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      <div className="dialog-body">
        <table className="shortcuts">
          <tbody>
            {SHORTCUTS.map(([k, d]) => (
              <tr key={k}>
                <td>{d}</td>
                <td>
                  {k.split('  or  ').map((combo, i) => (
                    <span key={combo}>
                      {i > 0 && <span className="muted"> or </span>}
                      {combo.split(' ').map((key, j) =>
                        key === 'then' ? (
                          <span key={j} className="muted">
                            {' '}
                            then{' '}
                          </span>
                        ) : (
                          <kbd key={j}>{key}</kbd>
                        ),
                      )}
                    </span>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">In Quick Add you can type dates ("tomorrow 5pm", "every monday"), p1–p4 for priority, #Project, /Section and @label.</p>
      </div>
    </Modal>
  );
}

type SearchItem = { key: string; icon: ReactNode; label: string; hint?: string; run: () => void };

function SearchDialog({ onClose }: { onClose: () => void }) {
  const { tasks, projects, labels, filters, projectsById } = useData();
  const { navigate, openTask } = useUI();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const q = query.trim().toLowerCase();

  const items: SearchItem[] = useMemo(() => {
    if (!q) return [];
    const go = (fn: () => void) => () => {
      fn();
      onClose();
    };
    const taskItems = tasks
      .filter((t) => !t.completed && (t.content.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)))
      .slice(0, 8)
      .map((t) => ({ key: t.id, icon: <span className={`search-check p${t.priority}`} />, label: t.content, hint: projectsById.get(t.projectId)?.name, run: go(() => openTask(t.id)) }));
    const projectItems = projects
      .filter((p) => p.name.toLowerCase().includes(q))
      .slice(0, 5)
      .map((p) => ({ key: p.id, icon: <ProjectIcon project={p} />, label: p.name, hint: 'Project', run: go(() => navigate(p.isInbox ? { view: 'inbox' } : { view: 'project', id: p.id })) }));
    const labelItems = labels
      .filter((l) => l.name.toLowerCase().includes(q))
      .slice(0, 5)
      .map((l) => ({ key: l.id, icon: <Tag size={16} style={{ color: colorHex(l.color) }} />, label: l.name, hint: 'Label', run: go(() => navigate({ view: 'label', name: l.name })) }));
    const filterItems = filters
      .filter((f) => f.name.toLowerCase().includes(q))
      .slice(0, 5)
      .map((f) => ({ key: f.id, icon: <Droplet size={16} style={{ color: colorHex(f.color) }} />, label: f.name, hint: 'Filter', run: go(() => navigate({ view: 'filter', id: f.id })) }));
    return [
      ...taskItems,
      ...projectItems,
      ...labelItems,
      ...filterItems,
      { key: 'all', icon: <Search size={16} />, label: `See all results for "${query.trim()}"`, run: go(() => navigate({ view: 'search', query: query.trim() })) },
    ];
  }, [q, query, tasks, projects, labels, filters, projectsById, navigate, openTask, onClose]);

  return (
    <Modal onClose={onClose} className="search-dialog" align="top" label="Search">
      <div className="search-input-row">
        <Search size={18} />
        <input
          autoFocus
          placeholder="Search tasks, projects, labels…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') (e.preventDefault(), setIndex((i) => Math.min(i + 1, items.length - 1)));
            if (e.key === 'ArrowUp') (e.preventDefault(), setIndex((i) => Math.max(i - 1, 0)));
            if (e.key === 'Enter' && items[index]) (e.preventDefault(), items[index].run());
          }}
        />
        <kbd>Esc</kbd>
      </div>
      {items.length > 0 && (
        <div className="search-results">
          {items.map((it, i) => (
            <button type="button" key={it.key} className={`search-item${i === index ? ' active' : ''}`} onMouseEnter={() => setIndex(i)} onClick={it.run}>
              <span className="search-icon">{it.icon}</span>
              <span className="search-label">{it.label}</span>
              {it.hint && <span className="search-hint">{it.hint}</span>}
            </button>
          ))}
        </div>
      )}
      {!q && <div className="search-empty">Type to search your tasks, projects, labels and filters.</div>}
    </Modal>
  );
}

export function QuickAddModal() {
  const defaults = useUI((s) => s.quickAdd);
  const close = useUI((s) => s.closeQuickAdd);
  if (!defaults) return null;
  return (
    <Modal onClose={close} className="quick-add" align="top" label="Quick Add">
      <TaskEditor defaults={defaults} onClose={close} variant="modal" />
    </Modal>
  );
}

export function DialogHost() {
  const dialog = useUI((s) => s.dialog);
  const close = useUI((s) => s.closeDialog);
  if (!dialog) return null;
  return <DialogSwitch dialog={dialog} onClose={close} />;
}

function DialogSwitch({ dialog, onClose }: { dialog: Dialog; onClose: () => void }) {
  switch (dialog.kind) {
    case 'project':
      return <ProjectDialog id={dialog.id} parentId={dialog.parentId} onClose={onClose} />;
    case 'label':
      return <LabelDialog id={dialog.id} onClose={onClose} />;
    case 'filter':
      return <FilterDialog id={dialog.id} onClose={onClose} />;
    case 'confirm':
      return <ConfirmDialog {...dialog} onClose={onClose} />;
    case 'settings':
      return <SettingsDialog onClose={onClose} />;
    case 'shortcuts':
      return <ShortcutsDialog onClose={onClose} />;
    case 'search':
      return <SearchDialog onClose={onClose} />;
  }
}
