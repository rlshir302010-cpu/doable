import { formatDistanceToNow } from 'date-fns';
import { CircleAlert, CloudCheck, Combine, Download, LoaderCircle, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useSettings } from '../../state/settings';
import { isArtifact } from '../../platform';
import { redirectUri } from '../../services/webGoogle';
import { useCloud } from '../../sync/cloudSync';
import { cancelSignIn, cleanError, isWeb, resolveFirstSync, saveGoogleClient, signIn, signOut, syncNow, useSync } from '../../sync/syncService';
import { Modal } from '../common/Modal';

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** A value to type into Google's console, with a copy button. */
function CopyText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="copy-text">
      <code>{text}</code>
      <button type="button" className="link-btn" onClick={() => void navigator.clipboard.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
        {copied ? 'Copied' : 'Copy'}
      </button>
    </span>
  );
}

function GoogleSetup({ initialClientId, onDone, canCancel }: { initialClientId: string; onDone: () => void; canCancel: boolean }) {
  const [clientId, setClientId] = useState(initialClientId);
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await saveGoogleClient(clientId, secret);
      onDone();
    } catch (err) {
      setError(cleanError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="google-card">
      {isWeb && (
        <p className="muted small">
          Already set up Google for the Doable desktop app? Skip to step 5 and use the <b>same</b> Google Cloud project, so both see the same tasks.
        </p>
      )}
      <p>
        Google asks every app that uses Calendar or Drive to be registered once, under your own Google account. It's free and takes about 10 minutes — you only do it once:
      </p>
      <ol className="setup-steps">
        <li>
          Open <a href="https://console.cloud.google.com/projectcreate">Google Cloud Console</a>, sign in with your Gmail, and create a project named <b>Doable</b>.
        </li>
        <li>
          With the Doable project selected at the top, turn on the <a href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com">Google Calendar API</a> and the{' '}
          <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com">Google Drive API</a> (press <b>Enable</b> on each).
        </li>
        <li>
          Open <a href="https://console.cloud.google.com/auth/overview">Google Auth Platform</a> and press <b>Get started</b>: app name <b>Doable</b>, your Gmail as the support and contact
          email, audience <b>External</b>.
        </li>
        <li>
          On the <a href="https://console.cloud.google.com/auth/audience">Audience</a> page, under <b>Test users</b>, press <b>Add users</b>, add your own Gmail address and save. (Leave the
          app in <b>Testing</b> — don't publish it.)
        </li>
        {isWeb ? (
          <li>
            On the <a href="https://console.cloud.google.com/auth/clients">Clients</a> page press <b>Create client</b>, choose <b>Web application</b> and name it <b>Doable web</b>. Under{' '}
            <b>Authorized JavaScript origins</b> add <CopyText text={location.origin} />, and under <b>Authorized redirect URIs</b> add <CopyText text={redirectUri()} />. Press{' '}
            <b>Create</b> and copy the two values it shows into the boxes below.
          </li>
        ) : (
          <li>
            On the <a href="https://console.cloud.google.com/auth/clients">Clients</a> page press <b>Create client</b>, choose <b>Desktop app</b>, name it <b>Doable</b> and press <b>Create</b>.
            Copy the two values it shows into the boxes below.
          </li>
        )}
      </ol>
      <label className="field">
        <span>Client ID</span>
        <input value={clientId} placeholder="123456789-abc.apps.googleusercontent.com" onChange={(e) => setClientId(e.target.value)} spellCheck={false} />
      </label>
      <label className="field">
        <span>Client secret</span>
        <input type="password" value={secret} placeholder="GOCSPX-…" onChange={(e) => setSecret(e.target.value)} spellCheck={false} />
      </label>
      {error && (
        <div className="sync-error">
          <CircleAlert size={16} /> {error}
        </div>
      )}
      <div className="form-actions">
        {canCancel && (
          <button type="button" className="btn btn-secondary" onClick={onDone}>
            Cancel
          </button>
        )}
        <button type="button" className="btn btn-primary" disabled={!clientId.trim() || !secret.trim() || saving} onClick={() => void save()}>
          Save
        </button>
      </div>
    </div>
  );
}

export function GoogleSettings() {
  const { available, account, syncing, signingIn, lastSyncedAt, error } = useSync();
  const accountSync = useSettings((s) => s.accountSync);
  const calendarSync = useSettings((s) => s.calendarSync);
  const setSettings = useSettings((s) => s.set);
  const [editingClient, setEditingClient] = useState(false);

  if (isArtifact) return <CloudSettings />;
  if (!available) {
    return (
      <>
        <h3>Google account</h3>
        <p className="muted small">Google sync is available in the desktop app.</p>
      </>
    );
  }

  const status = syncing
    ? 'Syncing…'
    : error
      ? 'Sync paused — see the message below'
      : lastSyncedAt
        ? `Synced ${formatDistanceToNow(lastSyncedAt, { addSuffix: true })}`
        : accountSync
          ? 'Waiting to sync…'
          : 'Sync is turned off';

  return (
    <>
      <h3>Google account</h3>
      {!account.configured || editingClient ? (
        <GoogleSetup initialClientId={account.clientId} canCancel={account.configured} onDone={() => setEditingClient(false)} />
      ) : !account.signedIn ? (
        <div className="google-card">
          {account.expired ? (
            <p>
              <b>Google signed Doable out</b> — it does this every 7 days for apps you registered yourself. Sign in again to keep your tasks and calendar in sync. Nothing is lost:
              changes you made meanwhile are sent as soon as you're back.
            </p>
          ) : (
            <p>Sign in with your Gmail to back up your tasks to your Google account, sync them with your other devices, and see them in Google Calendar.</p>
          )}
          {signingIn ? (
            <div className="signin-wait">
              <LoaderCircle size={18} className="spin" /> {isWeb ? 'Opening Google…' : 'Finish signing in in your web browser…'}
              <button type="button" className="link-btn" onClick={() => void cancelSignIn()}>
                Cancel
              </button>
            </div>
          ) : (
            <button type="button" className="google-btn" onClick={() => void signIn()}>
              <GoogleMark /> {account.expired && account.email ? `Sign in again as ${account.email}` : 'Sign in with Google'}
            </button>
          )}
          <p className="muted small">
            Google will say it "hasn't verified this app" — that's expected for an app you registered yourself. Press <b>Continue</b> (or <b>Advanced</b> → <b>Go to Doable</b>), then allow
            access.
          </p>
          <button type="button" className="link-btn small-link" onClick={() => setEditingClient(true)}>
            Change Google app details
          </button>
        </div>
      ) : (
        <div className="google-card">
          <div className="google-account-row">
            <span className="avatar">{(account.email ?? '?')[0].toUpperCase()}</span>
            <div className="google-account-text">
              <strong>{account.email ?? 'Signed in'}</strong>
              <div className="muted small">{status}</div>
            </div>
            <button type="button" className="btn btn-secondary" disabled={syncing} onClick={() => void syncNow()}>
              <RefreshCw size={14} className={syncing ? 'spin' : ''} /> Sync now
            </button>
          </div>
          <label className="setting-row">
            <span>
              Keep my tasks synced with this Google account
              <small>Saved in a private Doable folder in your Google Drive (you won't see it in Drive), so your phone can use the same tasks.</small>
            </span>
            <input type="checkbox" className="switch" checked={accountSync} onChange={(e) => setSettings({ accountSync: e.target.checked })} />
          </label>
          <label className="setting-row">
            <span>
              Show my tasks in Google Calendar (two-way)
              <small>
                {accountSync
                  ? 'Tasks with a date appear in a calendar called "Doable". Moving, renaming or deleting an event there updates the task, and new events there become tasks.'
                  : 'Turn on task sync above to use Google Calendar.'}
              </small>
            </span>
            <input type="checkbox" className="switch" checked={calendarSync && accountSync} disabled={!accountSync} onChange={(e) => setSettings({ calendarSync: e.target.checked })} />
          </label>
          <button type="button" className="link-btn small-link danger" onClick={() => void signOut()}>
            Sign out of Google
          </button>
        </div>
      )}
      {error && (
        <div className="sync-error">
          <CircleAlert size={16} /> {error}
        </div>
      )}
    </>
  );
}

/** Asked once, when this device signs in to an account that already has tasks from another device. */
export function FirstSyncDialog() {
  const pending = useSync((s) => s.firstSyncChoice);
  const email = useSync((s) => s.account.email);
  const setSettings = useSettings((s) => s.set);
  if (!pending) return null;
  // Pauses sync (task sync and, with it, the calendar) until the user turns it back on in Settings.
  const later = () => {
    setSettings({ accountSync: false });
    useSync.setState({ firstSyncChoice: false });
  };
  return (
    <Modal onClose={later} className="dialog first-sync" label="Combine tasks">
      <div className="dialog-head">
        <h2>Your Google account already has tasks</h2>
      </div>
      <div className="dialog-body">
        <p className="confirm-text">
          {email ?? 'This account'} already has Doable tasks from another device. This computer has its own tasks too. What should happen?
        </p>
        <button type="button" className="choice-card" onClick={() => void resolveFirstSync('replace')}>
          <Download size={22} />
          <span>
            <strong>Use the tasks from my Google account</strong>
            <small>Replace the tasks on this computer with the ones saved in the account. Best if this computer only has the example tasks.</small>
          </span>
        </button>
        <button type="button" className="choice-card" onClick={() => void resolveFirstSync('merge')}>
          <Combine size={22} />
          <span>
            <strong>Combine both</strong>
            <small>Keep everything from this computer and from the account. Projects with the same name will appear twice.</small>
          </span>
        </button>
      </div>
      <div className="dialog-foot">
        <button type="button" className="btn btn-secondary" onClick={later}>
          Decide later
        </button>
      </div>
    </Modal>
  );
}

/** Small cloud icon in the sidebar showing the sync state (opens Settings), or a "Sign in again" button. */
export function SyncIndicator({ onOpen }: { onOpen: () => void }) {
  const { available, account, syncing, signingIn, error, lastSyncedAt } = useSync();
  if (!available) return null;
  if (account.expired && !account.signedIn) {
    return (
      <button
        type="button"
        className="signin-again"
        title="Google signed Doable out (it does this every 7 days). Click to sign in again."
        disabled={signingIn}
        onClick={() => void signIn()}
      >
        {signingIn ? <LoaderCircle size={14} className="spin" /> : <CircleAlert size={14} />} Sign in again
      </button>
    );
  }
  if (!account.signedIn) return null;
  const title = syncing ? 'Syncing with Google…' : error ? `Sync problem: ${error}` : lastSyncedAt ? `Synced with ${account.email}` : `Connected to ${account.email}`;
  return (
    <button type="button" className={`icon-btn sync-indicator${error ? ' error' : ''}`} title={title} aria-label={title} onClick={onOpen}>
      {syncing ? <RefreshCw size={16} className="spin" /> : error ? <CircleAlert size={17} /> : <CloudCheck size={17} />}
    </button>
  );
}

/** Claude edition: tasks are saved to the viewer's Claude account; nothing to set up. */
function CloudSettings() {
  const { saving, error } = useCloud();
  return (
    <>
      <h3>Saving</h3>
      <p className="muted small">
        {saving ? 'Saving…' : 'Your tasks are saved to your Claude account as you work, so they’re the same wherever you open this page.'}
      </p>
      {error && (
        <div className="sync-error">
          <CircleAlert size={16} /> {error}
        </div>
      )}
    </>
  );
}
