// TG-390: when the gateway answers instead of PostgREST, supabase-js hands over an error with the
// gateway's English and without the status, and the person read "The upstream server is timing out".
// The client is the real one, with the fetch of the apps, the web and the panel.
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { getErrorMessage, isNetworkError } from '@tricigo/utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setSupabaseClient } from '../client';
import { isPostgrestTransportError, isServerUnavailable, isTokenRefused } from '../errors';
import { driverService } from '../services/driver.service';
import { supportService } from '../services/support.service';
import { makeTimeoutFetch } from '../timeoutFetch';

type Answer = { code?: string; message: string };
const client = (fetch: typeof globalThis.fetch) =>
  createClient('https://x.supabase.co', 'sb_publishable_x', { auth: { persistSession: false }, global: { fetch } });
/** What a service gets from the server's answer, in an app and with nothing in between. */
const asked = async (body: string | null, status: number) => {
  vi.stubGlobal('fetch', async () => new Response(body, { status }));
  const app = client(makeTimeoutFetch() as typeof fetch);
  const [inApp, plain] = [await app.rpc('x'), await client((...args) => fetch(...args)).rpc('x')];
  return { app, error: inApp.error as Answer, status: inApp.status, plain: plain.error as Answer, plainStatus: plain.status };
};
const SAID = Object.fromEntries(['es', 'en', 'pt'].map((lng) => {
  const common = JSON.parse(readFileSync(new URL(`../../../i18n/src/locales/${lng}/common.json`, import.meta.url), 'utf8'));
  return [lng, (key: string) => common.errors[key.replace('common:errors.', '')] as string];
}));

const TIMED_OUT = '{"message":"The upstream server is timing out"}';
const GATEWAY: [string, number, string | null][] = [
  ['a time-out of the gateway', 504, TIMED_OUT],
  ['a page of HTML', 502, '<html><head><title>502 Bad Gateway</title></head></html>'],
  ["the gateway's own connection", 503, 'upstream connect error or disconnect/reset before headers. reset reason: Connection refused'],
  ["Cloudflare's", 522, 'error code: 522'],
  ['Cloudflare\'s, in JSON', 520, '{"title":"Error 520: Web server is returning an unknown error","status":520}'],
  ['nothing at all', 503, ''],
  ['no body, as to a HEAD', 504, null],
  ['a page that is not one of those', 500, '<html>Internal Server Error</html>'],
  ['a code that is not PostgREST\'s', 503, '{"code":"XX000","message":"temporary outage"}'],
];

afterEach(() => vi.unstubAllGlobals());

describe.each(GATEWAY)('%s (%i)', (_name, status, body) => {
  it('is said in our words, in the three languages', async () => {
    const { error } = await asked(body, status);
    expect(getErrorMessage(error)).toBe('Error del servidor. Intenta más tarde.');
    for (const [lng, t] of Object.entries(SAID)) {
      expect(getErrorMessage(error, t), lng).toBe(t('common:errors.server'));
      // Many services throw only the text.
      expect(getErrorMessage(new Error(`Fleet lookup failed: ${error.message}`), t), lng).toBe(t('common:errors.server'));
    }
  });

  // What decides whether the queue counts a rejection and whether a step of the trip is sent again.
  it('and nothing else about it changes', async () => {
    const { error, status: got, plain, plainStatus } = await asked(body, status);
    const readAs = (e: Answer, s: number) => [s, e.code, isServerUnavailable(e, s), isPostgrestTransportError(e), isTokenRefused(e), isNetworkError(e)];
    expect(readAs(error, got)).toEqual(readAs(plain, plainStatus));
    expect(error.message).toContain(plain.message ?? '');
  });
});

it('a ticket and a step of the trip that met it can be sent again', async () => {
  setSupabaseClient((await asked(TIMED_OUT, 504)).app);
  await expect(driverService.updateRideStatus('r-1', 'in_progress')).rejects.toMatchObject({ code: 'SERVER_UNAVAILABLE' });
  const ticket = { user_id: '11111111-1111-4111-8111-111111111111', category: 'other', subject: 'Olvidé un paraguas' } as const;
  await expect(supportService.createTicket(ticket)).rejects.toMatchObject({ code: 'SERVER_UNAVAILABLE' });
});

it.each([
  ['a refusal of ours', 400, { code: 'P0001', message: 'Estás a 900 m', details: 'too_far_for_bypass', hint: null }],
  ['an error of Postgres', 500, { code: 'XX000', message: 'cache lookup failed', details: null, hint: null }],
  ['a row that is there', 409, { code: '23505', message: 'duplicate key value', details: null, hint: null }],
  ['the gateway without a key', 401, { message: 'No API key found in request' }],
])('%s arrives as it was', async (_name, status, body) => {
  expect((await asked(JSON.stringify(body), status)).error).toEqual(body);
});

describe('an Edge Function', () => {
  const invoked = async (body: string, status: number) => (await asked(body, status)).app.functions.invoke('x');

  it('with no answer behind the gateway is said in our words too', async () => {
    const { error } = await invoked('<html>504</html>', 504);
    expect(getErrorMessage(error)).toBe('Error del servidor. Intenta más tarde.');
  });

  it('that answers 503 itself keeps its reason', async () => {
    const { error } = await invoked('{"error":"paused","reason":"sms_paused"}', 503);
    expect(await error.context.json()).toEqual({ error: 'paused', reason: 'sms_paused' });
  });
});

it('a page of the gateway that stops arriving is a lost connection', async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => new Response(new ReadableStream({
      start: (body) => init.signal!.addEventListener('abort', () => body.error(new DOMException('aborted', 'AbortError'))),
    }), { status: 504 }));
    const onNetworkFailure = vi.fn();
    const asking = makeTimeoutFetch({ onNetworkFailure })('https://x.supabase.co/rest/v1/rides').then(() => 'answered', (e: Error) => e.name);
    await vi.advanceTimersByTimeAsync(30_000);
    expect([await asking, onNetworkFailure.mock.calls.length, vi.getTimerCount()]).toEqual(['AbortError', 1, 0]);
  } finally {
    vi.useRealTimers();
  }
});
