import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendSms } from './sms.ts';

// The real sms.ts with the REAL D7 and Digits senders (nothing mocked but Deno's env and fetch):
// a provider that accepts at once must count as sent even when the sms_deliveries insert is slow
// or never finishes (cross-review sms-digits-tg37, R1-01). Otherwise the next provider texts the
// same code again and send-sms-otp gives the rate-limit tokens back.
const env: Record<string, string> = { D7_API_TOKEN: 'd7-test', DIGITS_PUBLIC_KEY: 'pk_test', DIGITS_SECRET_KEY: 'sk_test' };
let fetched: string[];

beforeEach(() => {
  vi.stubGlobal('Deno', { env: { get: (name: string) => env[name] } });
  fetched = [];
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(String(url));
    const body = String(url).includes('d7networks') ? { request_id: 'd7-accepted' } : { success: true, data: { id: 'digits-accepted' } };
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A service client whose sms_deliveries insert answers after `ms`, or never ('never'). */
const slowDb = (ms: number | 'never') => ({
  from: () => ({
    insert: () =>
      ms === 'never' ? new Promise(() => {}) : new Promise((resolve) => setTimeout(() => resolve({ error: null }), ms)),
  }),
});

const MESSAGE = { phone: '+5363555012', body: 'Tu código TriciGo es 482915.', code: '482915', eventType: 'otp' };

describe('sendSms with the real senders and a slow sms_deliveries insert', () => {
  it.each([
    ['D7 first', ['d7', 'digits'], 'd7', 'd7-accepted', 'api.d7networks.com'],
    ['Digits first', ['digits', 'd7'], 'digits', 'digits-accepted', 'api.totp.digits-cloud.com'],
  ])('%s: an insert that never finishes leaves one send, accepted, with its id', async (_l, chain, provider, id, host) => {
    const res = await sendSms(MESSAGE, { db: slowDb('never') as never, routes: { default: chain }, sendTimeoutMs: 30 });
    expect(res).toMatchObject({ ok: true, provider, requestId: id });
    expect(fetched).toHaveLength(1);
    expect(fetched[0]).toContain(host);
  });

  it.each([
    ['D7 first', ['d7', 'digits'], 'd7'],
    ['Digits first', ['digits', 'd7'], 'digits'],
  ])('%s: an insert slower than the limit leaves one send, accepted', async (_l, chain, provider) => {
    const res = await sendSms(MESSAGE, { db: slowDb(60) as never, routes: { default: chain }, sendTimeoutMs: 30 });
    expect(res).toMatchObject({ ok: true, provider });
    expect(fetched).toHaveLength(1);
  });
});
