// ============================================================
// Screen tests — a real supabase-js client whose fetch answers like our
// backend, so a screen goes through the real @tricigo/api services.
//
// The error a screen reacts to (SmsPausedError, RateLimitError) is then built
// by the real auth.service from the HTTP response, the same way as on a phone.
// A test that fakes the error object instead would keep passing if the
// service stopped recognizing the Edge Function's answer.
//
// Usage:
//   const backend = installFakeSupabase();
//   backend.onFunction('send-sms-otp', () => smsPausedResponse());
//   ... render, press ...
//   expect(backend.calls('send-sms-otp')).toHaveLength(1);
// ============================================================

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { setSupabaseClient } from '@tricigo/api';
import { FAKE_SUPABASE_KEY, FAKE_SUPABASE_URL, setFakeBackendFetch } from './noNetwork';

const URL_BASE = FAKE_SUPABASE_URL;

/** Numbers the `session_id` of each fake sign-in, so two sign-ins are two sessions. */
let sessionCounter = 0;

export interface FakeRequest {
  method: string;
  path: string;
  body: unknown;
  /** Request headers, lower-cased names. */
  headers: Record<string, string>;
  /** The caller's AbortSignal, with `honorAborts`. An abort then settles the request, as with a real fetch. */
  signal?: AbortSignal;
}

type Handler = (req: FakeRequest) => Response | Promise<Response>;

export interface FakeSupabase {
  client: SupabaseClient;
  /** Answer POST /functions/v1/<name>. The last handler set for a name wins. */
  onFunction(name: string, handler: Handler): void;
  /** Answer any other request whose path starts with `prefix` (e.g. '/rest/v1/users'). */
  onPath(prefix: string, handler: Handler): void;
  /** Requests made to an Edge Function, in order. */
  calls(functionName: string): FakeRequest[];
  /** Every request, in order. */
  requests: FakeRequest[];
  /**
   * The most requests to a path starting with `prefix` that were open at the same time. A request
   * is open from the call to fetch until its answer arrives or, with `honorAborts`, the caller aborts it.
   */
  maxInFlight(prefix: string): number;
  /** Requests to a path starting with `prefix` open right now. */
  inFlight(prefix: string): number;
  /** The device cannot read its stored session during that time: each read brings nothing, as a failed one does. */
  failSessionReads(ms: number): void;
  /**
   * Starts a session for this user, as after a login: supabase-js gets an
   * unsigned access token for `userId` (valid for an hour) and /auth/v1/user
   * answers with that user.
   */
  /** Signs in as this user. The token carries a `session_id` claim, like GoTrue's (a new one per call unless given). `providers` are the ways it can sign in, as in `app_metadata.providers`. Its phone was confirmed with a code unless `phoneConfirmed` is false. */
  signIn(user: { id: string; phone?: string | null; phoneConfirmed?: boolean; email?: string | null; sessionId?: string; providers?: string[] }): Promise<void>;
}

function base64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  });
}

/** send-sms-otp while platform_config.sms_otp_paused is on (supabase/functions/send-sms-otp/index.ts). */
export function smsPausedResponse(): Response {
  return json({ success: false, error: 'Login codes by SMS are paused', reason: 'sms_paused' }, { status: 503 });
}

/**
 * A 429 as rateLimitResponse() builds it (supabase/functions/_shared/rate-limiter.ts). With the
 * reason 'foreign_daily_cap', the one of send-sms-otp when the day's codes for other countries ran out.
 */
export function rateLimitedResponse(retryAfterSec: number, reason?: string): Response {
  return json(
    { error: 'Too many requests. Try again later.', reason, retryAfterSec },
    { status: 429, headers: { 'Retry-After': String(retryAfterSec), 'Access-Control-Expose-Headers': 'Retry-After' } },
  );
}

/**
 * A PostgREST read that matches no row: `[]` for a list, and the 406 PGRST116
 * that `.single()` gets (supabase-js asks for one object with the
 * `application/vnd.pgrst.object+json` Accept header). `.maybeSingle()` turns
 * that 406 into `data: null`.
 */
export function emptyRestResponse(req: FakeRequest): Response {
  if ((req.headers['accept'] ?? '').includes('vnd.pgrst.object')) {
    return json(
      { code: 'PGRST116', details: 'The result contains 0 rows', hint: null, message: 'JSON object requested, multiple (or no) rows returned' },
      { status: 406 },
    );
  }
  return json([]);
}

/**
 * A PostgREST read that matches `rows`: the first row for `.single()` /
 * `.maybeSingle()`, the list otherwise.
 */
export function restRowsResponse(req: FakeRequest, rows: unknown[]): Response {
  if ((req.headers['accept'] ?? '').includes('vnd.pgrst.object')) {
    return rows.length ? json(rows[0]) : emptyRestResponse(req);
  }
  return json(rows);
}

/**
 * The same, and how many there are in all, as PostgREST says it to a read that
 * asks for `count: 'exact'`: for code that compares what it read with that count.
 */
export function countedRowsResponse(req: FakeRequest, rows: unknown[]): Response {
  const response = restRowsResponse(req, rows);
  response.headers.set('content-range', `${rows.length === 0 ? '*' : `0-${rows.length - 1}`}/${rows.length}`);
  return response;
}

/** send-sms-otp after a send D7 accepted. */
export function smsSentResponse(): Response {
  return json({ success: true, message: 'Verification sent via SMS', provider: 'd7' });
}

async function readBody(init?: RequestInit): Promise<unknown> {
  const raw = init?.body;
  if (typeof raw !== 'string') return raw ?? null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export interface FakeSupabaseOptions {
  /**
   * Settle a request when the caller aborts it, as a real fetch does (TG-356). Off by default:
   * some tests rely on a request that keeps going after its caller gave up.
   */
  honorAborts?: boolean;
}

export function installFakeSupabase(options: FakeSupabaseOptions = {}): FakeSupabase {
  const functions = new Map<string, Handler>();
  const paths: [string, Handler][] = [];
  const requests: FakeRequest[] = [];
  // Open and close of each request, in order: maxInFlight replays them for a prefix.
  const openClose: { req: FakeRequest; open: boolean }[] = [];
  const openFor = (prefix: string) => {
    let n = 0;
    for (const e of openClose) if (e.req.path.startsWith(prefix)) n += e.open ? 1 : -1;
    return n;
  };
  const maxOpenFor = (prefix: string) => {
    let n = 0;
    let max = 0;
    for (const e of openClose) {
      if (!e.req.path.startsWith(prefix)) continue;
      n += e.open ? 1 : -1;
      max = Math.max(max, n);
    }
    return max;
  };

  const fakeFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const signal = options.honorAborts ? (init?.signal ?? undefined) : undefined;
    if (signal?.aborted) return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'));
    let req: FakeRequest | undefined;
    let closed = false;
    const answer = answerRequest(input, init, signal, (r) => {
      req = r;
      openClose.push({ req: r, open: true });
      // Aborted while its body was read: it opens and closes at once.
      if (closed) openClose.push({ req: r, open: false });
    });
    const settled = signal
      ? Promise.race([
          answer,
          new Promise<Response>((_, reject) => {
            signal.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')), { once: true });
          }),
        ])
      : answer;
    const close = () => {
      if (req && !closed) openClose.push({ req, open: false });
      closed = true;
    };
    return settled.then((res) => { close(); return res; }, (err: unknown) => { close(); throw err; });
  };

  const answerRequest = async (
    input: RequestInfo | URL,
    init: RequestInit | undefined,
    signal: AbortSignal | undefined,
    onOpen: (req: FakeRequest) => void,
  ): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers: Record<string, string> = {};
    new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const req: FakeRequest = {
      method: (init?.method ?? 'GET').toUpperCase(),
      path: url.pathname + url.search,
      body: await readBody(init),
      headers,
      signal,
    };
    requests.push(req);
    onOpen(req);
    const fn = url.pathname.match(/^\/functions\/v1\/([^/]+)/)?.[1];
    if (fn) {
      const handler = functions.get(fn);
      if (handler) return handler(req);
      return json({ error: `screen test: no handler for function ${fn}` }, { status: 500 });
    }
    for (const [prefix, handler] of [...paths].reverse()) {
      if (url.pathname.startsWith(prefix)) return handler(req);
    }
    return json({ message: `screen test: no handler for ${req.method} ${url.pathname}` }, { status: 404 });
  };

  setFakeBackendFetch(fakeFetch);
  const client = createClient(URL_BASE, FAKE_SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fakeFetch },
  });
  setSupabaseClient(client);

  return {
    client,
    onFunction(name, handler) {
      functions.set(name, handler);
    },
    onPath(prefix, handler) {
      paths.push([prefix, handler]);
    },
    calls(functionName) {
      return requests.filter((r) => r.path.startsWith(`/functions/v1/${functionName}`));
    },
    requests,
    maxInFlight: maxOpenFor,
    inFlight: openFor,
    failSessionReads(ms) {
      const { storage } = client.auth as unknown as { storage: { getItem: (key: string) => unknown } };
      const read = storage.getItem;
      const until = Date.now() + ms;
      storage.getItem = (key) => (Date.now() < until ? null : read.call(storage, key));
    },
    async signIn(user) {
      const now = Math.floor(Date.now() / 1000);
      const authUser = {
        id: user.id,
        aud: 'authenticated',
        role: 'authenticated',
        phone: (user.phone ?? '').replace(/^\+/, ''),
        ...(user.phone && user.phoneConfirmed !== false ? { phone_confirmed_at: new Date(0).toISOString() } : {}),
        email: user.email ?? '',
        app_metadata: { provider: 'phone', ...(user.providers ? { providers: user.providers } : {}) },
        user_metadata: {},
        created_at: new Date(0).toISOString(),
      };
      paths.push(['/auth/v1/user', () => json(authUser)]);
      const accessToken = [
        base64url({ alg: 'none', typ: 'JWT' }),
        base64url({
          sub: user.id,
          role: 'authenticated',
          aud: 'authenticated',
          session_id: user.sessionId ?? `screen-test-${(sessionCounter += 1)}`,
          iat: now,
          exp: now + 3600,
        }),
        'screen-test',
      ].join('.');
      const { error } = await client.auth.setSession({ access_token: accessToken, refresh_token: 'screen-test-refresh' });
      if (error) throw error;
    },
  };
}
