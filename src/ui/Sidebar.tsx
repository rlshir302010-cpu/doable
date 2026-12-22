import { CalendarDays, ChartGantt, ChevronDown, ChevronRight, CircleCheck, Droplet, Ellipsis, Heart, Inbox, LayoutGrid, PanelLeft, Pencil, Plus, Search, Settings, Tag, Trash } from 'lucide-react';
import { useState, type MouseEvent, type ReactNode } from 'react';
import { useData } from '../data/live';
import { deleteProject, updateProject } from '../data/repo';
import { todayStr } from '../domain/dates';
import type { Project } from '../domain/types';
import { useUI, type Route } from '../state/ui';
import { colorHex, ProjectIcon } from './common/bits';
import { Menu, MenuItem, MenuSeparator } from './common/Menu';
import { Popover, usePopover } from './common/Popover';
import { SyncIndicator } from './dialogs/GoogleSettings';
import { projectTree } from './pickers/Pickers';
import { defaultsForRoute } from './routeDefaults';

function TodayIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3.5" y="4.5" width="17" height="16" rx="3" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <line x1="3.5" y1="9" x2="20.5" y2="9" stroke="currentColor" strokeWidth="1.7" />
      <text x="12" y="17.8" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="currentColor" fontFamily="inherit">
        {new Date().getDate()}
      </text>
    </svg>
  );
}

function isActive(route: Route, target: Route): boolean {
  if (route.view !== target.view) return false;
  if (route.view === 'project' && target.view === 'project') return route.id === target.id;
  if (route.view === 'label' && target.view === 'label') return route.name === target.name;
  if (route.view === 'filter' && target.view === 'filter') return route.id === target.id;
  return true;
}

interface NavItemProps {
  icon: ReactNode;
  label: string;
  count?: number;
  target?: Route;
  onClick?: () => void;
  indent?: number;
  actions?: ReactNode;
  onContextMenu?: (e: MouseEvent) => void;
}

function NavItem({ icon, label, count, target, onClick, indent = 0, actions, onContextMenu }: NavItemProps) {
  const route = useUI((s) => s.route);
  const navigate = useUI((s) => s.navigate);
  const active = target ? isActive(route, target) : false;
  return (
    <div
      role="button"
      tabIndex={0}
      className={`nav-item${active ? ' active' : ''}${actions ? ' has-actions' : ''}`}
      style={{ paddingLeft: 8 + indent * 16 }}
      onClick={() => (onClick ? onClick() : target && navigate(target))}
      onKeyDown={(e) => e.key === 'Enter' && (onClick ? onClick() : target && navigate(target))}
      onContextMenu={onContextMenu}
    >
      <span className="nav-icon">{icon}</span>
      <span className="nav-label">{label}</span>
      {count !== undefined && count > 0 && <span className="nav-count">{count}</span>}
      {actions && (
        <span className="nav-actions" onClick={(e) => e.stopPropagation()}>
          {actions}
        </span>
      )}
    </div>
  );
}

function ProjectNavItem({ project, count, indent }: { project: Project; count: number; indent: number }) {
  const menu = usePopover();
  const { openDialog, navigate } = useUI();
  const route = useUI((s) => s.route);
  const [anchorEl, setAnchorEl] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <NavItem
        icon={<ProjectIcon project={project} size={18} />}
        label={project.name}
        count={count}
        indent={indent}
        target={{ view: 'project', id: project.id }}
        onContextMenu={(e) => {
          e.preventDefault();
          if (anchorEl) menu.open(anchorEl);
        }}
        actions={
          <button type="button" ref={setAnchorEl} className="icon-btn" aria-label="Project actions" onClick={menu.toggle}>
            <Ellipsis size={16} />
          </button>
        }
      />
      {menu.anchor && (
        <Popover anchor={menu.anchor} onClose={menu.close}>
          <Menu>
            <MenuItem icon={<Plus size={16} />} label="Add sub-project" onClick={() => (openDialog({ kind: 'project', parentId: project.id }), menu.close())} />
            <MenuItem icon={<Pencil size={16} />} label="Edit" onClick={() => (openDialog({ kind: 'project', id: project.id }), menu.close())} />
            <MenuItem
              icon={<Heart size={16} />}
              label={project.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
              onClick={() => (void updateProject(project.id, { isFavorite: !project.isFavorite }), menu.close())}
            />
            <MenuSeparator />
            <MenuItem
              icon={<Trash size={16} />}
              label="Delete"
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
                    if (route.view === 'project' && route.id === project.id) navigate({ view: 'inbox' });
                  },
                });
              }}
            />
          </Menu>
        </Popover>
      )}
    </>
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { projects, tasks, inbox, labels, filters } = useData();
  const route = useUI((s) => s.route);
  const { openQuickAdd, openDialog, toggleSidebar } = useUI();
  const [projectsOpen, setProjectsOpen] = useState(true);
  const today = todayStr();
  const active = tasks.filter((t) => !t.completed);
  const countIn = (p: Project) => active.filter((t) => t.projectId === p.id).length;
  const todayCount = active.filter((t) => t.due && t.due.date <= today).length;
  const favProjects = projects.filter((p) => p.isFavorite && !p.isInbox);
  const favLabels = labels.filter((l) => l.isFavorite);
  const favFilters = filters.filter((f) => f.isFavorite);
  const hasFavorites = favProjects.length + favLabels.length + favFilters.length > 0;

  return (
    <aside className="sidebar" onClick={(e) => (e.target as HTMLElement).closest('.nav-item') && onNavigate?.()}>
      <div className="sidebar-top">
        <div className="brand">
          <span className="brand-logo">
            <CircleCheck size={16} strokeWidth={2.5} />
          </span>
          Doable
        </div>
        <div className="sidebar-top-actions">
          <SyncIndicator onOpen={() => openDialog({ kind: 'settings' })} />
          <button type="button" className="icon-btn" aria-label="Close sidebar (M)" title="Close sidebar (M)" onClick={toggleSidebar}>
            <PanelLeft size={18} />
          </button>
        </div>
      </div>

      <nav className="sidebar-nav">
        <button type="button" className="nav-item add-task-nav" onClick={() => openQuickAdd(defaultsForRoute(route, inbox.id))}>
          <span className="add-circle">
            <Plus size={14} strokeWidth={3} />
          </span>
          <span className="nav-label">Add task</span>
        </button>
        <NavItem icon={<Search size={18} />} label="Search" onClick={() => openDialog({ kind: 'search' })} />
        <NavItem icon={<Inbox size={18} />} label="Inbox" count={countIn(inbox)} target={{ view: 'inbox' }} />
        <NavItem icon={<TodayIcon />} label="Today" count={todayCount} target={{ view: 'today' }} />
        <NavItem icon={<CalendarDays size={18} />} label="Upcoming" target={{ view: 'upcoming' }} />
        <NavItem icon={<ChartGantt size={18} />} label="Timeline" target={{ view: 'timeline' }} />
        <NavItem icon={<LayoutGrid size={18} />} label="Filters & Labels" target={{ view: 'filters-labels' }} />
        <NavItem icon={<CircleCheck size={18} />} label="Completed" target={{ view: 'completed' }} />
      </nav>

      <div className="sidebar-scroll">
        {hasFavorites && (
          <section className="sidebar-section">
            <div className="sidebar-heading">
              <span>Favorites</span>
            </div>
            {favProjects.map((p) => (
              <NavItem key={p.id} icon={<ProjectIcon project={p} size={18} />} label={p.name} count={countIn(p)} target={{ view: 'project', id: p.id }} />
            ))}
            {favLabels.map((l) => (
              <NavItem key={l.id} icon={<Tag size={18} style={{ color: colorHex(l.color) }} />} label={l.name} target={{ view: 'label', name: l.name }} />
            ))}
            {favFilters.map((f) => (
              <NavItem key={f.id} icon={<Droplet size={18} style={{ color: colorHex(f.color) }} />} label={f.name} target={{ view: 'filter', id: f.id }} />
            ))}
          </section>
        )}

        <section className="sidebar-section">
          <div className="sidebar-heading">
            <span>My Projects</span>
            <div className="heading-actions">
              <button type="button" className="icon-btn" aria-label="Add project" title="Add project" onClick={() => openDialog({ kind: 'project' })}>
                <Plus size={16} />
              </button>
              <button type="button" className="icon-btn" aria-label="Toggle projects" onClick={() => setProjectsOpen((o) => !o)}>
                {projectsOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </button>
            </div>
          </div>
          {projectsOpen &&
            projectTree(projects).map(({ project, depth }) => <ProjectNavItem key={project.id} project={project} count={countIn(project)} indent={depth} />)}
          {projectsOpen && projects.length <= 1 && (
            <button type="button" className="sidebar-empty" onClick={() => openDialog({ kind: 'project' })}>
              + Add your first project
            </button>
          )}
        </section>
      </div>

      <div className="sidebar-footer">
        <NavItem icon={<Settings size={18} />} label="Settings" onClick={() => openDialog({ kind: 'settings' })} />
      </div>
    </aside>
  );
}
