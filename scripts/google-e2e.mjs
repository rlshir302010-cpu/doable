// End-to-end test of Google sync with the real desktop app against a local fake Google
// (sign-in, Drive app folder, Calendar). Two app instances play two devices on one account.
// Usage: npm run build && node scripts/google-e2e.mjs [screenshot-dir]
import http from 'node:http';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';
import { FakeGoogle } from '../src/sync/testing/fakeGoogle.ts';

const outDir = path.resolve(process.argv[2] ?? 'out/screenshots-google');
mkdirSync(outDir, { recursive: true });
const EMAIL = 'test.user@gmail.com';
const google = new FakeGoogle();
const results = [];
const errors = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);

// ── fake Google over HTTP ──────────────────────────────────────────────────
let tokens = 0;
let generation = 1;
let lastLoginHint = null;
const b64url = (s) => Buffer.from(s).toString('base64url');
const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks).toString('utf8');
  const url = new URL(req.url, 'http://fake');
  const send = (status, data, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(typeof data === 'string' ? data : JSON.stringify(data));
  };
  if (url.pathname === '/o/oauth2/v2/auth') {
    lastLoginHint = url.searchParams.get('login_hint');
    const ok = url.searchParams.get('code_challenge_method') === 'S256' && url.searchParams.get('access_type') === 'offline';
    res.writeHead(302, { Location: `${url.searchParams.get('redirect_uri')}/?${ok ? 'code=fake-code' : 'error=bad_request'}&state=${encodeURIComponent(url.searchParams.get('state'))}` });
    return res.end();
  }
  if (url.pathname === '/token') {
    const p = new URLSearchParams(body);
    tokens++;
    if (p.get('grant_type') === 'authorization_code') {
      if (p.get('code') !== 'fake-code' || !p.get('code_verifier')) return send(400, { error: 'invalid_grant' });
      return send(200, {
        access_token: `at-${generation}-${tokens}`,
        expires_in: 3600,
        refresh_token: `rt-${generation}`,
        scope: 'openid email https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/calendar.app.created',
        id_token: `x.${b64url(JSON.stringify({ email: EMAIL }))}.y`,
      });
    }
    if (p.get('grant_type') === 'refresh_token' && p.get('refresh_token') === `rt-${generation}`) return send(200, { access_token: `at-${generation}-${tokens}`, expires_in: 3600 });
    return send(400, { error: 'invalid_grant' });
  }
  if (url.pathname === '/revoke') return send(200, {});
  if (!(req.headers.authorization ?? '').startsWith(`Bearer at-${generation}-`)) return send(401, { error: { message: 'Invalid Credentials' } });
  const r = await google.request({ method: req.method, url: `https://www.googleapis.com${req.url}`, body, contentType: req.headers['content-type'] });
  send(r.status, r.text);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const endpoints = `http://127.0.0.1:${server.address().port}`;

// ── app helpers ────────────────────────────────────────────────────────────
const profiles = [];
async function launch(name) {
  const profile = mkdtempSync(path.join(tmpdir(), `doable-g-${name}-`));
  profiles.push(profile);
  const env = { ...process.env, DOABLE_USER_DATA: profile, DOABLE_GOOGLE_ENDPOINTS: endpoints, DOABLE_GOOGLE_TEST_BROWSER: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.'], env });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(`${name} pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name} console: ${m.text()}`));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 860));
  await page.waitForSelector('.sidebar');
  let n = 0;
  const shot = (label) => page.screenshot({ path: path.join(outDir, `${name}-${String(++n).padStart(2, '0')}-${label}.png`) });
  const nav = (label) => page.locator('.sidebar .nav-item', { hasText: label }).first().click();
  const openSettings = async () => {
    if (!(await page.locator('.settings-dialog').count())) await nav('Settings');
    await page.waitForSelector('.settings-dialog');
  };
  const closeDialogs = async () => {
    while (await page.locator('.modal').count()) await page.keyboard.press('Escape');
  };
  const syncNow = async () => {
    await openSettings();
    await page.locator('.google-card button', { hasText: 'Sync now' }).click();
    await page.waitForFunction(() => {
      const s = document.querySelector('.google-account-text')?.textContent ?? '';
      return s.includes('Synced') || s.includes('paused');
    }, null, { timeout: 20000 });
    await page.waitForFunction(() => !document.querySelector('.google-card .spin'), null, { timeout: 20000 });
    await closeDialogs();
  };
  const signIn = async () => {
    await openSettings();
    await page.locator('.google-card input').first().fill('fake-client.apps.googleusercontent.com');
    await page.locator('.google-card input[type=password]').fill('fake-secret');
    await page.locator('.google-card .btn-primary', { hasText: 'Save' }).click();
    await page.locator('.google-btn').click();
    await page.waitForSelector(`.google-account-text >> text=${EMAIL}`, { timeout: 20000 });
  };
  const titles = () => page.locator('.task-row .task-content').allInnerTexts();
  return { app, page, shot, nav, openSettings, closeDialogs, syncNow, signIn, titles };
}

const inDays = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { iso, label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) };
};

let A;
let B;
try {
  // ── Device A: first device on the account ──
  A = await launch('A');
  await A.openSettings();
  await A.shot('settings-setup-guide');
  await A.signIn();
  await A.page.waitForFunction(() => (document.querySelector('.google-account-text')?.textContent ?? '').includes('Synced'), null, { timeout: 20000 });
  await A.shot('settings-signed-in');
  const snap = google.driveSnapshot();
  check('A: tasks uploaded to the Drive app folder', (snap?.tables.tasks.length ?? 0) >= 10, `${snap?.tables.tasks.length} tasks`);
  check('A: "Doable" calendar created with events for dated tasks', google.calendar()?.summary === 'Doable' && google.events().length >= 6, `${google.events().length} events`);
  check('A: sync indicator shows in the sidebar', (await A.page.locator('.sync-indicator').count()) === 1);
  await A.closeDialogs();

  // Move "Pay rent" in Google Calendar → the task follows.
  const rent = google.eventFor('Pay rent');
  const target = inDays(10);
  google.userEdit(rent.id, { start: { date: target.iso }, end: { date: inDays(11).iso } });
  // Create an event directly in the Doable calendar → becomes a task.
  google.userCreate({ summary: 'Created in Google', start: { date: inDays(2).iso }, end: { date: inDays(3).iso } });
  await A.syncNow();
  await A.nav('Personal');
  const rentDue = await A.page.locator('.task-row', { hasText: 'Pay rent' }).locator('.due').innerText();
  check('A: moving an event in Google Calendar reschedules the task', rentDue.startsWith(target.label), `${rentDue} vs ${target.label}`);
  await A.nav('Inbox');
  check('A: an event created in Google Calendar became a task', (await A.titles()).includes('Created in Google'));

  // New task in Doable → new event; completed task → event removed.
  await A.page.keyboard.press('q');
  await A.page.keyboard.type('E2E dentist tomorrow at 10am');
  await A.page.keyboard.press('Enter');
  await A.page.locator('.task-row', { hasText: 'Check off this task when you are done' }).locator('.task-checkbox').click();
  await A.page.waitForTimeout(600);
  await A.syncNow();
  const dentist = google.eventFor('E2E dentist');
  check('A: a new dated task appears in Google Calendar', !!dentist && String(dentist.start?.dateTime).includes('T10:00:00'), JSON.stringify(dentist?.start));
  check('A: completing a task removes its event', !google.eventFor('Check off this task when you are done'));
  await A.nav('Upcoming');
  await A.shot('upcoming-after-calendar-sync');

  // ── Device B: second device signs in to the same account ──
  B = await launch('B');
  await B.signIn();
  await B.page.waitForSelector('.first-sync', { timeout: 20000 });
  await B.page.waitForTimeout(400);
  await B.shot('first-sync-question');
  await B.page.locator('.choice-card', { hasText: 'Use the tasks from my Google account' }).click();
  await B.page.waitForSelector('.first-sync', { state: 'detached', timeout: 20000 });
  await B.syncNow();
  await B.nav('Inbox');
  const bInbox = await B.titles();
  check('B: received the tasks from A', bInbox.includes('Created in Google') && bInbox.includes('E2E dentist'), JSON.stringify(bInbox));
  check('B: only one Inbox and no duplicate example projects', (await B.page.locator('.sidebar .nav-item', { hasText: 'Personal' }).count()) === 2 /* favorite + project */);
  await B.nav('Personal');
  const bRent = await B.page.locator('.task-row', { hasText: 'Pay rent' }).locator('.due').innerText();
  check('B: sees the date changed from Google Calendar', bRent.startsWith(target.label), bRent);
  check('B: did not create a second calendar', google.calendars.size === 1);
  await B.shot('device-B-personal');

  // Complete on B → disappears on A and from the calendar.
  await B.nav('Inbox');
  await B.page.locator('.task-row', { hasText: 'E2E dentist' }).locator('.task-checkbox').click();
  await B.page.waitForTimeout(600);
  await B.syncNow();
  await A.syncNow();
  await A.nav('Inbox');
  check('A: sees the task completed on B', !(await A.titles()).includes('E2E dentist'));
  check('Calendar: event removed after completing on B', !google.eventFor('E2E dentist'));

  // Google ends the sign-in (the 7-day limit for apps in "Testing").
  generation++;
  await A.nav('Inbox');
  await A.page.keyboard.press('q');
  await A.page.keyboard.type('Added while signed out tomorrow');
  await A.page.keyboard.press('Enter');
  await A.page.waitForTimeout(300);
  // The edit triggers an automatic sync a few seconds later, which notices the ended sign-in.
  await A.page.waitForSelector('.signin-again', { timeout: 20000 });
  await A.openSettings();
  await A.page.locator('.google-card', { hasText: 'Google signed Doable out' }).scrollIntoViewIfNeeded();
  await A.shot('sign-in-expired-settings');
  await A.closeDialogs();
  await A.shot('sign-in-expired-sidebar');
  check('A: an ended sign-in shows "Sign in again" in the sidebar', (await A.page.locator('.signin-again').count()) === 1);
  await A.page.locator('.signin-again').click();
  await A.page.waitForSelector('.sync-indicator', { timeout: 20000 });
  await A.syncNow();
  check('A: signing in again pre-selects the same Google account', lastLoginHint === EMAIL, String(lastLoginHint));
  check('A: signing in again asks no question and resumes sync', (await A.page.locator('.first-sync').count()) === 0);
  check('A: a task added while signed out reached the account', (google.driveSnapshot()?.tables.tasks ?? []).some((t) => t.content === 'Added while signed out' && !t.deletedAt));
  check('A: ...and its calendar event was created', !!google.eventFor('Added while signed out'));

  // Sign out on A.
  await A.openSettings();
  await A.page.locator('.google-card button', { hasText: 'Sign out of Google' }).click();
  await A.page.waitForSelector('.google-btn');
  check('A: sign out works', (await A.page.locator('.sync-indicator').count()) === 0);
  await A.shot('signed-out');
  await A.page.locator('.google-btn').click();
  await A.page.waitForFunction(() => (document.querySelector('.google-account-text')?.textContent ?? '').includes('Synced'), null, { timeout: 20000 });
  check('A: signing back in merges without asking', (await A.page.locator('.first-sync').count()) === 0);
} catch (err) {
  errors.push(`test error: ${err.message.split('\n')[0]}`);
  await A?.page.screenshot({ path: path.join(outDir, 'A-failure.png') }).catch(() => {});
  await B?.page.screenshot({ path: path.join(outDir, 'B-failure.png') }).catch(() => {});
} finally {
  await A?.app.close().catch(() => {});
  await B?.app.close().catch(() => {});
  server.close();
  for (const p of profiles) rmSync(p, { recursive: true, force: true });
}

console.log(results.join('\n'));
console.log(errors.length ? `\nERRORS:\n${errors.join('\n')}` : '\nNo errors.');
if (errors.length || results.some((r) => r.startsWith('FAIL'))) process.exitCode = 1;
