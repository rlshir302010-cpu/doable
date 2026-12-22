import { Calendar, Flag, Hash, Inbox, Repeat } from 'lucide-react';
import { dueTone, formatDue } from '../../domain/dates';
import { COLORS, PRIORITY_COLORS, type ColorKey, type Due, type Priority, type Project } from '../../domain/types';
import { useSettings } from '../../state/settings';

export function colorHex(key: ColorKey): string {
  return COLORS[key]?.hex ?? COLORS.charcoal.hex;
}

export function ProjectIcon({ project, size = 16 }: { project: Project; size?: number }) {
  if (project.isInbox) return <Inbox size={size} className="project-icon" style={{ color: 'var(--inbox-blue)' }} />;
  return <Hash size={size} className="project-icon" style={{ color: colorHex(project.color) }} />;
}

export function PriorityFlag({ priority, size = 16 }: { priority: Priority; size?: number }) {
  const color = PRIORITY_COLORS[priority];
  return <Flag size={size} style={{ color }} fill={priority < 4 ? color : 'none'} />;
}

export function DueLabel({ due, showIcon = true }: { due: Due; showIcon?: boolean }) {
  const timeFormat = useSettings((s) => s.timeFormat);
  const tone = dueTone(due);
  return (
    <span className={`due tone-${tone}`}>
      {showIcon && <Calendar size={12} />}
      {formatDue(due, new Date(), timeFormat)}
      {due.recurrence && <Repeat size={12} />}
    </span>
  );
}

export function ColorDot({ color, size = 10 }: { color: ColorKey; size?: number }) {
  return <span className="color-dot" style={{ background: colorHex(color), width: size, height: size }} />;
}
