import 'fake-indexeddb/auto';
import { todayStr, addDaysStr } from '../domain/dates';
import { db } from './db';
import { addTask, completeTask, deleteTask, ensureLabels, updateTask, uncompleteTask } from './repo';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe('repo', () => {
  it('completes a task (and its sub-tasks) with undo', async () => {
    const parent = await addTask({ content: 'Parent', projectId: 'p' });
    const child = await addTask({ content: 'Child', projectId: 'p', parentId: parent.id });
    const { undo, nextDue } = await completeTask(parent.id);
    expect(nextDue).toBeNull();
    expect((await db.tasks.get(parent.id))?.completed).toBe(true);
    expect((await db.tasks.get(child.id))?.completed).toBe(true);
    const liveCompletions = async () => (await db.completions.toArray()).filter((c) => !c.deletedAt).length;
    expect(await liveCompletions()).toBe(1);

    await undo();
    expect((await db.tasks.get(parent.id))?.completed).toBe(false);
    expect((await db.tasks.get(child.id))?.completed).toBe(false);
    expect(await liveCompletions()).toBe(0);
  });

  it('moves a recurring task to its next date instead of completing it', async () => {
    const today = todayStr();
    const t = await addTask({
      content: 'Stretch',
      projectId: 'p',
      due: { date: today, time: '08:00', recurrence: { rrule: 'FREQ=DAILY', text: 'every day', fromCompletion: false } },
    });
    const { nextDue } = await completeTask(t.id);
    const stored = await db.tasks.get(t.id);
    expect(stored?.completed).toBe(false);
    expect(stored?.due?.date).toBe(addDaysStr(today, 1));
    expect(nextDue?.time).toBe('08:00');
    expect((await db.completions.toArray())[0].recurring).toBe(true);
  });

  it('uncompletes a sub-task together with its completed parent', async () => {
    const parent = await addTask({ content: 'Parent', projectId: 'p' });
    const child = await addTask({ content: 'Child', projectId: 'p', parentId: parent.id });
    await completeTask(parent.id);
    await uncompleteTask(child.id);
    expect((await db.tasks.get(parent.id))?.completed).toBe(false);
    expect((await db.tasks.get(child.id))?.completed).toBe(false);
  });

  it('takes sub-tasks along when a task moves to another project', async () => {
    const parent = await addTask({ content: 'Parent', projectId: 'a' });
    const child = await addTask({ content: 'Child', projectId: 'a', parentId: parent.id });
    await updateTask(parent.id, { projectId: 'b', sectionId: null });
    expect((await db.tasks.get(child.id))?.projectId).toBe('b');
    expect((await db.tasks.get(child.id))?.parentId).toBe(parent.id);
  });

  it('soft-deletes a task tree and can restore it', async () => {
    const parent = await addTask({ content: 'Parent', projectId: 'a' });
    const child = await addTask({ content: 'Child', projectId: 'a', parentId: parent.id });
    const undo = await deleteTask(parent.id);
    expect((await db.tasks.get(child.id))?.deletedAt).not.toBeNull();
    await undo();
    expect((await db.tasks.get(child.id))?.deletedAt).toBeNull();
  });

  it('creates labels once, case-insensitively', async () => {
    await ensureLabels(['Errand', 'phone']);
    await ensureLabels(['errand', 'PHONE', 'quick']);
    expect((await db.labels.toArray()).map((l) => l.name).sort()).toEqual(['Errand', 'phone', 'quick']);
  });

  it('places new tasks after a given sibling', async () => {
    const a = await addTask({ content: 'A', projectId: 'p' });
    const c = await addTask({ content: 'C', projectId: 'p' });
    const b = await addTask({ content: 'B', projectId: 'p', afterTaskId: a.id });
    const sorted = (await db.tasks.toArray()).sort((x, y) => (x.order < y.order ? -1 : 1)).map((t) => t.id);
    expect(sorted).toEqual([a.id, b.id, c.id]);
  });
});
