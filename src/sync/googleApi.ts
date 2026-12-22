/**
 * The narrow interface the sync engine uses to talk to Google. On desktop, requests go through the
 * Electron main process, which holds the sign-in tokens (see electron/google.cjs); tests use a fake.
 */

export interface GoogleRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Always an https://www.googleapis.com/... URL, including any query string. */
  url: string;
  body?: string;
  contentType?: string;
}

export interface GoogleResponse {
  status: number;
  text: string;
}

export interface GoogleApi {
  request(req: GoogleRequest): Promise<GoogleResponse>;
}

export class GoogleApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The sign-in expired or was revoked: the user has to sign in again. */
    readonly reauth = false,
  ) {
    super(message);
  }
}

export const GOOGLE_API = 'https://www.googleapis.com';

export function withQuery(url: string, query: Record<string, string | number | boolean | undefined | null>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) params.set(k, String(v));
  const qs = params.toString();
  return qs ? `${url}${url.includes('?') ? '&' : '?'}${qs}` : url;
}

interface CallOptions {
  body?: unknown;
  rawBody?: string;
  contentType?: string;
  /** Statuses that are expected and returned instead of thrown (e.g. 404). */
  allow?: number[];
}

/** Sends a request and parses JSON; throws GoogleApiError on unexpected statuses. */
export async function call<T = unknown>(api: GoogleApi, method: GoogleRequest['method'], url: string, opts: CallOptions = {}): Promise<{ status: number; data: T; text: string }> {
  const body = opts.rawBody ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined);
  const contentType = opts.contentType ?? (opts.body !== undefined ? 'application/json' : undefined);
  const res = await api.request({ method, url, body, contentType });
  const ok = (res.status >= 200 && res.status < 300) || opts.allow?.includes(res.status);
  if (!ok) throw new GoogleApiError(res.status, describeError(res), res.status === 401);
  let data: unknown = null;
  if (res.text) {
    try {
      data = JSON.parse(res.text);
    } catch {
      data = null;
    }
  }
  return { status: res.status, data: data as T, text: res.text };
}

function describeError(res: GoogleResponse): string {
  try {
    const parsed = JSON.parse(res.text) as { error?: { message?: string } | string; error_description?: string };
    const msg = typeof parsed.error === 'string' ? parsed.error_description ?? parsed.error : parsed.error?.message;
    if (msg) return `Google error ${res.status}: ${msg}`;
  } catch {
    /* not JSON */
  }
  if (res.status === 0) return 'Could not reach Google (offline?)';
  return `Google error ${res.status}`;
}
