import { Bell, Calendar, ChevronDown, Tag, X } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useData } from '../../data/live';
import { addTask, updateTask } from '../../data/repo';
import { parseQuickAdd, type Token, type TokenKind } from '../../domain/quickAdd';
import type { Due, ID, Priority, Reminder, Task } from '../../domain/types';
import { useUI, type TaskDefaults } from '../../state/ui';
import { colorHex, DueLabel, PriorityFlag, ProjectIcon } from '../common/bits';
import { useLayer } from '../common/layers';
import { Popover, usePopover } from '../common/Popover';
import { DatePicker } from '../pickers/DatePicker';
import { LabelPicker, PriorityPicker, ProjectPicker, ReminderPicker } from '../pickers/Pickers';
import { HighlightInput } from './HighlightInput';

interface TaskEditorProps {
  /** Edit this task; otherwise a new task is created. */
  task?: Task;
  defaults?: TaskDefaults;
  onClose: () => void;
  /** Keep the editor open and empty after adding, for entering several tasks in a row. */
  stayOpen?: boolean;
  variant?: 'inline' | 'modal';
  /** Insert the new task right after this one. */
  afterTaskId?: ID;
}

interface Suggestion {
  trigger: '#' | '@' | '/';
  start: number;
  end: number;
  items: { key: string; name: string; icon: ReactNode }[];
}

function cutTokens(text: string, tokens: Token[]): string {
  let out = text;
  for (const t of [...tokens].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, t.start) + out.slice(t.end);
  }
  return out.replace(/ {2,}/g, ' ').replace(/^ /, '');
}

export function TaskEditor({ task, defaults = {}, onClose, stayOpen = false, variant = 'inline', afterTaskId }: TaskEditorProps) {
  const data = useData();
  const { projects, sections, labels, inbox, projectsById, sectionsById } = data;
  const toast = useUI((s) => s.toast);
  const route = useUI((s) => s.route);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const initial = () => ({
    text: task?.content ?? '',
    description: task?.description ?? '',
    due: task ? task.due : (defaults.due ?? null),
    priority: task?.priority ?? defaults.priority ?? 4,
    labels: task?.labels ?? defaults.labels ?? [],
    projectId: task?.projectId ?? defaults.projectId ?? inbox.id,
    sectionId: task ? task.sectionId : (defaults.sectionId ?? null),
    reminders: task?.reminders ?? [],
  });
  const [text, setText] = useState(() => initial().text);
  const [description, setDescription] = useState(() => initial().description);
  const [manualDue, setManualDue] = useState<Due | null>(() => initial().due);
  const [manualPriority, setManualPriority] = useState<Priority>(() => initial().priority);
  const [manualLabels, setManualLabels] = useState<string[]>(() => initial().labels);
  const [target, setTarget] = useState(() => ({ projectId: initial().projectId, sectionId: initial().sectionId }));
  const [reminders, setReminders] = useState<Reminder[]>(() => initial().reminders);
  const [ignoreDate, setIgnoreDate] = useState(false);
  const [caret, setCaret] = useState(0);
  const [suggestIndex, setSuggestIndex] = useState(0);
  const [suggestDismissed, setSuggestDismissed] = useState(false);

  const parsed = useMemo(
    () =>
      parseQuickAdd(text, {
        now: new Date(),
        projects,
        sections,
        labels: labels.map((l) => l.name),
        defaultProjectId: target.projectId,
        ignoreDate,
      }),
    [text, projects, sections, labels, target.projectId, ignoreDate],
  );

  const due = parsed.due ?? manualDue;
  const priority = parsed.priority ?? manualPriority;
  const projectId = parsed.projectId ?? target.projectId;
  const sectionId = parsed.projectId ? parsed.sectionId : (parsed.sectionId ?? target.sectionId);
  const effectiveLabels = [...manualLabels];
  for (const l of parsed.labels) if (!effectiveLabels.some((x) => x.toLowerCase() === l.toLowerCase())) effectiveLabels.push(l);
  const project = projectsById.get(projectId) ?? inbox;
  const section = sectionId ? sectionsById.get(sectionId) : undefined;
  const canSubmit = parsed.content.length > 0;

  const suggestion: Suggestion | null = useMemo(() => {
    if (suggestDismissed) return null;
    const before = text.slice(0, caret);
    const m = /(^|\s)([#@/])([^#@/]*)$/.exec(before);
    if (!m) return null;
    const trigger = m[2] as Suggestion['trigger'];
    const query = m[3].toLowerCase();
    const start = caret - m[3].length - 1;
    let items: Suggestion['items'] = [];
    if (trigger === '#') {
      items = [inbox, ...projects.filter((p) => !p.isInbox)]
        .filter((p) => p.name.toLowerCase().includes(query))
        .map((p) => ({ key: p.id, name: p.name, icon: <ProjectIcon project={p} /> }));
    } else if (trigger === '@') {
      items = labels
        .filter((l) => l.name.toLowerCase().includes(query))
        .map((l) => ({ key: l.id, name: l.name, icon: <Tag size={16} style={{ color: colorHex(l.color) }} /> }));
    } else {
      items = sections
        .filter((s) => s.projectId === projectId && s.name.toLowerCase().includes(query))
        .map((s) => ({ key: s.id, name: s.name, icon: <span className="section-glyph" /> }));
    }
    // Nothing to suggest, or the name is already typed in full.
    if (items.length === 0 || items.some((i) => i.name.toLowerCase() === query)) return null;
    return { trigger, start, end: caret, items: items.slice(0, 8) };
  }, [text, caret, suggestDismissed, projects, labels, sections, inbox, projectId]);

  const suggestRef = useRef<HTMLDivElement>(null);
  useLayer(suggestRef, () => setSuggestDismissed(true), !!suggestion);
  useLayer(rootRef, onClose);

  const setTextAndCaret = (value: string, pos: number) => {
    setText(value);
    setCaret(pos);
    setSuggestDismissed(false);
    setSuggestIndex(0);
  };

  const applySuggestion = (name: string) => {
    if (!suggestion) return;
    const insert = `${suggestion.trigger}${name} `;
    const next = text.slice(0, suggestion.start) + insert + text.slice(suggestion.end).replace(/^ /, '');
    const pos = suggestion.start + insert.length;
    setTextAndCaret(next, pos);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(pos, pos);
    });
  };

  const removeTokens = (kinds: TokenKind[], predicate?: (t: Token) => boolean) => {
    const toCut = parsed.tokens.filter((t) => kinds.includes(t.kind) && (!predicate || predicate(t)));
    if (toCut.length) setText(cutTokens(text, toCut));
  };

  const reset = () => {
    const init = initial();
    setText('');
    setDescription('');
    setManualDue(init.due);
    setManualPriority(init.priority);
    setManualLabels(init.labels);
    setReminders([]);
    setIgnoreDate(false);
    inputRef.current?.focus();
  };

  const submit = async () => {
    if (!canSubmit) return;
    const values = { content: parsed.content, description: description.trim(), due, priority, labels: effectiveLabels, projectId, sectionId, reminders };
    // Clear/close right away so keys typed while saving start the next task instead of extending this one.
    if (stayOpen && !task) reset();
    else onClose();
    try {
      if (task) {
        await updateTask(task.id, values);
        return;
      }
      await addTask({ ...values, parentId: defaults.parentId ?? null, afterTaskId });
      const shownHere = route.view === 'project' ? route.id === projectId : route.view === 'inbox' ? projectId === inbox.id : true;
      if (!shownHere || variant === 'modal') toast(`Task added to ${project.name}`);
    } catch (err) {
      toast(`Couldn't save "${values.content}": ${err instanceof Error ? err.message : err}`);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggestion) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSuggestIndex((i) => (i + 1) % suggestion.items.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSuggestIndex((i) => (i - 1 + suggestion.items.length) % suggestion.items.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applySuggestion(suggestion.items[Math.min(suggestIndex, suggestion.items.length - 1)].name);
        return;
      }
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      void submit();
    }
  };

  const dateMenu = usePopover();
  const prioMenu = usePopover();
  const labelMenu = usePopover();
  const reminderMenu = usePopover();
  const projectMenu = usePopover();
  /** Closes a picker and puts the caret back in the title, so Enter adds the task. */
  const closeAndRefocus = (close: () => void) => () => {
    // Focus synchronously: a key pressed right after closing must already reach the title.
    inputRef.current?.focus();
    close();
  };

  return (
    <div ref={rootRef} className={`task-editor variant-${variant}`} onClick={(e) => e.stopPropagation()}>
      <div className="editor-fields">
        <div className="title-wrap">
          <HighlightInput
            inputRef={inputRef}
            value={text}
            tokens={parsed.tokens}
            placeholder={defaults.parentId ? 'Sub-task name' : 'Task name'}
            autoFocus
            onChange={setTextAndCaret}
            onCaret={setCaret}
            onKeyDown={onKeyDown}
          />
          {suggestion && (
            <div ref={suggestRef} className="suggest">
              {suggestion.items.map((item, i) => (
                <button
                  type="button"
                  key={item.key}
                  className={`suggest-item${i === suggestIndex ? ' active' : ''}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySuggestion(item.name);
                  }}
                  onMouseEnter={() => setSuggestIndex(i)}
                >
                  {item.icon}
                  <span>{item.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <textarea
          className="editor-description"
          placeholder="Description"
          rows={1}
          value={description}
          onChange={(e) => {
            setDescription(e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = `${e.target.scrollHeight}px`;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <div className="editor-chips">
          <button type="button" className={`chip${due ? ' set' : ''}`} onClick={dateMenu.toggle}>
            {due ? <DueLabel due={due} /> : (
              <>
                <Calendar size={16} /> Date
              </>
            )}
            {due && (
              <span
                className="chip-clear"
                role="button"
                aria-label="Remove date"
                onClick={(e) => {
                  e.stopPropagation();
                  if (parsed.due) setIgnoreDate(true);
                  else setManualDue(null);
                }}
              >
                <X size={12} />
              </span>
            )}
          </button>
          <button type="button" className={`chip${priority < 4 ? ' set' : ''}`} onClick={prioMenu.toggle}>
            <PriorityFlag priority={priority} /> {priority < 4 ? `P${priority}` : 'Priority'}
          </button>
          <button type="button" className={`chip${reminders.length ? ' set' : ''}`} onClick={reminderMenu.toggle}>
            <Bell size={16} /> Reminders{reminders.length ? ` · ${reminders.length}` : ''}
          </button>
          <button type="button" className="chip" onClick={labelMenu.toggle}>
            <Tag size={16} /> Labels
          </button>
          {effectiveLabels.map((l) => {
            const label = labels.find((x) => x.name.toLowerCase() === l.toLowerCase());
            return (
              <span key={l} className="chip label-chip" style={{ color: label ? colorHex(label.color) : undefined }}>
                @{l}
                <span
                  className="chip-clear"
                  role="button"
                  aria-label={`Remove label ${l}`}
                  onClick={() => {
                    setManualLabels((ls) => ls.filter((x) => x.toLowerCase() !== l.toLowerCase()));
                    removeTokens(['label'], (t) => text.slice(t.start + 1, t.end).toLowerCase() === l.toLowerCase());
                  }}
                >
                  <X size={12} />
                </span>
              </span>
            );
          })}
        </div>
      </div>
      <div className="editor-footer">
        <button type="button" className="project-select" onClick={projectMenu.toggle}>
          <ProjectIcon project={project} size={14} />
          <span>{project.name}</span>
          {section && <span className="muted">/ {section.name}</span>}
          <ChevronDown size={14} />
        </button>
        <div className="editor-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={!canSubmit} onClick={() => void submit()}>
            {task ? 'Save' : 'Add task'}
          </button>
        </div>
      </div>

      {dateMenu.anchor && (
        <Popover anchor={dateMenu.anchor} onClose={closeAndRefocus(dateMenu.close)}>
          <DatePicker
            value={due}
            onChange={(d) => {
              removeTokens(['date']);
              setIgnoreDate(false);
              setManualDue(d);
            }}
            onClose={closeAndRefocus(dateMenu.close)}
          />
        </Popover>
      )}
      {prioMenu.anchor && (
        <Popover anchor={prioMenu.anchor} onClose={closeAndRefocus(prioMenu.close)}>
          <PriorityPicker
            value={priority}
            onChange={(p) => {
              removeTokens(['priority']);
              setManualPriority(p);
              closeAndRefocus(prioMenu.close)();
            }}
          />
        </Popover>
      )}
      {labelMenu.anchor && (
        <Popover anchor={labelMenu.anchor} onClose={closeAndRefocus(labelMenu.close)}>
          <LabelPicker
            value={effectiveLabels}
            onChange={(ls) => {
              removeTokens(['label']);
              setManualLabels(ls);
            }}
          />
        </Popover>
      )}
      {reminderMenu.anchor && (
        <Popover anchor={reminderMenu.anchor} onClose={closeAndRefocus(reminderMenu.close)}>
          <ReminderPicker value={reminders} due={due} onChange={setReminders} />
        </Popover>
      )}
      {projectMenu.anchor && (
        <Popover anchor={projectMenu.anchor} onClose={closeAndRefocus(projectMenu.close)}>
          <ProjectPicker
            projectId={projectId}
            sectionId={sectionId}
            onChange={(pid, sid) => {
              removeTokens(['project', 'section']);
              setTarget({ projectId: pid, sectionId: sid });
              closeAndRefocus(projectMenu.close)();
            }}
          />
        </Popover>
      )}
    </div>
  );
}
