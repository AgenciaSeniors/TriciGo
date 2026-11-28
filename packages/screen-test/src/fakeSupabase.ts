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

const URL_BASE = 'https://screen-test.supabase.co';

export interface FakeRequest {
  method: string;
  path: string;
  body: unknown;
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

/** A 429 as rateLimitResponse() builds it (supabase/functions/_shared/rate-limiter.ts). */
export function rateLimitedResponse(retryAfterSec: number): Response {
  return json(
    { error: 'Too many requests. Try again later.', retryAfterSec },
    { status: 429, headers: { 'Retry-After': String(retryAfterSec), 'Access-Control-Expose-Headers': 'Retry-After' } },
  );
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

export function installFakeSupabase(): FakeSupabase {
  const functions = new Map<string, Handler>();
  const paths: [string, Handler][] = [];
  const requests: FakeRequest[] = [];

  const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const req: FakeRequest = {
      method: (init?.method ?? 'GET').toUpperCase(),
      path: url.pathname + url.search,
      body: await readBody(init),
    };
    requests.push(req);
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

  const client = createClient(URL_BASE, 'sb_publishable_screen_test', {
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
  };
}
