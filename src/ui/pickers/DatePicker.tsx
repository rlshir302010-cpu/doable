import { addMonths, eachDayOfInterval, endOfMonth, endOfWeek, format, isSameMonth, startOfMonth, startOfWeek } from 'date-fns';
import { CalendarArrowUp, CalendarX, ChevronLeft, ChevronRight, Circle, Clock, Repeat, Sofa, Sun, Sunrise, X } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { addDaysStr, formatDateLabel, fromDateStr, toDateStr, todayStr } from '../../domain/dates';
import { parseQuickAdd } from '../../domain/quickAdd';
import { firstOccurrence } from '../../domain/recurrence';
import type { Due } from '../../domain/types';
import { useSettings } from '../../state/settings';
import { Menu, MenuItem } from '../common/Menu';
import { Popover, usePopover } from '../common/Popover';

/** Parses free text typed into the date box: "next friday 3pm", "every 2 weeks", "in 3 days". */
export function parseDueText(text: string): Due | null {
  if (!text.trim()) return null;
  return parseQuickAdd(text, { now: new Date(), projects: [], sections: [], labels: [], defaultProjectId: '' }).due;
}

const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

interface DatePickerProps {
  value: Due | null;
  onChange: (due: Due | null) => void;
  onClose: () => void;
}

export function DatePicker({ value, onChange, onClose }: DatePickerProps) {
  const weekStart = useSettings((s) => s.weekStart);
  const today = todayStr();
  const [text, setText] = useState('');
  const [month, setMonth] = useState(() => startOfMonth(fromDateStr(value?.date ?? today)));
  const [showTime, setShowTime] = useState(!!value?.time);
  const repeatMenu = usePopover();
  const typed = useMemo(() => parseDueText(text), [text]);

  const dow = new Date().getDay();
  const weekendOffset = dow === 6 || dow === 0 ? 0 : 6 - dow;
  const nextMondayOffset = (8 - dow) % 7 || 7;

  const pick = (date: string | null) => {
    onChange(date ? { date, time: value?.time ?? null, recurrence: value?.recurrence ?? null } : null);
    onClose();
  };

  const days = eachDayOfInterval({
    start: startOfWeek(month, { weekStartsOn: weekStart }),
    end: endOfWeek(endOfMonth(month), { weekStartsOn: weekStart }),
  });
  const weekdayNames = days.slice(0, 7).map((d) => format(d, 'EEEEE'));

  const base = value?.date ?? today;
  const baseDate = fromDateStr(base);
  const wd = format(baseDate, 'EEEE').toLowerCase();
  const repeatOptions: { label: string; rrule: string; text: string }[] = [
    { label: 'Every day', rrule: 'FREQ=DAILY', text: 'every day' },
    { label: `Every week on ${format(baseDate, 'EEEE')}`, rrule: `FREQ=WEEKLY;BYDAY=${wd.slice(0, 2).toUpperCase()}`, text: `every ${wd}` },
    { label: 'Every weekday (Mon - Fri)', rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', text: 'every weekday' },
    { label: `Every month on the ${ordinal(baseDate.getDate())}`, rrule: `FREQ=MONTHLY;BYMONTHDAY=${baseDate.getDate()}`, text: `every ${ordinal(baseDate.getDate())}` },
    { label: `Every year on ${format(baseDate, 'MMMM d')}`, rrule: `FREQ=YEARLY;BYMONTH=${baseDate.getMonth() + 1};BYMONTHDAY=${baseDate.getDate()}`, text: `every ${format(baseDate, 'MMM d').toLowerCase()}` },
  ];

  return (
    <div className="date-picker">
      <div className="dp-input-row">
        <input
          autoFocus
          className="dp-input"
          placeholder="Type a date, e.g. next friday 5pm"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && typed) {
              e.preventDefault();
              onChange(typed);
              onClose();
            }
          }}
        />
      </div>
      {text && (
        <button type="button" className="dp-typed" disabled={!typed} onClick={() => typed && (onChange(typed), onClose())}>
          {typed ? (
            <>
              <span>{typed.recurrence ? `Repeats ${typed.recurrence.text}` : format(fromDateStr(typed.date), 'EEE MMM d yyyy')}</span>
              <span className="muted">{typed.time ?? ''}</span>
            </>
          ) : (
            <span className="muted">Can't understand that date yet</span>
          )}
        </button>
      )}
      <div className="dp-quick">
        <QuickOption icon={<Sun size={18} />} tone="today" label="Today" hint={format(new Date(), 'EEE')} onClick={() => pick(today)} />
        <QuickOption icon={<Sunrise size={18} />} tone="tomorrow" label="Tomorrow" hint={format(fromDateStr(addDaysStr(today, 1)), 'EEE')} onClick={() => pick(addDaysStr(today, 1))} />
        <QuickOption icon={<Sofa size={18} />} tone="weekend" label="This weekend" hint={format(fromDateStr(addDaysStr(today, weekendOffset)), 'EEE')} onClick={() => pick(addDaysStr(today, weekendOffset))} />
        <QuickOption icon={<CalendarArrowUp size={18} />} tone="week" label="Next week" hint={format(fromDateStr(addDaysStr(today, nextMondayOffset)), 'EEE MMM d')} onClick={() => pick(addDaysStr(today, nextMondayOffset))} />
        {value && <QuickOption icon={<CalendarX size={18} />} tone="none" label="No date" onClick={() => pick(null)} />}
      </div>

      <div className="dp-cal">
        <div className="dp-cal-head">
          <span className="dp-month">{format(month, 'MMM yyyy')}</span>
          <div className="dp-nav">
            <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => setMonth((m) => addMonths(m, -1))}>
              <ChevronLeft size={16} />
            </button>
            <button type="button" className="icon-btn" aria-label="This month" onClick={() => setMonth(startOfMonth(new Date()))}>
              <Circle size={10} />
            </button>
            <button type="button" className="icon-btn" aria-label="Next month" onClick={() => setMonth((m) => addMonths(m, 1))}>
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
        <div className="dp-grid">
          {weekdayNames.map((n, i) => (
            <span key={i} className="dp-wd">
              {n}
            </span>
          ))}
          {days.map((d) => {
            const ds = toDateStr(d);
            const cls = ['dp-day', !isSameMonth(d, month) && 'other', ds === today && 'today', ds === value?.date && 'selected', ds < today && 'past']
              .filter(Boolean)
              .join(' ');
            return (
              <button type="button" key={ds} className={cls} onClick={() => pick(ds)} title={formatDateLabel(ds)}>
                {d.getDate()}
              </button>
            );
          })}
        </div>
      </div>

      <div className="dp-footer">
        {showTime ? (
          <div className="dp-time">
            <input
              type="time"
              value={value?.time ?? ''}
              onChange={(e) => onChange({ date: value?.date ?? today, time: e.target.value || null, recurrence: value?.recurrence ?? null })}
            />
            <button
              type="button"
              className="icon-btn"
              aria-label="Remove time"
              onClick={() => {
                setShowTime(false);
                if (value) onChange({ ...value, time: null });
              }}
            >
              <X size={14} />
            </button>
          </div>
        ) : (
          <button type="button" className="btn-ghost" onClick={() => setShowTime(true)}>
            <Clock size={16} /> Time
          </button>
        )}
        <button type="button" className={`btn-ghost${value?.recurrence ? ' active' : ''}`} onClick={repeatMenu.toggle}>
          <Repeat size={16} /> {value?.recurrence ? value.recurrence.text : 'Repeat'}
        </button>
        {repeatMenu.anchor && (
          <Popover anchor={repeatMenu.anchor} onClose={repeatMenu.close} placement="bottom-end">
            <Menu>
              {repeatOptions.map((o) => (
                <MenuItem
                  key={o.rrule}
                  label={o.label}
                  checked={value?.recurrence?.rrule === o.rrule}
                  onClick={() => {
                    onChange({ date: firstOccurrence(o.rrule, base < today ? today : base), time: value?.time ?? null, recurrence: { rrule: o.rrule, text: o.text, fromCompletion: false } });
                    repeatMenu.close();
                  }}
                />
              ))}
              {value?.recurrence && (
                <MenuItem
                  label="Doesn't repeat"
                  onClick={() => {
                    onChange({ ...value, recurrence: null });
                    repeatMenu.close();
                  }}
                />
              )}
              <div className="menu-note">Tip: type any repeat, e.g. "every other tue" or "every! 3 days", in the box above.</div>
            </Menu>
          </Popover>
        )}
      </div>
    </div>
  );
}

function QuickOption({ icon, label, hint, tone, onClick }: { icon: ReactNode; label: string; hint?: string; tone: string; onClick: () => void }) {
  return (
    <button type="button" className="dp-quick-item" onClick={onClick}>
      <span className={`dp-quick-icon qt-${tone}`}>{icon}</span>
      <span className="dp-quick-label">{label}</span>
      {hint && <span className="dp-quick-hint">{hint}</span>}
    </button>
  );
}
