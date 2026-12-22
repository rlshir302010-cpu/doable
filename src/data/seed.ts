import { addDaysStr, todayStr } from '../domain/dates';
import { firstOccurrence } from '../domain/recurrence';
import type { Due, Project } from '../domain/types';
import { db } from './db';
import { addFilter, addProject, addSection, addTask, ensureLabels, updateLabel } from './repo';

let seeding: Promise<void> | null = null;

/** First launch: create the Inbox plus a few example projects that show off the features. */
export function ensureSeeded(): Promise<void> {
  seeding ??= seed();
  return seeding;
}

async function seed(): Promise<void> {
  if ((await db.projects.count()) > 0) return;

  const t = Date.now();
  const inbox: Project = {
    id: crypto.randomUUID(),
    createdAt: t,
    updatedAt: t,
    deletedAt: null,
    name: 'Inbox',
    color: 'charcoal',
    parentId: null,
    order: 'a0',
    isInbox: true,
    isFavorite: false,
    view: 'list',
  };
  await db.projects.add(inbox);

  const today = todayStr();
  const day = (n: number, time: string | null = null): Due => ({ date: addDaysStr(today, n), time, recurrence: null });
  const every = (rrule: string, text: string, time: string | null = null): Due => ({
    date: firstOccurrence(rrule, today),
    time,
    recurrence: { rrule, text, fromCompletion: false },
  });
  const dow = new Date().getDay();
  const nextMonday = (8 - dow) % 7 || 7;

  await ensureLabels(['errand', 'phone', 'quick']);
  for (const l of await db.labels.toArray()) {
    const color = { errand: 'green', phone: 'sky_blue', quick: 'yellow' }[l.name] as 'green' | 'sky_blue' | 'yellow';
    await updateLabel(l.id, { color });
  }

  const welcome = await addTask({
    content: 'Welcome to Doable! Click this task to open it',
    description: 'Tasks can have descriptions, sub-tasks, comments, labels, reminders and repeating dates.',
    projectId: inbox.id,
    due: day(0),
    priority: 2,
  });
  await addTask({ content: 'Press Q anywhere to open Quick Add', projectId: inbox.id, parentId: welcome.id });
  await addTask({ content: 'Press / to search, and ? to see every keyboard shortcut', projectId: inbox.id, parentId: welcome.id });
  await addTask({ content: 'Drag the handle on the left of a task to reorder it', projectId: inbox.id, parentId: welcome.id });
  await addTask({
    content: 'Try Quick Add: type "Call mom tomorrow at 5pm p1 #Personal @phone"',
    projectId: inbox.id,
    labels: ['quick'],
  });
  await addTask({ content: 'Check off this task when you are done', projectId: inbox.id, due: day(0) });

  const personal = await addProject({ name: 'Personal', color: 'blue', parentId: null, isFavorite: true, view: 'list' });
  await addTask({ content: 'Water the plants', projectId: personal.id, due: every('FREQ=DAILY;INTERVAL=3', 'every 3 days') });
  await addTask({ content: 'Pay rent', projectId: personal.id, priority: 1, due: every('FREQ=MONTHLY;BYMONTHDAY=1', 'every 1st at 9am', '09:00') });
  const groceries = await addTask({ content: 'Buy groceries', projectId: personal.id, due: day(1, '18:00'), labels: ['errand'] });
  await addTask({ content: 'Milk', projectId: personal.id, parentId: groceries.id });
  await addTask({ content: 'Eggs', projectId: personal.id, parentId: groceries.id });
  await addTask({ content: 'Book a dentist appointment', projectId: personal.id, priority: 3, due: day(nextMonday), labels: ['phone'] });
  await addTask({ content: 'Return library books', projectId: personal.id, due: day(-2), labels: ['errand'] });

  const work = await addProject({ name: 'Work', color: 'berry_red', parentId: null, isFavorite: false, view: 'board' });
  const todo = await addSection(work.id, 'To do');
  const doing = await addSection(work.id, 'In progress');
  const review = await addSection(work.id, 'Review');
  await addTask({ content: 'Prepare slides for the Monday meeting', projectId: work.id, sectionId: todo.id, priority: 2, due: day(nextMonday, '10:00') });
  await addTask({ content: "Reply to Dana's email", projectId: work.id, sectionId: todo.id, due: day(0), labels: ['quick'] });
  await addTask({
    content: 'Write the project proposal',
    description: 'Scope, timeline and budget. Share a draft before Friday.',
    projectId: work.id,
    sectionId: doing.id,
    priority: 1,
    due: day(3),
  });
  await addTask({ content: 'Review the budget spreadsheet', projectId: work.id, sectionId: review.id, priority: 3 });

  await addFilter({ name: 'Priority 1', query: 'p1', color: 'red', isFavorite: false });
  await addFilter({ name: 'This week at work', query: '#Work & 7 days', color: 'berry_red', isFavorite: false });
}
