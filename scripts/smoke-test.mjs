// End-to-end smoke test: launches the built desktop app with a throwaway profile,
// clicks through the main features and saves screenshots.
// Usage: npm run build && node scripts/smoke-test.mjs [screenshot-dir]
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';

const outDir = path.resolve(process.argv[2] ?? 'out/screenshots');
mkdirSync(outDir, { recursive: true });
const profile = mkdtempSync(path.join(tmpdir(), 'doable-smoke-'));
const errors = [];
let step = 0;

// Editors like VS Code set ELECTRON_RUN_AS_NODE for their own processes; it would stop Electron from opening a window.
const env = { ...process.env, DOABLE_USER_DATA: profile };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.'], env });
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setSize(1280, 840);
    w.center();
  });
  await page.waitForSelector('.sidebar');
  await page.waitForTimeout(400);

  const shot = async (name) => {
    step++;
    const file = path.join(outDir, `${String(step).padStart(2, '0')}-${name}.png`);
    await page.screenshot({ path: file });
    console.log('screenshot', file);
  };
  const nav = (label) => page.locator('.sidebar .nav-item', { hasText: label }).first().click();

  await shot('today');

  // Quick Add with natural language
  await page.keyboard.press('q');
  await page.waitForSelector('.quick-add .hl-input');
  await page.keyboard.type('Call mom tomorrow at 5pm p1 #Personal @phone', { delay: 15 });
  await page.waitForTimeout(200);
  await shot('quick-add-typing');
  await page.locator('.quick-add .chip', { hasText: 'Tomorrow' }).click();
  await page.waitForSelector('.date-picker');
  await shot('quick-add-date-picker');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);

  // Personal project: the new task should be there
  await nav('Personal');
  await page.waitForSelector('.task-row >> text=Call mom');
  await shot('project-personal');

  // Complete a task → toast with Undo
  const row = page.locator('.task-row', { hasText: 'Book a dentist appointment' });
  await row.locator('.task-checkbox').click();
  await page.waitForSelector('.toast');
  await shot('completed-toast');

  // Task detail
  await nav('Inbox');
  await page.locator('.task-row', { hasText: 'Welcome to Doable' }).click();
  await page.waitForSelector('.task-detail');
  await page.locator('.comment-composer textarea').fill('This is a comment');
  await page.locator('.comment-composer .btn-primary').click();
  await page.waitForTimeout(200);
  await shot('task-detail');
  await page.keyboard.press('Escape');

  // Upcoming, board, filters
  await nav('Upcoming');
  await page.waitForSelector('.upcoming-strip');
  await shot('upcoming');
  await nav('Work');
  await page.waitForSelector('.board');
  await shot('board');
  await nav('Filters & Labels');
  await shot('filters-labels');
  await page.locator('.fl-row', { hasText: 'Priority 1' }).click();
  await page.waitForTimeout(200);
  await shot('filter-p1');

  // Hover menu on a row
  await nav('Today');
  const first = page.locator('.task-row').first();
  await first.hover();
  await first.locator('.task-actions .icon-btn').last().click();
  await page.waitForSelector('.task-menu');
  await shot('task-menu');
  await page.keyboard.press('Escape');

  // Search
  await page.keyboard.press('/');
  await page.keyboard.type('rent');
  await page.waitForTimeout(150);
  await shot('search');
  await page.keyboard.press('Escape');

  // Dark theme via Settings
  await nav('Settings');
  await page.locator('.theme-card', { hasText: 'Dark' }).click();
  await shot('settings-dark');
  await page.keyboard.press('Escape');
  await nav('Today');
  await page.waitForTimeout(200);
  await shot('today-dark');
} finally {
  await app.close();
  rmSync(profile, { recursive: true, force: true });
}

if (errors.length) {
  console.log('\nERRORS:\n' + errors.join('\n'));
  process.exitCode = 1;
} else {
  console.log('\nNo errors.');
}
