import { Bell, Check, Plus, Search, Tag, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useData } from '../../data/live';
import { formatDue, formatTime } from '../../domain/dates';
import type { Due, ID, Priority, Project, Reminder } from '../../domain/types';
import { useSettings } from '../../state/settings';
import { colorHex, PriorityFlag, ProjectIcon } from '../common/bits';
import { Menu, MenuItem } from '../common/Menu';

export function PriorityPicker({ value, onChange }: { value: Priority; onChange: (p: Priority) => void }) {
  return (
    <Menu>
      {([1, 2, 3, 4] as Priority[]).map((p) => (
        <MenuItem key={p} icon={<PriorityFlag priority={p} />} label={`Priority ${p}`} checked={value === p} onClick={() => onChange(p)} />
      ))}
    </Menu>
  );
}

export function LabelPicker({ value, onChange }: { value: string[]; onChange: (labels: string[]) => void }) {
  const { labels } = useData();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = labels.filter((l) => l.name.toLowerCase().includes(q));
  const exists = labels.some((l) => l.name.toLowerCase() === q);
  const has = (name: string) => value.some((v) => v.toLowerCase() === name.toLowerCase());
  const toggle = (name: string) => onChange(has(name) ? value.filter((v) => v.toLowerCase() !== name.toLowerCase()) : [...value, name]);

  return (
    <div className="picker">
      <div className="picker-search">
        <input
          autoFocus
          placeholder="Type a label"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && q) {
              e.preventDefault();
              toggle(shown[0]?.name ?? query.trim());
              setQuery('');
            }
          }}
        />
      </div>
      <div className="picker-list">
        {shown.map((l) => (
          <button type="button" key={l.id} className="picker-item" onClick={() => toggle(l.name)}>
            <Tag size={16} style={{ color: colorHex(l.color) }} />
            <span className="picker-name">{l.name}</span>
            <span className={`picker-checkbox${has(l.name) ? ' on' : ''}`}>{has(l.name) && <Check size={12} />}</span>
          </button>
        ))}
        {q && !exists && (
          <button
            type="button"
            className="picker-item"
            onClick={() => {
              toggle(query.trim());
              setQuery('');
            }}
          >
            <Plus size={16} />
            <span className="picker-name">Create label "{query.trim()}"</span>
          </button>
        )}
        {!q && labels.length === 0 && <div className="picker-empty">No labels yet. Type a name to create one.</div>}
      </div>
    </div>
  );
}

/** Projects in sidebar order with their nesting depth. */
export function projectTree(projects: Project[]): { project: Project; depth: number }[] {
  const out: { project: Project; depth: number }[] = [];
  const walk = (parentId: ID | null, depth: number) => {
    for (const p of projects.filter((x) => !x.isInbox && x.parentId === parentId)) {
      out.push({ project: p, depth });
      walk(p.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function ProjectPicker({ projectId, sectionId, onChange }: { projectId: ID; sectionId: ID | null; onChange: (projectId: ID, sectionId: ID | null) => void }) {
  const { projects, sections, inbox } = useData();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const rows = useMemo(() => [{ project: inbox, depth: 0 }, ...projectTree(projects)], [projects, inbox]);

  return (
    <div className="picker">
      <div className="picker-search">
        <Search size={14} />
        <input autoFocus placeholder="Type a project name" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="picker-list">
        {rows.map(({ project, depth }) => {
          const projectSections = sections.filter((s) => s.projectId === project.id);
          const projectMatch = project.name.toLowerCase().includes(q);
          const matchingSections = projectSections.filter((s) => projectMatch || s.name.toLowerCase().includes(q));
          if (!projectMatch && matchingSections.length === 0) return null;
          return (
            <div key={project.id}>
              <button type="button" className="picker-item" style={{ paddingLeft: 10 + depth * 16 }} onClick={() => onChange(project.id, null)}>
                <ProjectIcon project={project} />
                <span className="picker-name">{project.name}</span>
                {project.id === projectId && !sectionId && <Check size={16} className="picker-check" />}
              </button>
              {matchingSections.map((s) => (
                <button type="button" key={s.id} className="picker-item section" style={{ paddingLeft: 34 + depth * 16 }} onClick={() => onChange(project.id, s.id)}>
                  <span className="section-glyph" />
                  <span className="picker-name">{s.name}</span>
                  {s.id === sectionId && <Check size={16} className="picker-check" />}
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const RELATIVE_OPTIONS = [
  { minutes: 0, label: 'At time of task' },
  { minutes: 10, label: '10 minutes before' },
  { minutes: 30, label: '30 minutes before' },
  { minutes: 60, label: '1 hour before' },
  { minutes: 24 * 60, label: '1 day before' },
];

export function describeReminder(r: Reminder, due: Due | null, fmt: '12h' | '24h'): string {
  if (r.type === 'absolute') {
    const [date, time] = r.at.split('T');
    return formatDue({ date, time, recurrence: null }, new Date(), fmt);
  }
  const opt = RELATIVE_OPTIONS.find((o) => o.minutes === r.minutesBefore);
  const text = opt?.label ?? `${r.minutesBefore} minutes before`;
  return due?.time ? text : `${text} (9:00 if no time)`;
}

export function ReminderPicker({ value, due, onChange }: { value: Reminder[]; due: Due | null; onChange: (r: Reminder[]) => void }) {
  const timeFormat = useSettings((s) => s.timeFormat);
  const defaultMinutes = useSettings((s) => s.defaultReminderMinutes);
  const [at, setAt] = useState('');
  const add = (r: { type: 'relative'; minutesBefore: number } | { type: 'absolute'; at: string }) => onChange([...value, { ...r, id: crypto.randomUUID() }]);

  return (
    <div className="picker reminder-picker">
      <div className="picker-title">Reminders</div>
      {value.length === 0 && (
        <div className="picker-empty">
          {due?.time && defaultMinutes !== null
            ? `Default: ${defaultMinutes === 0 ? 'at' : `${defaultMinutes} min before`} ${formatTime(due.time, timeFormat)}`
            : 'No reminders'}
        </div>
      )}
      {value.map((r) => (
        <div key={r.id} className="reminder-row">
          <Bell size={14} />
          <span>{describeReminder(r, due, timeFormat)}</span>
          <button type="button" className="icon-btn" aria-label="Remove reminder" onClick={() => onChange(value.filter((x) => x.id !== r.id))}>
            <X size={14} />
          </button>
        </div>
      ))}
      <div className="picker-subtitle">Add reminder</div>
      <Menu>
        {RELATIVE_OPTIONS.map((o) => (
          <MenuItem key={o.minutes} label={o.label} onClick={() => add({ type: 'relative', minutesBefore: o.minutes })} />
        ))}
      </Menu>
      <div className="reminder-abs">
        <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
        <button
          type="button"
          className="btn btn-primary btn-small"
          disabled={!at}
          onClick={() => {
            add({ type: 'absolute', at: at.slice(0, 16) });
            setAt('');
          }}
        >
          Add
        </button>
      </div>
    </div>
  );
}
