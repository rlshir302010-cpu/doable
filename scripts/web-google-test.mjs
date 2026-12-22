// Browser-version check: the desktop app signs in to a local fake Google and uploads its tasks,
// then the web build (in Microsoft Edge) signs in through the redirect flow, takes the tasks
// from the account, and edits travel both ways.
// Usage: npm run build && node scripts/web-google-test.mjs [screenshot-dir]
// (builds the web version itself, pointed at the fake Google, into out/web-test)
import { execSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron, chromium } from 'playwright-core';
import { FakeGoogle } from '../src/sync/testing/fakeGoogle.ts';

const outDir = path.resolve(process.argv[2] ?? 'out/screenshots-web');
mkdirSync(outDir, { recursive: true });
const EMAIL = 'test.user@gmail.com';
const GOOGLE_PORT = 47811;
const WEB_PORT = 47812;
const google = new FakeGoogle();
const results = [];
const errors = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);

// ── fake Google (with CORS, as the real one has for browsers) ───────────────
let tokens = 0;
const b64url = (s) => Buffer.from(s).toString('base64url');
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE' };
const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks).toString('utf8');
  const url = new URL(req.url, 'http://fake');
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...cors });
    res.end(typeof data === 'string' ? data : JSON.stringify(data));
  };
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
  if (url.pathname === '/o/oauth2/v2/auth') {
    const ok = url.searchParams.get('code_challenge_method') === 'S256' && url.searchParams.get('access_type') === 'offline';
    const back = new URL(url.searchParams.get('redirect_uri'));
    back.search = new URLSearchParams({ ...(ok ? { code: 'fake-code' } : { error: 'bad_request' }), state: url.searchParams.get('state') }).toString();
    res.writeHead(302, { Location: back.toString() });
    return res.end();
  }
  if (url.pathname === '/token') {
    const p = new URLSearchParams(body);
    tokens++;
    if (p.get('grant_type') === 'authorization_code') {
      if (p.get('code') !== 'fake-code' || !p.get('code_verifier') || !p.get('client_secret')) return send(400, { error: 'invalid_grant' });
      return send(200, {
        access_token: `at-${tokens}`,
        expires_in: 3600,
        refresh_token: 'rt-1',
        scope: 'openid email https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/calendar.app.created',
        id_token: `x.${b64url(JSON.stringify({ email: EMAIL }))}.y`,
      });
    }
    if (p.get('grant_type') === 'refresh_token' && p.get('refresh_token') === 'rt-1') return send(200, { access_token: `at-${tokens}`, expires_in: 3600 });
    return send(400, { error: 'invalid_grant' });
  }
  if (url.pathname === '/revoke') return send(200, {});
  if (!(req.headers.authorization ?? '').startsWith('Bearer at-')) return send(401, { error: { message: 'Invalid Credentials' } });
  const r = await google.request({ method: req.method, url: `https://www.googleapis.com${req.url}`, body, contentType: req.headers['content-type'] });
  send(r.status, r.text);
});
await new Promise((r) => server.listen(GOOGLE_PORT, '127.0.0.1', r));
const endpoints = `http://127.0.0.1:${GOOGLE_PORT}`;

// ── the web build, served like GitHub Pages would (in a sub-folder) ────────
const webDir = path.resolve('out/web-test');
execSync(`npx vite build --outDir "${webDir}" --emptyOutDir`, { stdio: 'ignore', env: { ...process.env, VITE_GOOGLE_ENDPOINTS: endpoints } });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const web = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (!u.pathname.startsWith('/doable/')) return res.writeHead(404).end();
  let file = path.join(webDir, decodeURIComponent(u.pathname.slice('/doable/'.length)) || 'index.html');
  if (!existsSync(file) || file.endsWith(path.sep)) file = path.join(webDir, 'index.html');
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => web.listen(WEB_PORT, '127.0.0.1', r));
const siteUrl = `http://127.0.0.1:${WEB_PORT}/doable/`;

const profiles = [];
let desktopApp;
let browser;
try {
  // ── Desktop: signs in and uploads ──
  const profile = mkdtempSync(path.join(tmpdir(), 'doable-web-desktop-'));
  profiles.push(profile);
  const env = { ...process.env, DOABLE_USER_DATA: profile, DOABLE_GOOGLE_ENDPOINTS: endpoints, DOABLE_GOOGLE_TEST_BROWSER: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  desktopApp = await electron.launch({ args: ['.'], env });
  const D = await desktopApp.firstWindow();
  D.on('pageerror', (e) => errors.push(`desktop pageerror: ${e.message}`));
  await D.waitForSelector('.sidebar');
  const ui = (page) => ({
    nav: (label) => page.locator('.sidebar .nav-item', { hasText: label }).first().click(),
    openSettings: async () => {
      if (!(await page.locator('.settings-dialog').count())) await page.locator('.sidebar .nav-item', { hasText: 'Settings' }).first().click();
      await page.waitForSelector('.settings-dialog');
    },
    closeDialogs: async () => {
      while (await page.locator('.modal').count()) await page.keyboard.press('Escape');
    },
    fillClient: async () => {
      await page.locator('.google-card input').first().fill('fake-client.apps.googleusercontent.com');
      await page.locator('.google-card input[type=password]').fill('fake-secret');
      await page.locator('.google-card .btn-primary', { hasText: 'Save' }).click();
    },
    syncNow: async () => {
      if (!(await page.locator('.settings-dialog').count())) await page.locator('.sidebar .nav-item', { hasText: 'Settings' }).first().click();
      await page.locator('.google-card button', { hasText: 'Sync now' }).click();
      await page.waitForTimeout(300);
      await page.waitForFunction(() => !document.querySelector('.google-card .spin') && (document.querySelector('.google-account-text')?.textContent ?? '').includes('Synced'), null, { timeout: 20000 });
      while (await page.locator('.modal').count()) await page.keyboard.press('Escape');
    },
    titles: () => page.locator('.task-row .task-content').allInnerTexts(),
  });
  const d = ui(D);
  // A task only the desktop has, so we can see it arrive on the web.
  await D.keyboard.press('q');
  await D.keyboard.type('Made on the desktop');
  await D.keyboard.press('Enter');
  await D.waitForTimeout(300);
  await d.openSettings();
  await d.fillClient();
  await D.locator('.google-btn').click();
  await D.waitForFunction(() => (document.querySelector('.google-account-text')?.textContent ?? '').includes('Synced'), null, { timeout: 20000 });
  check('desktop: tasks uploaded', (google.driveSnapshot()?.tables.tasks.length ?? 0) >= 10);
  await d.closeDialogs();

  // ── Web, in Edge ──
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const W = await ctx.newPage();
  W.on('pageerror', (e) => errors.push(`web pageerror: ${e.message}`));
  W.on('console', (m) => m.type() === 'error' && !m.text().includes('404') && errors.push(`web console: ${m.text()}`));
  await W.goto(siteUrl);
  await W.waitForSelector('.sidebar');
  const w = ui(W);
  await w.openSettings();
  const guide = await W.locator('.google-card').innerText();
  check('web: setup guide asks for a Web application client with this site’s address', guide.includes('Web application') && guide.includes(siteUrl), guide.slice(0, 80));
  await W.waitForTimeout(500);
  await W.locator('.google-card').scrollIntoViewIfNeeded();
  await W.screenshot({ path: path.join(outDir, 'web-1-setup.png') });
  await w.fillClient();
  await W.locator('.google-btn').click();
  // Goes to (fake) Google and comes back to the site, then asks what to do with the account's tasks.
  await W.waitForSelector('.first-sync', { timeout: 20000 });
  check('web: came back to the site with a clean address', W.url() === siteUrl, W.url());
  await W.screenshot({ path: path.join(outDir, 'web-2-first-sync.png') });
  await W.locator('.choice-card', { hasText: 'Use the tasks from my Google account' }).click();
  await W.waitForSelector('.first-sync', { state: 'detached', timeout: 20000 });
  await W.waitForTimeout(500);
  await w.closeDialogs();
  await w.nav('Inbox');
  check('web: has the desktop’s tasks', (await w.titles()).includes('Made on the desktop'), JSON.stringify(await w.titles()));
  await W.screenshot({ path: path.join(outDir, 'web-3-inbox.png') });

  // Web → desktop.
  await W.keyboard.press('q');
  await W.keyboard.type('Made on the website');
  await W.keyboard.press('Enter');
  await W.waitForTimeout(300);
  await w.syncNow();
  await d.syncNow();
  await d.nav('Inbox');
  check('desktop: sees the task made on the website', (await d.titles()).includes('Made on the website'));

  // Reload keeps the sign-in (refresh token kept in the browser).
  await W.reload();
  await W.waitForSelector('.sidebar');
  await W.waitForSelector('.sync-indicator', { timeout: 20000 });
  check('web: still signed in after reloading', true);
  await w.nav('Inbox');
  check('web: tasks kept after reloading', (await w.titles()).includes('Made on the website'));
} catch (err) {
  check('run finished', false, err.message.split('\n')[0]);
} finally {
  await desktopApp?.close();
  await browser?.close();
  server.close();
  web.close();
  for (const p of profiles) rmSync(p, { recursive: true, force: true });
}

console.log(results.join('\n'));
if (errors.length) console.log(`errors:\n${errors.join('\n')}`);
const failed = results.filter((r) => r.startsWith('FAIL')).length;
console.log(failed || errors.length ? `${failed} FAILED` : 'WEB VERSION OK');
process.exit(failed || errors.length ? 1 : 0);
