/**
 * In-memory stand-in for the parts of Google Drive and Google Calendar that Doable uses.
 * Used by unit tests directly and by scripts/google-e2e.mjs behind a local HTTP server.
 * Written without imports or TS-only runtime syntax so Node can load it as-is.
 */

interface FakeFile {
  id: string;
  name: string;
  content: string;
  version: number;
  createdTime: number;
  trashed: boolean;
}

type Json = Record<string, unknown>;

interface FakeEvent extends Json {
  id: string;
  status: string;
  etag: string;
  updated: string;
  seq: number;
}

interface FakeCalendar {
  id: string;
  summary: string;
  events: Map<string, FakeEvent>;
}

export interface FakeRequest {
  method: string;
  url: string;
  body?: string;
  contentType?: string;
}

export interface FakeResponse {
  status: number;
  text: string;
}

const json = (status: number, data: unknown): FakeResponse => ({ status, text: data === undefined ? '' : JSON.stringify(data) });
const error = (status: number, message: string): FakeResponse => json(status, { error: { code: status, message } });

export class FakeGoogle {
  files: FakeFile[] = [];
  calendars = new Map<string, FakeCalendar>();
  /** Every request as "METHOD path", for assertions. */
  log: string[] = [];
  private seq = 0;
  private ids = 0;
  private lastTime = 0;

  private now(): number {
    this.lastTime = Math.max(Date.now(), this.lastTime + 1);
    return this.lastTime;
  }

  private newId(prefix: string): string {
    this.ids++;
    return `${prefix}${this.ids.toString(32)}${Math.random().toString(32).slice(2, 8)}`;
  }

  async request(req: FakeRequest): Promise<FakeResponse> {
    const url = new URL(req.url);
    const path = decodeURIComponent(url.pathname);
    const q = url.searchParams;
    this.log.push(`${req.method} ${path}`);
    let m: RegExpMatchArray | null;

    // ── Drive ──
    if (req.method === 'GET' && path === '/drive/v3/files') {
      const name = /name = '([^']+)'/.exec(q.get('q') ?? '')?.[1];
      const files = this.files
        .filter((f) => !f.trashed && (!name || f.name === name))
        .sort((a, b) => a.createdTime - b.createdTime)
        .map((f) => ({ id: f.id, version: String(f.version) }));
      return json(200, { files });
    }
    if ((m = path.match(/^\/drive\/v3\/files\/([^/]+)$/)) && req.method === 'GET') {
      const f = this.files.find((x) => x.id === m![1]);
      if (!f) return error(404, 'File not found');
      if (q.get('alt') === 'media') return { status: 200, text: f.content };
      return json(200, { id: f.id, version: String(f.version), trashed: f.trashed });
    }
    if (req.method === 'POST' && path === '/upload/drive/v3/files') {
      const boundary = /boundary=([^;]+)/.exec(req.contentType ?? '')?.[1];
      if (!boundary) return error(400, 'Missing boundary');
      const parts = (req.body ?? '')
        .split(`--${boundary}`)
        .map((p) => p.trim())
        .filter((p) => p && p !== '--');
      const bodyOf = (part: string) => part.slice(part.indexOf('\r\n\r\n') + 4);
      const meta = JSON.parse(bodyOf(parts[0])) as { name: string; parents?: string[] };
      if (!meta.parents?.includes('appDataFolder')) return error(400, 'Expected appDataFolder');
      const file: FakeFile = { id: this.newId('file'), name: meta.name, content: bodyOf(parts[1]), version: 1, createdTime: this.now(), trashed: false };
      this.files.push(file);
      return json(200, { id: file.id, version: String(file.version) });
    }
    if ((m = path.match(/^\/upload\/drive\/v3\/files\/([^/]+)$/)) && req.method === 'PATCH') {
      const f = this.files.find((x) => x.id === m![1]);
      if (!f) return error(404, 'File not found');
      f.content = req.body ?? '';
      f.version++;
      return json(200, { id: f.id, version: String(f.version) });
    }

    // ── Calendar ──
    if (req.method === 'POST' && path === '/calendar/v3/calendars') {
      const body = JSON.parse(req.body ?? '{}') as { summary?: string };
      const cal: FakeCalendar = { id: `${this.newId('cal')}@group.calendar.google.com`, summary: body.summary ?? '', events: new Map() };
      this.calendars.set(cal.id, cal);
      return json(200, { id: cal.id, summary: cal.summary });
    }
    if ((m = path.match(/^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/))) {
      const cal = this.calendars.get(m[1]);
      if (!cal) return error(404, 'Calendar not found');
      const eventId = m[2];
      if (req.method === 'GET' && !eventId) return this.listEvents(cal, q);
      if (req.method === 'POST' && !eventId) {
        const body = JSON.parse(req.body ?? '{}') as Json;
        const id = (body.id as string | undefined) ?? this.newId('ev');
        if (!/^[a-v0-9]{5,1024}$/.test(id)) return error(400, 'Invalid resource id value.');
        if (cal.events.has(id)) return error(409, 'The requested identifier already exists.');
        return json(200, this.store(cal, { ...body, id, status: (body.status as string) ?? 'confirmed' }));
      }
      if (req.method === 'PUT' && eventId) {
        if (!cal.events.has(eventId)) return error(404, 'Not Found');
        const body = JSON.parse(req.body ?? '{}') as Json;
        return json(200, this.store(cal, { ...body, id: eventId, status: (body.status as string) ?? 'confirmed' }));
      }
      if (req.method === 'DELETE' && eventId) {
        const e = cal.events.get(eventId);
        if (!e) return error(404, 'Not Found');
        if (e.status === 'cancelled') return error(410, 'Resource has been deleted');
        this.store(cal, { ...e, status: 'cancelled' });
        return { status: 204, text: '' };
      }
    }
    return error(404, `No fake for ${req.method} ${path}`);
  }

  private store(cal: FakeCalendar, fields: Json): FakeEvent {
    this.seq++;
    const event = { ...fields, etag: `"${this.seq}"`, updated: new Date(this.now()).toISOString(), seq: this.seq } as FakeEvent;
    cal.events.set(event.id, event);
    return this.publicEvent(event);
  }

  private publicEvent(e: FakeEvent): FakeEvent {
    const copy = { ...e } as Json;
    delete copy.seq;
    return copy as FakeEvent;
  }

  private listEvents(cal: FakeCalendar, q: URLSearchParams): FakeResponse {
    const token = q.get('syncToken');
    let since = 0;
    if (token) {
      const t = /^tok-(\d+)$/.exec(token);
      if (!t || Number(t[1]) < this.tokenFloor) return error(410, 'Sync token is no longer valid, a full sync is required.');
      since = Number(t[1]);
    }
    const all = [...cal.events.values()]
      .filter((e) => e.seq > since && (token || q.get('showDeleted') === 'true' || e.status !== 'cancelled'))
      .sort((a, b) => a.seq - b.seq);
    const offset = Number(q.get('pageToken') ?? 0);
    const size = Number(q.get('maxResults') ?? 250);
    const page = all.slice(offset, offset + size).map((e) => this.publicEvent(e));
    const more = offset + size < all.length;
    return json(200, more ? { items: page, nextPageToken: String(offset + size) } : { items: page, nextSyncToken: `tok-${this.seq}` });
  }

  // ── helpers for tests: act like the user editing Google Calendar directly ──

  private tokenFloor = 0;

  /** Makes every existing sync token invalid (Google does this occasionally). */
  expireSyncTokens() {
    this.tokenFloor = this.seq + 1;
  }

  calendar(): FakeCalendar | undefined {
    return [...this.calendars.values()][0];
  }

  events(): FakeEvent[] {
    return [...(this.calendar()?.events.values() ?? [])].filter((e) => e.status !== 'cancelled');
  }

  eventFor(summary: string): FakeEvent | undefined {
    return this.events().find((e) => e.summary === summary);
  }

  userEdit(eventId: string, fields: Json) {
    const cal = this.calendar()!;
    this.store(cal, { ...cal.events.get(eventId)!, ...fields });
  }

  userDelete(eventId: string) {
    const cal = this.calendar()!;
    this.store(cal, { ...cal.events.get(eventId)!, status: 'cancelled' });
  }

  userCreate(fields: Json): string {
    const cal = this.calendar()!;
    const id = this.newId('usr');
    this.store(cal, { status: 'confirmed', ...fields, id });
    return id;
  }

  driveSnapshot(): { tables: Record<string, Json[]>; meta: Json } | null {
    const f = this.files.find((x) => !x.trashed);
    return f ? JSON.parse(f.content) : null;
  }
}
