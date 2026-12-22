import { ChartGantt, Ellipsis, Heart, Inbox, Pencil, Plus, SquarePlus, Trash } from 'lucide-react';
import { useRef, useState } from 'react';
import { useData } from '../../data/live';
import { addSection, deleteProject, deleteSection, updateProject, updateSection } from '../../data/repo';
import { byOrder } from '../../domain/ordering';
import { compareTasks, visibleRoots } from '../../domain/taskUtils';
import type { ID, Project, Section, Task } from '../../domain/types';
import { useViewPrefs } from '../../state/settings';
import { routeKey, useUI } from '../../state/ui';
import { useLayer } from '../common/layers';
import { Menu, MenuItem, MenuSeparator } from '../common/Menu';
import { Popover, usePopover } from '../common/Popover';
import { MultiContainerDnd, SortableItem, SortableList } from '../dnd/MultiContainerDnd';
import { AddTaskButton, TaskList, type ListGroup } from '../task/TaskList';
import { TaskItem } from '../task/TaskItem';
import { useTaskActions } from '../task/useTaskActions';
import { EmptyState, GroupHeader, orderAt } from './shared';
import { ViewHeader, ViewOptions } from './ViewHeader';

const NO_SECTION = 'sec:none';
const sectionGroupId = (s: Section | null) => (s ? `sec:${s.id}` : NO_SECTION);
const sectionFromGroup = (groupId: string): ID | null => (groupId === NO_SECTION ? null : groupId.slice(4));

function AddSectionForm({ projectId, afterSectionId, onDone }: { projectId: ID; afterSectionId?: ID | null; onDone: () => void }) {
  const [name, setName] = useState('');
  const ref = useRef<HTMLFormElement>(null);
  useLayer(ref, onDone);
  return (
    <form
      ref={ref}
      className="add-section-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) void addSection(projectId, name.trim(), afterSectionId);
        onDone();
      }}
    >
      <input autoFocus placeholder="Name this section" value={name} onChange={(e) => setName(e.target.value)} />
      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={!name.trim()}>
          Add section
        </button>
        <button type="button" className="btn btn-secondary" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function AddSectionDivider({ projectId, afterSectionId, alwaysVisible }: { projectId: ID; afterSectionId: ID | null; alwaysVisible?: boolean }) {
  const [open, setOpen] = useState(false);
  if (open) return <AddSectionForm projectId={projectId} afterSectionId={afterSectionId} onDone={() => setOpen(false)} />;
  return (
    <button type="button" className={`add-section-divider${alwaysVisible ? ' visible' : ''}`} onClick={() => setOpen(true)}>
      <span>Add section</span>
    </button>
  );
}

function SectionHeader({ section, count }: { section: Section; count: number }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(section.name);
  const menu = usePopover();
  const openDialog = useUI((s) => s.openDialog);
  const formRef = useRef<HTMLFormElement>(null);
  useLayer(formRef, () => setEditing(false), editing);

  if (editing) {
    return (
      <form
        ref={formRef}
        className="add-section-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void updateSection(section.id, { name: name.trim() });
          setEditing(false);
        }}
      >
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={!name.trim()}>
            Save
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </div>
      </form>
    );
  }

  return (
    <>
      <GroupHeader
        className="section-header"
        title={<span onDoubleClick={() => setEditing(true)}>{section.name}</span>}
        count={count}
        collapsed={section.collapsed}
        onToggle={() => void updateSection(section.id, { collapsed: !section.collapsed })}
        actions={
          <button type="button" className="icon-btn" aria-label="Section actions" onClick={menu.toggle}>
            <Ellipsis size={16} />
          </button>
        }
      />
      {menu.anchor && (
        <Popover anchor={menu.anchor} onClose={menu.close} placement="bottom-end">
          <Menu>
            <MenuItem icon={<Pencil size={16} />} label="Rename section" onClick={() => (setEditing(true), menu.close())} />
            <MenuSeparator />
            <MenuItem
              icon={<Trash size={16} />}
              label="Delete section"
              danger
              onClick={() => {
                menu.close();
                openDialog({
                  kind: 'confirm',
                  title: 'Delete section?',
                  message: `"${section.name}" and its ${count} task${count === 1 ? '' : 's'} will be deleted.`,
                  confirmLabel: 'Delete',
                  onConfirm: () => void deleteSection(section.id),
                });
              }}
            />
          </Menu>
        </Popover>
      )}
    </>
  );
}

function ProjectMenu({ project, onAddSection }: { project: Project; onAddSection: () => void }) {
  const menu = usePopover();
  const { openDialog, navigate } = useUI();
  return (
    <>
      <button type="button" className="icon-btn" aria-label="Project actions" onClick={menu.toggle}>
        <Ellipsis size={18} />
      </button>
      {menu.anchor && (
        <Popover anchor={menu.anchor} onClose={menu.close} placement="bottom-end">
          <Menu>
            {!project.isInbox && <MenuItem icon={<Pencil size={16} />} label="Edit project" onClick={() => (openDialog({ kind: 'project', id: project.id }), menu.close())} />}
            <MenuItem icon={<SquarePlus size={16} />} label="Add section" onClick={() => (onAddSection(), menu.close())} />
            {!project.isInbox && (
              <MenuItem
                icon={<Heart size={16} />}
                label={project.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                onClick={() => (void updateProject(project.id, { isFavorite: !project.isFavorite }), menu.close())}
              />
            )}
            {!project.isInbox && (
              <>
                <MenuSeparator />
                <MenuItem
                  icon={<Trash size={16} />}
                  label="Delete project"
                  danger
                  onClick={() => {
                    menu.close();
                    openDialog({
                      kind: 'confirm',
                      title: 'Delete project?',
                      message: `"${project.name}" and all of its tasks will be permanently deleted.`,
                      confirmLabel: 'Delete',
                      onConfirm: () => {
                        void deleteProject(project.id);
                        navigate({ view: 'inbox' });
                      },
                    });
                  }}
                />
              </>
            )}
          </Menu>
        </Popover>
      )}
    </>
  );
}

export function ProjectView({ projectId }: { projectId: ID }) {
  const { projectsById, sections: allSections, tasks, tasksById } = useData();
  const route = useUI((s) => s.route);
  const prefsKey = routeKey(route);
  const prefs = useViewPrefs(prefsKey);
  const actions = useTaskActions();
  const [addingSection, setAddingSection] = useState(false);
  const project = projectsById.get(projectId);
  if (!project) return <EmptyState icon={<Inbox size={48} />} title="This project no longer exists" />;

  const sections = allSections.filter((s) => s.projectId === project.id).sort(byOrder);
  const visible = tasks.filter((t) => t.projectId === project.id && (prefs.showCompleted || !t.completed));
  const roots = visibleRoots(visible).sort(compareTasks(prefs.sort));
  const rootsIn = (sectionId: ID | null) => roots.filter((t) => t.sectionId === sectionId);
  const activeCount = (sectionId: ID | null) => visible.filter((t) => t.sectionId === sectionId && !t.completed).length;

  const onMove = (taskId: ID, groupId: string, index: number, orderedIds: ID[]) => {
    const t = tasksById.get(taskId);
    if (!t) return;
    const sectionId = sectionFromGroup(groupId);
    const patch: Partial<Task> = { sectionId };
    if (prefs.sort === 'manual') patch.order = orderAt(orderedIds, index, tasksById);
    else if (sectionId === t.sectionId) return;
    void actions.update(t, patch);
  };

  const layout = project.view;
  const header = (
    <ViewHeader
      wide={layout === 'board'}
      title={project.name}
      actions={
        <>
          <button type="button" className="btn-ghost" title="Plan this project's sections on the Timeline" onClick={() => useUI.getState().navigate({ view: 'timeline', projectId: project.id })}>
            <ChartGantt size={16} /> Timeline
          </button>
          <ViewOptions prefsKey={prefsKey} layout={layout} onLayout={(view) => void updateProject(project.id, { view })} />
          <ProjectMenu project={project} onAddSection={() => setAddingSection(true)} />
        </>
      }
    />
  );

  if (layout === 'board') {
    return (
      <div className="view wide">
        {header}
        <BoardView project={project} sections={sections} rootsIn={rootsIn} activeCount={activeCount} visible={visible} showCompleted={prefs.showCompleted} onMove={onMove} addingSection={addingSection} setAddingSection={setAddingSection} />
      </div>
    );
  }

  const groups: ListGroup[] = [
    {
      id: NO_SECTION,
      tasks: rootsIn(null),
      addDefaults: { projectId: project.id, sectionId: null },
      after: sections.length > 0 ? <AddSectionDivider projectId={project.id} afterSectionId={null} /> : undefined,
    },
    ...sections.map((s, i) => ({
      id: sectionGroupId(s),
      header: <SectionHeader section={s} count={activeCount(s.id)} />,
      tasks: rootsIn(s.id),
      addDefaults: { projectId: project.id, sectionId: s.id },
      collapsed: s.collapsed,
      after: i < sections.length - 1 ? <AddSectionDivider projectId={project.id} afterSectionId={s.id} /> : undefined,
    })),
  ];

  return (
    <div className="view">
      {header}
      <TaskList groups={groups} visible={visible} showCompleted={prefs.showCompleted} onMove={onMove} />
      {addingSection ? (
        <AddSectionForm projectId={project.id} onDone={() => setAddingSection(false)} />
      ) : (
        <AddSectionDivider projectId={project.id} afterSectionId={sections.at(-1)?.id ?? null} alwaysVisible={sections.length === 0 && visible.length > 0} />
      )}
    </div>
  );
}

interface BoardViewProps {
  project: Project;
  sections: Section[];
  rootsIn: (sectionId: ID | null) => Task[];
  activeCount: (sectionId: ID | null) => number;
  visible: Task[];
  showCompleted: boolean;
  onMove: (taskId: ID, groupId: string, index: number, orderedIds: ID[]) => void;
  addingSection: boolean;
  setAddingSection: (v: boolean) => void;
}

function BoardView({ project, sections, rootsIn, activeCount, onMove, addingSection, setAddingSection }: BoardViewProps) {
  const { tasksById } = useData();
  const unsectioned = rootsIn(null);
  const columns: (Section | null)[] = [...(unsectioned.length > 0 || sections.length === 0 ? [null] : []), ...sections];
  const containers = columns.map((s) => ({ id: sectionGroupId(s), items: rootsIn(s?.id ?? null).map((t) => t.id) }));

  return (
    <MultiContainerDnd
      containers={containers}
      onMove={onMove}
      renderOverlay={(id) => {
        const t = tasksById.get(id);
        return t ? <TaskItem task={t} variant="card" /> : null;
      }}
    >
      {(items) => (
        <div className="board">
          {columns.map((s) => {
            const gid = sectionGroupId(s);
            const ids = items.get(gid) ?? [];
            return (
              <SortableList key={gid} id={gid} items={ids} className="board-column">
                {s ? (
                  <SectionHeader section={{ ...s, collapsed: false }} count={activeCount(s.id)} />
                ) : (
                  <GroupHeader title="(No section)" count={activeCount(null)} className="section-header" />
                )}
                <div className="board-cards">
                  {ids.map((id) => {
                    const t = tasksById.get(id);
                    if (!t) return null;
                    return <SortableItem key={id} id={id}>{(handle) => <TaskItem task={t} variant="card" handle={handle} />}</SortableItem>;
                  })}
                </div>
                <AddTaskButton defaults={{ projectId: project.id, sectionId: s?.id ?? null }} />
              </SortableList>
            );
          })}
          <div className="board-column add-column">
            {addingSection ? (
              <AddSectionForm projectId={project.id} onDone={() => setAddingSection(false)} />
            ) : (
              <button type="button" className="add-column-btn" onClick={() => setAddingSection(true)}>
                <Plus size={16} /> Add section
              </button>
            )}
          </div>
        </div>
      )}
    </MultiContainerDnd>
  );
}
