// Google sign-in for the desktop app (OAuth 2.0 for installed apps: system browser + loopback
// redirect + PKCE) and a request proxy that attaches the access token. Tokens never reach the page:
// the refresh token is encrypted with Windows' DPAPI (safeStorage) and requests only go to Google.
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const SCOPES = [
  'openid',
  'email',
  // A private app-only folder in Google Drive (invisible in the user's Drive) holds the synced tasks.
  'https://www.googleapis.com/auth/drive.appdata',
  // Only calendars that Doable itself creates (the "Doable" calendar), not the user's other calendars.
  'https://www.googleapis.com/auth/calendar.app.created',
];
const API_ORIGIN = 'https://www.googleapis.com';
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;

// Tests point these at a local fake Google (scripts/google-e2e.mjs).
function endpoints() {
  const base = process.env.DOABLE_GOOGLE_ENDPOINTS;
  if (base) return { auth: `${base}/o/oauth2/v2/auth`, token: `${base}/token`, revoke: `${base}/revoke`, api: base };
  return {
    auth: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    revoke: 'https://oauth2.googleapis.com/revoke',
    api: API_ORIGIN,
  };
}

const base64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function emailFromIdToken(idToken) {
  try {
    return JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8')).email ?? null;
  } catch {
    return null;
  }
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function resultPage(ok, message) {
  return `<!doctype html><meta charset="utf-8"><title>Doable</title>
<body style="font-family:Segoe UI,system-ui,sans-serif;display:grid;place-items:center;height:90vh;margin:0;color:#202020">
<div style="text-align:center;max-width:420px"><div style="font-size:44px;color:${ok ? '#058527' : '#d1453b'}">${ok ? '&#10003;' : '&#10005;'}</div>
<h2 style="margin:8px 0">${ok ? 'Signed in to Doable' : 'Sign-in did not finish'}</h2><p style="color:#666">${escapeHtml(message)}</p></div></body>`;
}

function registerGoogle({ app, ipcMain, shell, net, safeStorage, showWindow }) {
  const configFile = () => path.join(app.getPath('userData'), 'google-account.json');
  const load = () => {
    try {
      return JSON.parse(fs.readFileSync(configFile(), 'utf8'));
    } catch {
      return {};
    }
  };
  const save = (cfg) => fs.writeFileSync(configFile(), JSON.stringify(cfg, null, 2));
  const seal = (text) => (safeStorage.isEncryptionAvailable() ? { enc: safeStorage.encryptString(text).toString('base64') } : { plain: text });
  const unseal = (v) => {
    if (!v) return null;
    if (v.enc) return safeStorage.decryptString(Buffer.from(v.enc, 'base64'));
    return v.plain ?? null;
  };

  /** @type {{ token: string, expiresAt: number } | null} */
  let access = null;
  /** @type {{ cancel: () => void } | null} */
  let pendingSignIn = null;

  const status = () => {
    const c = load();
    return {
      configured: !!(c.clientId && c.clientSecret),
      signedIn: !!c.refreshToken,
      // Google ended the sign-in (every 7 days for apps left in "Testing"); the email is kept to sign in again.
      expired: !!(c.email && !c.refreshToken),
      email: c.email ?? null,
      clientId: c.clientId ?? '',
    };
  };

  async function tokenRequest(params) {
    const res = await net.fetch(endpoints().token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error_description || data.error || `Google sign-in request failed (${res.status})`);
      err.code = data.error;
      throw err;
    }
    return data;
  }

  /** A valid access token, refreshed when needed; null when not signed in (or the sign-in was revoked). */
  async function accessToken(force = false) {
    if (!force && access && access.expiresAt > Date.now() + 60_000) return access.token;
    const cfg = load();
    const refreshToken = unseal(cfg.refreshToken);
    if (!refreshToken) return null;
    try {
      const data = await tokenRequest({ client_id: cfg.clientId, client_secret: unseal(cfg.clientSecret), refresh_token: refreshToken, grant_type: 'refresh_token' });
      access = { token: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 };
      return access.token;
    } catch (err) {
      if (err.code === 'invalid_grant') {
        // Revoked, expired (7-day limit for apps in "Testing"), or the password changed.
        const fresh = load();
        delete fresh.refreshToken;
        save(fresh);
        access = null;
        return null;
      }
      throw err;
    }
  }

  function signIn() {
    const cfg = load();
    if (!cfg.clientId || !cfg.clientSecret) return Promise.reject(new Error('Add your Google app details first.'));
    pendingSignIn?.cancel();
    const verifier = base64url(crypto.randomBytes(48));
    const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
    const state = base64url(crypto.randomBytes(16));

    return new Promise((resolve, reject) => {
      let settled = false;
      let redirectUri = '';
      const server = http.createServer(async (req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname !== '/') {
          res.writeHead(404).end();
          return;
        }
        const reply = (ok, message) => {
          res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
          res.end(resultPage(ok, message));
        };
        if (url.searchParams.get('state') !== state) {
          reply(false, 'This sign-in link is out of date. Please start again from Doable.');
          return;
        }
        const oauthError = url.searchParams.get('error');
        if (oauthError) {
          reply(false, 'You can close this tab and try again from Doable.');
          finish(new Error(oauthError === 'access_denied' ? 'Sign-in was cancelled.' : `Google said: ${oauthError}`));
          return;
        }
        try {
          const data = await tokenRequest({
            client_id: cfg.clientId,
            client_secret: unseal(cfg.clientSecret),
            code: url.searchParams.get('code') ?? '',
            code_verifier: verifier,
            grant_type: 'authorization_code',
            redirect_uri: redirectUri,
          });
          if (!data.refresh_token) throw new Error('Google did not grant offline access. Please try again.');
          const granted = String(data.scope ?? '');
          const missing = SCOPES.filter((s) => s.startsWith('https://') && granted && !granted.includes(s));
          if (missing.length) throw new Error('Please tick all the permission boxes on Google’s screen so Doable can sync your tasks and calendar.');
          const email = emailFromIdToken(data.id_token ?? '');
          const fresh = load();
          fresh.refreshToken = seal(data.refresh_token);
          fresh.email = email;
          save(fresh);
          access = { token: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 };
          reply(true, `Signed in as ${email ?? 'your Google account'}. You can close this tab and go back to Doable.`);
          finish(null, { email });
        } catch (err) {
          reply(false, err.message);
          finish(err);
        }
      });

      const timer = setTimeout(() => finish(new Error('Sign-in timed out. Please try again.')), SIGN_IN_TIMEOUT_MS);
      function finish(err, value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        pendingSignIn = null;
        setTimeout(() => server.close(), 1000);
        showWindow();
        if (err) reject(err);
        else resolve(value);
      }
      pendingSignIn = { cancel: () => finish(new Error('Sign-in was cancelled.')) };

      server.listen(0, '127.0.0.1', () => {
        redirectUri = `http://127.0.0.1:${server.address().port}`;
        const auth = new URL(endpoints().auth);
        auth.search = new URLSearchParams({
          ...(cfg.email ? { login_hint: cfg.email } : {}),
          client_id: cfg.clientId,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: SCOPES.join(' '),
          code_challenge: challenge,
          code_challenge_method: 'S256',
          state,
          access_type: 'offline',
          prompt: 'consent',
        }).toString();
        if (process.env.DOABLE_GOOGLE_TEST_BROWSER) net.fetch(auth.toString()).catch((err) => finish(err));
        else shell.openExternal(auth.toString());
      });
      server.on('error', (err) => finish(err));
    });
  }

  async function signOut() {
    const cfg = load();
    const refreshToken = unseal(cfg.refreshToken);
    if (refreshToken) {
      // Best effort: also revoke Doable's access on Google's side.
      await net
        .fetch(endpoints().revoke, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: refreshToken }).toString() })
        .catch(() => {});
    }
    delete cfg.refreshToken;
    delete cfg.email;
    save(cfg);
    access = null;
  }

  async function request(req) {
    if (!req || typeof req.url !== 'string' || !req.url.startsWith(`${API_ORIGIN}/`)) throw new Error('Only Google API requests are allowed.');
    const url = endpoints().api + req.url.slice(API_ORIGIN.length);
    const notSignedIn = { status: 401, text: JSON.stringify({ error: { message: 'Not signed in to Google' } }) };
    try {
      let token = await accessToken();
      if (!token) return notSignedIn;
      const send = (t) =>
        net.fetch(url, {
          method: req.method,
          headers: { Authorization: `Bearer ${t}`, ...(req.contentType ? { 'Content-Type': req.contentType } : {}) },
          body: req.body,
        });
      let res = await send(token);
      if (res.status === 401) {
        token = await accessToken(true);
        if (!token) return notSignedIn;
        res = await send(token);
      }
      return { status: res.status, text: await res.text() };
    } catch (err) {
      return { status: 0, text: JSON.stringify({ error: { message: `Could not reach Google (${err.message}). Doable will retry.` } }) };
    }
  }

  ipcMain.handle('google:status', () => status());
  ipcMain.handle('google:set-client', (_e, clientId, clientSecret) => {
    const id = String(clientId ?? '').trim();
    const secret = String(clientSecret ?? '').trim();
    if (!id.endsWith('.apps.googleusercontent.com')) throw new Error('That doesn’t look like a Google Client ID (it ends with .apps.googleusercontent.com).');
    if (!secret) throw new Error('Please paste the Client secret too.');
    const cfg = load();
    if (cfg.clientId !== id) {
      delete cfg.refreshToken;
      delete cfg.email;
      access = null;
    }
    cfg.clientId = id;
    cfg.clientSecret = seal(secret);
    save(cfg);
    return status();
  });
  ipcMain.handle('google:sign-in', () => signIn());
  ipcMain.handle('google:cancel-sign-in', () => pendingSignIn?.cancel());
  ipcMain.handle('google:sign-out', () => signOut());
  ipcMain.handle('google:request', (_e, req) => request(req));
}

module.exports = { registerGoogle };
