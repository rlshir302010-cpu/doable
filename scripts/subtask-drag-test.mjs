// Sub-task tree check: opens a task's detail window and drags sub-tasks right (make sub-task),
// left (lift a level) and far left (out of the opened task), checking the saved tree each time.
// Usage: npm run build && node scripts/subtask-drag-test.mjs [screenshot-dir]
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';

const outDir = path.resolve(process.argv[2] ?? 'out/screenshots');
mkdirSync(outDir, { recursive: true });
const profile = mkdtempSync(path.join(tmpdir(), 'doable-subtasks-'));
const errors = [];
const fail = (msg) => {
  throw new Error(msg);
};

const env = { ...process.env, DOABLE_USER_DATA: profile };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.'], env });
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setSize(1300, 900);
    w.center();
  });
  await page.waitForSelector('.sidebar');

  await page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('doable');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = db.transaction(['projects', 'tasks'], 'readwrite');
    const now = Date.now();
    const base = () => ({ id: crypto.randomUUID(), createdAt: now, updatedAt: now, deletedAt: null });
    const project = { ...base(), name: 'מעבדה', color: 'teal', parentId: null, order: 'b0', isInbox: false, isFavorite: false, view: 'list' };
    tx.objectStore('projects').put(project);
    let n = 0;
    const task = (parentId, content, order) => {
      const t = { ...base(), content, description: '', projectId: project.id, sectionId: null, parentId, order, priority: 4, labels: [], due: null, reminders: [], completed: false, completedAt: null, collapsed: false };
      tx.objectStore('tasks').put(t);
      n++;
      return t.id;
    };
    const root = task(null, 'Phase 1 samples', 'a0');
    task(null, 'Next step', 'a1');
    task(root, 'Samples Prep', 'a0');
    task(root, 'לקבל את הדגימות הראשונות', 'a1');
    const prep = task(root, 'להכין את הדגימותן', 'a2');
    task(prep, 'heat inactivation', 'a0');
    task(root, 'לתכנן את הניסוי', 'a3');
    task(root, 'להריץ את הניסוי הגדול', 'a4');
    await new Promise((res) => (tx.oncomplete = res));
  });
  await page.reload();
  await page.waitForSelector('.sidebar');
  await page.locator('.sidebar .nav-item', { hasText: 'מעבדה' }).first().click();
  await page.locator('.task-row', { hasText: 'Phase 1 samples' }).first().click();
  await page.waitForSelector('.task-detail .subtask-tree');

  const tree = () =>
    page.evaluate(async () => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open('doable');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const all = await new Promise((res) => (db.transaction('tasks').objectStore('tasks').getAll().onsuccess = (e) => res(e.target.result)));
      const byId = new Map(all.map((t) => [t.id, t]));
      return Object.fromEntries(all.map((t) => [t.content, t.parentId ? byId.get(t.parentId).content : null]));
    });
  const rowsShown = () => page.locator('.task-detail .subtask-tree .tree-row').evaluateAll((els) => els.map((e) => `${e.innerText.split('\n')[0]}@${parseInt(e.style.marginLeft) || 0}`));

  /** Drags a sub-task's grip by (dx, dy) in small steps, like a hand would. */
  const drag = async (name, dx, dy, shot) => {
    const row = page.locator('.task-detail .tree-row', { hasText: name }).first();
    await row.hover();
    const box = await row.locator('.drag-handle').boundingBox();
    if (!box) fail(`no grip for ${name}`);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 8, y + 2, { steps: 2 });
    for (let i = 1; i <= 8; i++) await page.mouse.move(x + (dx * i) / 8, y + (dy * i) / 8, { steps: 2 });
    await page.waitForTimeout(120);
    if (shot) await page.screenshot({ path: path.join(outDir, shot) });
    await page.mouse.up();
    await page.waitForTimeout(250);
  };

  console.log('start:', (await rowsShown()).join(' | '));
  await page.screenshot({ path: path.join(outDir, 'sub-1-start.png') });

  // 1. Drag "לתכנן את הניסוי" to the right → sub-task of the row above (להכין את הדגימותן).
  await drag('לתכנן את הניסוי', 40, 0, 'sub-2-indenting.png');
  let t = await tree();
  if (t['לתכנן את הניסוי'] !== 'להכין את הדגימותן') fail(`indent: parent is ${t['לתכנן את הניסוי']}`);
  console.log('after indent:', (await rowsShown()).join(' | '));

  // 2. Drag "heat inactivation" to the left → direct sub-task of Phase 1 samples.
  await drag('heat inactivation', -40, 0);
  t = await tree();
  if (t['heat inactivation'] !== 'Phase 1 samples') fail(`outdent: parent is ${t['heat inactivation']}`);
  console.log('after outdent:', (await rowsShown()).join(' | '));

  // 3. Move "Samples Prep" down one row and right → sub-task of לקבל את הדגימות...
  const rowH = (await page.locator('.task-detail .tree-row').first().boundingBox()).height;
  await drag('Samples Prep', 40, rowH * 1.1);
  t = await tree();
  if (t['Samples Prep'] !== 'לקבל את הדגימות הראשונות') fail(`move+indent: parent is ${t['Samples Prep']}`);
  console.log('after move+indent:', (await rowsShown()).join(' | '));

  // 4. Drag "להריץ את הניסוי הגדול" far left → no longer a sub-task; it sits after Phase 1 samples.
  await drag('להריץ את הניסוי הגדול', -80, 0, 'sub-3-outside.png');
  t = await tree();
  if (t['להריץ את הניסוי הגדול'] !== null) fail(`out: parent is ${t['להריץ את הניסוי הגדול']}`);
  if (await page.locator('.task-detail .tree-row', { hasText: 'להריץ את הניסוי הגדול' }).count()) fail('moved-out task still listed');
  console.log('after move out:', (await rowsShown()).join(' | '));
  await page.screenshot({ path: path.join(outDir, 'sub-4-end.png') });

  // The project list shows it as a top-level task between Phase 1 samples and Next step.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  const top = await page.locator('.view .task-list > div > .task-row .task-content, .view .task-list > .task-row .task-content').allInnerTexts();
  console.log('project rows:', top.join(' | '));
  await page.screenshot({ path: path.join(outDir, 'sub-5-project.png') });

  if (errors.length) fail(`errors:\n${errors.join('\n')}`);
  console.log('SUBTASK TREE OK');
} finally {
  await app.close();
  rmSync(profile, { recursive: true, force: true });
}
