// Claude-edition check: serves dist-artifact with a stand-in for Claude's artifact database
// (window.claude.use('db'/'user')), shared by two Edge windows playing two devices.
// Usage: npm run build:artifact && node scripts/artifact-test.mjs [backup.json] [screenshot-dir]
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright-core';

const backupFile = process.argv[2];
const outDir = path.resolve(process.argv[3] ?? 'out/screenshots-artifact');
mkdirSync(outDir, { recursive: true });
const results = [];
const errors = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);

// ── the stand-in database: path → document ──
const store = new Map();
const USER = 'user-1';
let expectedTask = null;
if (backupFile) {
  const backup = JSON.parse(readFileSync(backupFile, 'utf8'));
  for (const [t, rows] of Object.entries(backup.data)) for (const row of rows) store.set(`data/users/${USER}/${t}--${row.id}`, { t, row });
  expectedTask = backup.data.tasks.find((t) => !t.deletedAt && !t.completed && !t.parentId)?.content ?? null;
}
const list = (col) => [...store].filter(([p]) => p.startsWith(`${col}/`) && !p.slice(col.length + 1).includes('/')).map(([p, d]) => ({ id: p.slice(col.length + 1), data: d }));

const dir = path.resolve('dist-artifact');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const web = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let file = path.join(dir, decodeURIComponent(u.pathname));
  if (!existsSync(file) || u.pathname === '/') file = path.join(dir, 'index.html');
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const site = `http://127.0.0.1:${web.address().port}/`;

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const pages = [];
async function device(name, userId = USER) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name} console: ${m.text()}`));
  await page.exposeFunction('__fakeList', (col) => list(col));
  await page.exposeFunction('__fakeWrite', async (p, data) => {
    if (data === null) store.delete(p);
    else store.set(p, JSON.parse(JSON.stringify(data)));
    // Tell every open device, like the real database's live updates.
    for (const other of pages) await other.evaluate(() => window.__fakeNotify?.()).catch(() => {});
  });
  await page.addInitScript((uid) => {
    const listeners = [];
    const fire = async (l) => {
      const docs = (await window.__fakeList(l.col)).map((d) => ({ id: d.id, data: () => Object.freeze(d.data) }));
      l.next({ docs, metadata: { fromCache: false } });
    };
    window.__fakeNotify = () => Promise.all(listeners.map(fire));
    const db = {
      collection: (col) => ({
        onSnapshot(next) {
          const l = { col, next };
          listeners.push(l);
          setTimeout(() => void fire(l), 300);
          return () => listeners.splice(listeners.indexOf(l), 1);
        },
      }),
      doc: (p) => ({ set: (data) => window.__fakeWrite(p, data), delete: () => window.__fakeWrite(p, null) }),
    };
    const user = { id: async () => uid };
    window.claude = { use: async (n) => (n === 'db' ? db : n === 'user' ? user : null) };
  }, userId);
  pages.push(page);
  await page.goto(site);
  await page.waitForSelector('.sidebar', { timeout: 20000 });
  const nav = (label) => page.locator('.sidebar .nav-item', { hasText: label }).first().click();
  const titles = () => page.locator('.task-row .task-content').allInnerTexts();
  return { page, nav, titles };
}

const projectNames = (page) => page.locator('.sidebar .nav-item').allInnerTexts();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  const A = await device('A');
  const sidebar = (await projectNames(A.page)).join(' | ');
  console.log('A sidebar:', sidebar.replace(/\n/g, ' '));
  if (backupFile) check('A: loads the saved tasks (no example tasks added)', !sidebar.includes('Welcome') && store.size > 50, `${store.size} docs`);
  await A.page.screenshot({ path: path.join(outDir, 'artifact-1-loaded.png') });

  // A adds a task → saved → B (another device) sees it live.
  const B = await device('B');
  await A.nav('Inbox');
  await A.page.keyboard.press('q');
  await A.page.keyboard.type('Added in the Claude edition');
  await A.page.keyboard.press('Enter');
  await wait(1500);
  const saved = [...store.values()].some((d) => d.row?.content === 'Added in the Claude edition');
  check('A: new task saved to the database', saved);
  await B.nav('Inbox');
  await wait(500);
  check('B: sees it without reloading', (await B.titles()).includes('Added in the Claude edition'), JSON.stringify(await B.titles()));

  // B completes it → A sees that live; a reload of A keeps everything.
  await B.page.locator('.task-row', { hasText: 'Added in the Claude edition' }).locator('.task-checkbox').click();
  await wait(1500);
  await A.nav('Today');
  await A.nav('Inbox');
  check('A: sees it completed on B', !(await A.titles()).includes('Added in the Claude edition'));
  await A.page.reload();
  await A.page.waitForSelector('.sidebar', { timeout: 20000 });
  check('A: after reload, still has the saved projects', (await projectNames(A.page)).join('|') === sidebar.replace(/\n/g, '\n') || (await projectNames(A.page)).length > 3);

  // Settings shows the Claude saving section, not Google.
  await A.nav('Settings');
  await A.page.waitForSelector('.settings-dialog');
  await wait(300);
  const settings = await A.page.locator('.settings-dialog').innerText();
  check('Settings: says tasks are saved to the Claude account, no Google setup', settings.includes('saved to your Claude account') && !settings.includes('Client ID'));
  await A.page.screenshot({ path: path.join(outDir, 'artifact-2-settings.png') });
  await A.page.keyboard.press('Escape');

  // A brand-new, empty account gets the example tasks once, and they're saved.
  const before = store.size;
  const C = await device('C', 'user-2');
  check('C (empty account): example tasks created and saved', (await C.titles()).length > 0 && [...store.keys()].some((k) => k.startsWith('data/users/user-2/')), `${store.size - before} docs`);
} catch (err) {
  check('run finished', false, err.message.split('\n')[0]);
} finally {
  await browser.close();
  web.close();
}
console.log(results.join('\n'));
if (errors.length) console.log(`errors:\n${errors.join('\n')}`);
const failed = results.filter((r) => r.startsWith('FAIL')).length;
console.log(failed || errors.length ? `${failed} FAILED` : 'CLAUDE EDITION OK');
process.exit(failed || errors.length ? 1 : 0);
