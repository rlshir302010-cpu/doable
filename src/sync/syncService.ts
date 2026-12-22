import { create } from 'zustand';
import { db } from '../data/db';
import { desktop, type DesktopGoogle, type GoogleAccountStatus } from '../services/desktop';
import { takeSignInError, webGoogle } from '../services/webGoogle';
import { isArtifact as isArtifactBuild } from '../platform';
import { useSettings } from '../state/settings';
import { AccountSync, FirstSyncChoiceNeeded, type FirstSyncChoice } from './accountSync';
import { CalendarSync } from './calendarSync';
import { onLocalChange, watchLocalChanges } from './changes';
import { GoogleApiError, type GoogleApi } from './googleApi';

/** Runs account + calendar sync in the background: at start, every minute, soon after edits, and on focus. */

const INTERVAL_MS = 60_000;
const AFTER_EDIT_MS = 2500;

interface SyncStore {
  /** Google features are available (desktop app, or the browser version). */
  available: boolean;
  account: GoogleAccountStatus;
  syncing: boolean;
  signingIn: boolean;
  lastSyncedAt: number | null;
  error: string | null;
  /** Set when this device meets an account that already has tasks and the user must pick what to do. */
  firstSyncChoice: boolean;
}

export const useSync = create<SyncStore>(() => ({
  available: false,
  account: { configured: false, signedIn: false, expired: false, email: null, clientId: '' },
  syncing: false,
  signingIn: false,
  lastSyncedAt: null,
  error: null,
  firstSyncChoice: false,
}));

/** The desktop app signs in through Electron; the browser version through webGoogle. */
const google: DesktopGoogle = desktop?.google ?? webGoogle;
/** Where sign-in happens, for wording in Settings. */
export const isWeb = !desktop;

let engines: { account: AccountSync; calendar: CalendarSync } | null = null;
let running: Promise<void> | null = null;
let runAgain = false;

/** Electron reports errors as "Error invoking remote method 'x': Error: message". */
export function cleanError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
}

export function startSyncService(): () => void {
  if (isArtifactBuild) return () => {}; // the Claude edition saves to Claude's database instead (cloudSync.ts)
  const api: GoogleApi = { request: (req) => google.request(req) };
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  engines = { account: new AccountSync(db, api), calendar: new CalendarSync(db, api, timeZone) };
  useSync.setState({ available: true });
  watchLocalChanges(db);

  let editTimer: ReturnType<typeof setTimeout> | undefined;
  const offChange = onLocalChange(() => {
    clearTimeout(editTimer);
    editTimer = setTimeout(() => void syncNow(), AFTER_EDIT_MS);
  });
  let lastFocus = 0;
  const onFocus = () => {
    if (Date.now() - lastFocus < 20_000) return;
    lastFocus = Date.now();
    void syncNow();
  };
  window.addEventListener('focus', onFocus);
  const interval = setInterval(() => void syncNow(), INTERVAL_MS);
  // Turning a sync option on in Settings starts a sync right away.
  const offSettings = useSettings.subscribe((s, prev) => {
    if ((s.accountSync && !prev.accountSync) || (s.calendarSync && !prev.calendarSync)) void syncNow();
  });
  void (async () => {
    await refreshAccount();
    const signInError = await takeSignInError();
    if (signInError) useSync.setState({ error: signInError });
    await syncNow();
  })();

  return () => {
    clearTimeout(editTimer);
    clearInterval(interval);
    offChange();
    offSettings();
    window.removeEventListener('focus', onFocus);
  };
}

export async function refreshAccount() {
  useSync.setState({ account: await google.status() });
}

/** Starts a sync, or queues one if a sync is already running. */
export function syncNow(choice?: FirstSyncChoice): Promise<void> {
  if (running) {
    runAgain = true;
    return running;
  }
  running = runOnce(choice).finally(() => {
    running = null;
    if (runAgain) {
      runAgain = false;
      void syncNow();
    }
  });
  return running;
}

async function runOnce(choice?: FirstSyncChoice) {
  const { account, firstSyncChoice } = useSync.getState();
  const settings = useSettings.getState();
  if (!engines || !account.signedIn) return;
  if (!settings.accountSync) return;
  if (firstSyncChoice && !choice) return; // waiting for the user's answer
  useSync.setState({ syncing: true });
  try {
    if (settings.accountSync) await engines.account.sync(choice);
    // The shared "Doable" calendar is recorded in the synced data, so calendar sync needs account sync.
    if (settings.calendarSync && settings.accountSync) {
      const { pulled } = await engines.calendar.sync();
      // Tasks changed from Google Calendar go up to the account straight away.
      if (pulled && settings.accountSync) await engines.account.sync();
    }
    useSync.setState({ lastSyncedAt: Date.now(), error: null, firstSyncChoice: false });
  } catch (err) {
    if (err instanceof FirstSyncChoiceNeeded) {
      useSync.setState({ firstSyncChoice: true, error: null });
    } else if (err instanceof GoogleApiError && err.reauth) {
      await refreshAccount();
      useSync.setState({ error: null });
      notifySignInExpired();
    } else {
      useSync.setState({ error: cleanError(err) });
    }
  } finally {
    useSync.setState({ syncing: false });
  }
}

/** Tells the user when Google ended the sign-in while Doable is in the tray or in the background. */
function notifySignInExpired() {
  if (document.hasFocus() || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const n = new Notification('Doable needs you to sign in to Google again', {
    body: 'Google does this every 7 days for personal apps. Click to sign in; your tasks are safe.',
  });
  n.onclick = () => {
    desktop?.showWindow();
    void signIn();
  };
}

export async function saveGoogleClient(clientId: string, clientSecret: string) {
  const account = await google.setClient(clientId, clientSecret);
  useSync.setState({ account, error: null });
}

export async function signIn() {
  useSync.setState({ signingIn: true, error: null });
  try {
    await google.signIn();
    engines?.account.reset();
    await refreshAccount();
    await syncNow();
  } catch (err) {
    useSync.setState({ error: cleanError(err) });
  } finally {
    useSync.setState({ signingIn: false });
  }
}

export async function cancelSignIn() {
  await google.cancelSignIn();
}

/** Signs out and forgets this device's link to the account; tasks stay on this computer. */
export async function signOut() {
  await google.signOut();
  engines?.account.reset();
  await AccountSync.unlink(db);
  await CalendarSync.forget(db);
  useSync.setState({ lastSyncedAt: null, error: null, firstSyncChoice: false });
  await refreshAccount();
}

export async function resolveFirstSync(choice: FirstSyncChoice) {
  await syncNow(choice);
}
