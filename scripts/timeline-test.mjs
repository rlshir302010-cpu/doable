// Timeline (Gantt) check: seeds workspaces → main projects (sections) → steps → sub-steps into a
// throwaway profile, drives the interactions and saves screenshots.
// Usage: npm run build && node scripts/timeline-test.mjs [screenshot-dir]
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';

const outDir = path.resolve(process.argv[2] ?? 'out/screenshots');
mkdirSync(outDir, { recursive: true });
const profile = mkdtempSync(path.join(tmpdir(), 'doable-timeline-'));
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
    w.setSize(1440, 900);
    w.center();
  });
  await page.waitForSelector('.sidebar');

  await page.evaluate(async () => {
    const idb = await new Promise((res, rej) => {
      const r = indexedDB.open('doable');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = idb.transaction(['projects', 'sections', 'tasks'], 'readwrite');
    const now = Date.now();
    const d = (offset) => {
      const x = new Date();
      x.setDate(x.getDate() + offset);
      return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    };
    const base = () => ({ id: crypto.randomUUID(), createdAt: now, updatedAt: now, deletedAt: null });
    let order = 0;
    const task = (projectId, sectionId, parentId, content, s, e) => {
      const t = {
        ...base(), content, description: '', projectId, sectionId, parentId, order: `a${String(order++).padStart(3, '0')}`, priority: 4, labels: [],
        due: e === null ? null : { date: d(e), time: null, recurrence: null }, startDate: s === null ? null : d(s), reminders: [], completed: false, completedAt: null, collapsed: false,
      };
      tx.objectStore('tasks').put(t);
      return t.id;
    };
    // [workspace, colour, [[main project, plannedStart, plannedEnd, [[step, s, e, [[sub, s, e]...]]...]]...]]
    const workspaces = [
      ['מעבדה', 'teal', [
        ['פרוייקט אלפא', 0, 120, [
          ['דגימות ראשונות', 5, 60, [['לקבל את הדגימות הראשונות', null, 10], ['heat inactivation', 12, 16], ['ניסוי כיול ראשוני', 20, 40], ['להריץ את הניסוי הגדול', 45, 60]]],
          ['Luminex', 70, 110, [['order the kits', null, 72]]],
          ['Monocytes Killing Assay', null, null, []],
        ]],
        ['פרוייקט נוגדנים', 20, 200, [
          ['Ordering reagents for neutrophils', 20, 50, [['order the elisa kits', null, 30]]],
          ['Degranulation Assays Neutrophils', 60, 140, []],
          ['ADCP (monocytes)', 120, 190, []],
        ]],
        ['פרוייקט CRP', null, null, [
          ['לכתוב את הפרוטוקול', 10, 35, [['write the protocol for the CRP', 10, 25], ['approve the protocol by Biana', null, 35]]],
          ['כיול ראשוני', 40, 90, []],
        ]],
        ['שוטף', null, null, [['לסכם את ההוראות לפלואו', null, 3, []]]],
      ]],
      ['רישיון לקטנוע', 'orange', [['__none__', null, null, [['לעשות ביטוח', null, 14, []], ['להעביר טסט', null, 40, []]]]]],
    ];
    let pi = 0;
    for (const [wsName, color, mains] of workspaces) {
      const project = { ...base(), name: wsName, color, parentId: null, order: `b${pi++}`, isInbox: false, isFavorite: false, view: 'list' };
      tx.objectStore('projects').put(project);
      let si = 0;
      for (const [mainName, ps, pe, steps] of mains) {
        let sectionId = null;
        if (mainName !== '__none__') {
          const section = { ...base(), projectId: project.id, name: mainName, order: `a${si++}`, collapsed: false, startDate: ps === null ? null : d(ps), endDate: pe === null ? null : d(pe) };
          tx.objectStore('sections').put(section);
          sectionId = section.id;
        }
        for (const [stepName, s, e, subs] of steps) {
          const stepId = task(project.id, sectionId, null, stepName, s, e);
          for (const [subName, ss, se] of subs) task(project.id, sectionId, stepId, subName, ss, se);
        }
      }
    }
    await new Promise((res) => (tx.oncomplete = res));
  });
  await page.reload();
  await page.waitForSelector('.sidebar');

  // Open the Timeline from the workspace's own page.
  await page.locator('.sidebar .nav-item', { hasText: 'מעבדה' }).first().click();
  await page.locator('.view-topbar button', { hasText: 'Timeline' }).click();
  await page.waitForSelector('.gantt-row');
  await page.waitForTimeout(300);
  const title = await page.locator('.timeline-view .view-title').innerText();
  if (!title.includes('מעבדה')) fail(`expected the lab workspace, got "${title}"`);
  const mains = await page.locator('.gantt-row.group.mainproj .gl-name').allInnerTexts();
  console.log('main projects:', mains.join(' | '));
  if (!mains.includes('פרוייקט אלפא') || !mains.includes('פרוייקט CRP')) fail('sections are not shown as main projects');
  const colors = await page.locator('.gantt-row.group.mainproj').evaluateAll((rows) => rows.map((r) => r.style.getPropertyValue('--pc')));
  if (new Set(colors).size !== colors.length) fail(`main projects share colours: ${colors}`);
  console.log('distinct colours:', colors.join(' '));
  if (!(await page.locator('.gantt-row.task.level-1', { hasText: 'heat inactivation' }).count())) fail('sub-steps missing');
  await page.screenshot({ path: path.join(outDir, 'tl-workspace.png') });

  // The name column must stay put when the chart is scrolled sideways.
  const scroll0 = await page.locator('.gantt-scroll').evaluate((el) => el.scrollLeft);
  await page.locator('.gantt-scroll').evaluate((el) => (el.scrollLeft = 600));
  await page.waitForTimeout(150);
  const xs = await page.locator('.gantt-row .gantt-label').evaluateAll((ls) => [...new Set(ls.map((l) => Math.round(l.getBoundingClientRect().x)))]);
  if (xs.length !== 1) fail(`name column moved with the chart: ${xs}`);
  console.log('name column pinned: ok');
  await page.locator('.gantt-scroll').evaluate((el, v) => (el.scrollLeft = v), scroll0);
  await page.waitForTimeout(150);

  // Move a step bar two weeks.
  const monthW = (await page.locator('.gs-month').nth(4).boundingBox()).width;
  const dayW = monthW / 30.5;
  const bar = page.locator('.gantt-bar', { hasText: 'Degranulation' });
  await bar.scrollIntoViewIfNeeded();
  const box = await bar.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + dayW * 7, box.y + box.height / 2, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2 + dayW * 14, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await page.waitForSelector('.toast');
  const moved = ((await bar.boundingBox()).x - box.x) / dayW;
  console.log(`step moved ~${moved.toFixed(1)} days`);
  if (moved < 12 || moved > 16) fail('bar did not move about 14 days');
  // Moves go in whole weeks: the new start is the first day of a week (1st, 8th, 15th or 22nd).
  const toastText = await page.locator('.toast').first().innerText();
  const startDay = Number(/→ \w+ (\d+)/.exec(toastText)?.[1]);
  console.log('after move:', toastText.split('\n')[0]);
  if (![1, 8, 15, 22].includes(startDay)) fail(`move did not snap to a week: ${toastText}`);

  // Plan the CRP main project by drawing across its row.
  const crp = page.locator('.gantt-row.group.mainproj', { hasText: 'פרוייקט CRP' });
  await crp.scrollIntoViewIfNeeded();
  const fr = await crp.locator('.gantt-track').boundingBox();
  const sx = box.x - dayW * 30;
  await page.mouse.move(sx, fr.y + fr.height / 2);
  await page.mouse.down();
  await page.mouse.move(sx + dayW * 50, fr.y + fr.height / 2, { steps: 6 });
  await page.mouse.move(sx + dayW * 100, fr.y + fr.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  if (!(await crp.locator('.gantt-bar.group').count())) fail('drawing a main-project plan failed');
  console.log('CRP planned:', ((await crp.locator('.gantt-bar.group').boundingBox()).width / dayW).toFixed(0), 'days');

  // Collapse one main project, then all.
  await page.locator('.gantt-row.group.mainproj', { hasText: 'פרוייקט אלפא' }).locator('.gl-toggle').click();
  await page.waitForTimeout(150);
  if (await page.locator('.gantt-row.task .gl-name', { hasText: 'Luminex' }).count()) fail('collapsing a main project failed');
  // A folded main project names its steps inside its row.
  const danny = page.locator('.gantt-row.group.mainproj', { hasText: 'פרוייקט אלפא' });
  const chipNames = await danny.locator('.gantt-chip .gc-label').allInnerTexts();
  console.log('names inside folded פרוייקט אלפא:', chipNames.join(' | '));
  if (!chipNames.includes('Luminex') || !chipNames.includes('דגימות ראשונות')) fail('folded row does not name its steps');

  // "Show": projects only → steps → everything.
  await page.locator('.segmented button', { hasText: 'Projects' }).click();
  await page.waitForTimeout(150);
  if (await page.locator('.gantt-row.task').count()) fail('Projects view left steps');
  await page.screenshot({ path: path.join(outDir, 'tl-projects.png') });
  await page.locator('.segmented button', { hasText: 'Steps' }).click();
  await page.waitForTimeout(150);
  if (!(await page.locator('.gantt-row.task', { hasText: 'Luminex' }).count())) fail('Steps view hides steps');
  if (await page.locator('.gantt-row.task .gl-name', { hasText: 'heat inactivation' }).count()) fail('Steps view shows sub-steps');
  const subNames = await page.locator('.gantt-row.task', { hasText: 'דגימות ראשונות' }).locator('.gc-label').allInnerTexts();
  if (!subNames.includes('heat inactivation')) fail('folded step does not name its sub-steps');
  await page.screenshot({ path: path.join(outDir, 'tl-steps.png') });
  await page.locator('.segmented button', { hasText: 'Everything' }).click();
  await page.waitForTimeout(150);
  const fullNames = await page.locator('.gantt-bar .gb-label').allInnerTexts();
  if (fullNames.some((n) => n.endsWith('…'))) fail('a bar name is cut');

  // Hide one step's sub-steps.
  const adnp = page.locator('.gantt-row.task', { hasText: 'דגימות ראשונות' });
  await adnp.locator('.gl-toggle').click();
  await page.waitForTimeout(150);
  if (await page.locator('.gantt-row.task .gl-name', { hasText: 'heat inactivation' }).count()) fail('sub-step collapse failed');
  await adnp.locator('.gl-toggle').click();
  console.log('collapsing: ok');

  // Change a main project's colour.
  await page.locator('.gantt-row.group.mainproj', { hasText: 'שוטף' }).locator('.gl-swatch').click();
  await page.locator('.color-cell[title="Charcoal"]').click();
  await page.waitForTimeout(150);
  const c = await page.locator('.gantt-row.group.mainproj', { hasText: 'שוטף' }).evaluate((r) => r.style.getPropertyValue('--pc'));
  if (c !== '#808080') fail(`colour change failed: ${c}`);
  console.log('colour change: ok');
  await page.locator('.gantt-scroll').evaluate((el) => el.scrollTo({ top: 0 }));
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(outDir, 'tl-workspace-after.png') });

  // Other workspace and the "All" overview.
  await page.locator('.ws-tab', { hasText: 'רישיון לקטנוע' }).click();
  await page.waitForTimeout(200);
  if (!(await page.locator('.gantt-row.task', { hasText: 'להעביר טסט' }).count())) fail('second workspace empty');
  await page.screenshot({ path: path.join(outDir, 'tl-scooter.png') });
  await page.locator('.ws-tab', { hasText: 'All' }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(outDir, 'tl-all.png') });

  // Click opens the task.
  await page.locator('.ws-tab', { hasText: 'מעבדה' }).click();
  await page.locator('.gantt-bar', { hasText: 'Luminex' }).click();
  await page.waitForSelector('.task-detail');
  await page.keyboard.press('Escape');
  console.log('click opens task: ok');

  // Custom time frame: fit exactly Jan–Jun of next year on screen.
  const nextYear = new Date().getFullYear() + 1;
  await page.locator('.segmented button', { hasText: 'Custom' }).click();
  await page.locator('.range-picker input').nth(0).fill(`${nextYear}-01`);
  await page.locator('.range-picker input').nth(1).fill(`${nextYear}-06`);
  await page.screenshot({ path: path.join(outDir, 'tl-range-picker.png') });
  await page.locator('.range-picker button', { hasText: 'Show' }).click();
  await page.waitForTimeout(300);
  const fit = await page.evaluate(() => {
    const sc = document.querySelector('.gantt-scroll').getBoundingClientRect();
    const left = sc.left + 300;
    const vis = [...document.querySelectorAll('.gs-month')].filter((m) => {
      const b = m.getBoundingClientRect();
      return b.left >= left - 2 && b.right <= sc.right + 2;
    });
    return vis.map((m) => m.textContent);
  });
  console.log('months on screen:', fit.join(' '));
  if (fit.length !== 6 || !/^Jan/.test(fit[0]) || !/^Jun/.test(fit[5])) fail('custom time frame does not fit Jan–Jun');
  const label = await page.locator('[aria-label="Zoom"] button.on').innerText();
  if (!label.includes(`Jan ${nextYear}`) || !label.includes(`Jun ${nextYear}`)) fail(`custom button label: ${label}`);
  await page.screenshot({ path: path.join(outDir, 'tl-custom.png') });
  await page.locator('.segmented button', { hasText: '1Y' }).click();

  // Week and month lines run through the rows (the grid is drawn above the row colours).
  const gridOnTop = await page.evaluate(() => {
    const z = (sel) => Number(getComputedStyle(document.querySelector(sel)).zIndex);
    return z('.gantt-grid') >= 1 && z('.gantt-bar') > z('.gantt-grid');
  });
  if (!gridOnTop) fail('week lines are hidden behind the rows');
  console.log('week lines visible: ok');

  // Click a month: only what happens in it, fitted to the screen; click again to go back.
  const allRows = await page.locator('.gantt-row.task').count();
  const month = page.locator('.gs-month').nth(5);
  const monthName = await month.innerText();
  await month.click();
  await page.waitForTimeout(300);
  const focusRows = await page.locator('.gantt-row.task').count();
  const chip = await page.locator('.tl-focus').innerText();
  console.log(`only ${monthName}: ${focusRows} of ${allRows} task rows · "${chip.trim()}"`);
  if (!chip.includes(monthName.slice(0, 3))) fail('month filter chip missing');
  if (focusRows >= allRows) fail('month filter did not hide anything');
  const mb = await page.locator('.gs-month.focus').boundingBox();
  const sc = await page.locator('.gantt-scroll').boundingBox();
  if (mb.width < (sc.width - 300) * 0.9) fail('picked month does not fill the view');
  await page.screenshot({ path: path.join(outDir, 'tl-month.png') });
  await page.locator('.tl-focus').click();
  await page.waitForTimeout(200);
  if ((await page.locator('.gantt-row.task').count()) !== allRows) fail('clearing the month filter failed');
  console.log('month filter: ok');

  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(outDir, 'tl-dark.png') });

  if (errors.length) fail(`errors:\n${errors.join('\n')}`);
  console.log('TIMELINE OK');
} finally {
  await app.close();
  rmSync(profile, { recursive: true, force: true });
}
