import type { GoogleRequest, GoogleResponse } from '../sync/googleApi';
import type { DesktopGoogle, GoogleAccountStatus } from './desktop';

/**
 * Google sign-in for the browser version (the desktop app does this in electron/google.cjs).
 * OAuth 2.0 authorization code + PKCE with a full-page redirect back to Doable, using a
 * "Web application" client the user registers in their own Google Cloud project. The client
 * details and refresh token stay in this browser's storage and are only sent to Google.
 */

const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/drive.appdata', 'https://www.googleapis.com/auth/calendar.app.created'];
const API_ORIGIN = 'https://www.googleapis.com';
const STORE_KEY = 'doable.google';
const PENDING_KEY = 'doable.google.pending';

// Test builds point these at a local fake Google (scripts/web-google-test.mjs).
const FAKE = import.meta.env.VITE_GOOGLE_ENDPOINTS as string | undefined;
const ENDPOINTS = FAKE
  ? { auth: `${FAKE}/o/oauth2/v2/auth`, token: `${FAKE}/token`, revoke: `${FAKE}/revoke`, api: FAKE }
  : { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', revoke: 'https://oauth2.googleapis.com/revoke', api: API_ORIGIN };

interface Stored {
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  email?: string | null;
}

const load = (): Stored => {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Stored;
  } catch {
    return {};
  }
};
const save = (s: Stored) => localStorage.setItem(STORE_KEY, JSON.stringify(s));

/** The page address Google sends the user back to; it must be listed in the Google client exactly. */
export function redirectUri(): string {
  return `${location.origin}${location.pathname}`;
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = (n: number) => b64url(crypto.getRandomValues(new Uint8Array(n)));

function emailFromIdToken(idToken: string): string | null {
  try {
    const part = idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(
      Array.from(atob(part), (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`).join(''),
    );
    return (JSON.parse(json) as { email?: string }).email ?? null;
  } catch {
    return null;
  }
}

class TokenError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

async function tokenRequest(params: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetch(ENDPOINTS.token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const code = typeof data.error === 'string' ? data.error : undefined;
    const msg = (data.error_description as string) || code || `Google sign-in request failed (${res.status})`;
    throw new TokenError(code === 'invalid_client' ? 'Google didn’t accept the Client ID or secret — check them in Settings.' : msg, code);
  }
  return data;
}

let access: { token: string; expiresAt: number } | null = null;

async function accessToken(force = false): Promise<string | null> {
  if (!force && access && access.expiresAt > Date.now() + 60_000) return access.token;
  const cfg = load();
  if (!cfg.refreshToken || !cfg.clientId) return null;
  try {
    const data = await tokenRequest({ client_id: cfg.clientId, client_secret: cfg.clientSecret ?? '', refresh_token: cfg.refreshToken, grant_type: 'refresh_token' });
    access = { token: String(data.access_token), expiresAt: Date.now() + Number(data.expires_in ?? 3600) * 1000 };
    return access.token;
  } catch (err) {
    if (err instanceof TokenError && err.code === 'invalid_grant') {
      // Revoked, or the 7-day limit for apps left in "Testing": the user signs in again.
      const fresh = load();
      delete fresh.refreshToken;
      save(fresh);
      access = null;
      return null;
    }
    throw err;
  }
}

/** Finishes a sign-in when Google has just sent the user back here (?code=…&state=…). */
let returning: Promise<void> | null = null;
let returnError: string | null = null;

function finishRedirect(): Promise<void> {
  if (returning) return returning;
  returning = (async () => {
    const params = new URLSearchParams(location.search);
    const pending = sessionStorage.getItem(PENDING_KEY);
    if (!params.has('state') || !pending) return;
    sessionStorage.removeItem(PENDING_KEY);
    history.replaceState(null, '', redirectUri() + location.hash);
    const { state, verifier } = JSON.parse(pending) as { state: string; verifier: string };
    if (params.get('state') !== state) return;
    const oauthError = params.get('error');
    if (oauthError) {
      returnError = oauthError === 'access_denied' ? 'Sign-in was cancelled.' : `Google said: ${oauthError}`;
      return;
    }
    const cfg = load();
    try {
      const data = await tokenRequest({
        client_id: cfg.clientId ?? '',
        client_secret: cfg.clientSecret ?? '',
        code: params.get('code') ?? '',
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri(),
      });
      if (!data.refresh_token) throw new Error('Google did not grant offline access. Please try again.');
      const granted = String(data.scope ?? '');
      if (granted && SCOPES.some((s) => s.startsWith('https://') && !granted.includes(s))) {
        throw new Error('Please tick all the permission boxes on Google’s screen so Doable can sync your tasks and calendar.');
      }
      save({ ...load(), refreshToken: String(data.refresh_token), email: emailFromIdToken(String(data.id_token ?? '')) });
      access = { token: String(data.access_token), expiresAt: Date.now() + Number(data.expires_in ?? 3600) * 1000 };
    } catch (err) {
      returnError = err instanceof Error ? err.message : String(err);
    }
  })();
  return returning;
}

/** An error from the sign-in that just came back from Google, reported once. */
export async function takeSignInError(): Promise<string | null> {
  await finishRedirect();
  const e = returnError;
  returnError = null;
  return e;
}

/** True right after Google sent the user back with a fresh sign-in. */
export function returningFromGoogle(): boolean {
  return new URLSearchParams(location.search).has('state') && !!sessionStorage.getItem(PENDING_KEY);
}

export const webGoogle: DesktopGoogle = {
  async status(): Promise<GoogleAccountStatus> {
    await finishRedirect();
    const c = load();
    return {
      configured: !!(c.clientId && c.clientSecret),
      signedIn: !!c.refreshToken,
      expired: !!(c.email && !c.refreshToken),
      email: c.email ?? null,
      clientId: c.clientId ?? '',
    };
  },

  async setClient(clientId, clientSecret) {
    const id = clientId.trim();
    const secret = clientSecret.trim();
    if (!id.endsWith('.apps.googleusercontent.com')) throw new Error('That doesn’t look like a Google Client ID (it ends with .apps.googleusercontent.com).');
    if (!secret) throw new Error('Paste the client secret too.');
    const cur = load();
    // A different Google app means a new sign-in.
    save(id === cur.clientId ? { ...cur, clientSecret: secret } : { clientId: id, clientSecret: secret });
    access = null;
    return this.status();
  },

  async signIn() {
    const cfg = load();
    if (!cfg.clientId || !cfg.clientSecret) throw new Error('Add your Google app details first.');
    const verifier = randomString(48);
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const state = randomString(16);
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ state, verifier }));
    const auth = new URL(ENDPOINTS.auth);
    auth.search = new URLSearchParams({
      ...(cfg.email ? { login_hint: cfg.email } : {}),
      client_id: cfg.clientId,
      redirect_uri: redirectUri(),
      response_type: 'code',
      scope: SCOPES.join(' '),
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
      access_type: 'offline',
      prompt: 'consent',
    }).toString();
    location.assign(auth.toString());
    // The page now goes to Google and comes back; nothing to resolve here.
    return new Promise<{ email: string | null }>(() => {});
  },

  async cancelSignIn() {},

  async signOut() {
    const cfg = load();
    if (cfg.refreshToken) {
      await fetch(ENDPOINTS.revoke, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: cfg.refreshToken }).toString() }).catch(() => {});
    }
    delete cfg.refreshToken;
    delete cfg.email;
    save(cfg);
    access = null;
  },

  async request(req: GoogleRequest): Promise<GoogleResponse> {
    if (!req.url.startsWith(`${API_ORIGIN}/`)) throw new Error('Only Google API requests are allowed.');
    const url = ENDPOINTS.api + req.url.slice(API_ORIGIN.length);
    const notSignedIn = { status: 401, text: JSON.stringify({ error: { message: 'Not signed in to Google' } }) };
    try {
      let token = await accessToken();
      if (!token) return notSignedIn;
      const send = (t: string) => fetch(url, { method: req.method, headers: { Authorization: `Bearer ${t}`, ...(req.contentType ? { 'Content-Type': req.contentType } : {}) }, body: req.body });
      let res = await send(token);
      if (res.status === 401) {
        token = await accessToken(true);
        if (!token) return notSignedIn;
        res = await send(token);
      }
      return { status: res.status, text: await res.text() };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { status: 0, text: JSON.stringify({ error: { message: `Could not reach Google (${msg}). Doable will retry.` } }) };
    }
  },
};
