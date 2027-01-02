import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendSms, type SmsSendResult } from './sms.ts';

// The real sms.ts with the REAL D7 and Digits senders (nothing mocked but Deno's env and fetch):
// a provider that accepts at once must count as sent even when the sms_deliveries insert is slow
// or never finishes (cross-review sms-digits-tg37, R1-01). Otherwise the next provider texts the
// same code again and send-sms-otp gives the rate-limit tokens back.
const env: Record<string, string> = { D7_API_TOKEN: 'd7-test', DIGITS_PUBLIC_KEY: 'pk_test', DIGITS_SECRET_KEY: 'sk_test' };
let fetched: string[];

beforeEach(() => {
  // Only sendSms's time limit (and the slow insert) run on the fake clock. The real async work
  // (the fetch stub, Digits' HMAC signing with crypto.subtle) runs at the machine's own speed, and
  // the clock moves only once a provider got to its insert, so a loaded machine cannot let the
  // limit pass before the acceptance. With a real 30 ms limit, a slow HMAC under a full suite run
  // made Digits time out and the send move on to D7.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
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
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** sendSms's time limit per provider in these tests (fake clock). */
const LIMIT_MS = 30;

const MESSAGE = { phone: '+5363555012', body: 'Tu código TriciGo es 482915.', code: '482915', eventType: 'otp' };

/**
 * Runs sendSms against a service client whose sms_deliveries insert answers after `insertMs` on
 * the fake clock, or never ('never'). For each provider tried, it waits until the provider reached
 * its insert (it accepted: onAccepted runs before the insert) and only then lets LIMIT_MS pass.
 * A provider that fails before its insert is not waited for: sendSms moves on by itself.
 */
async function sendOnFakeClock(chain: string[], insertMs: number | 'never') {
  let inserts = 0;
  let wake = () => {};
  const db = {
    from: () => ({
      insert: () => {
        inserts += 1;
        wake();
        return insertMs === 'never'
          ? new Promise(() => {})
          : new Promise((resolve) => setTimeout(() => resolve({ error: null }), insertMs));
      },
    }),
  };
  const insertNumber = (n: number) =>
    new Promise<void>((resolve) => {
      wake = () => {
        if (inserts >= n) resolve();
      };
      wake();
    });

  let result: SmsSendResult | undefined;
  const done = sendSms(MESSAGE, { db: db as never, routes: { default: chain }, sendTimeoutMs: LIMIT_MS }).then((r) => {
    result = r;
  });
  for (let n = 1; n <= chain.length && result === undefined; n += 1) {
    await Promise.race([insertNumber(n), done]);
    if (result === undefined) await vi.advanceTimersByTimeAsync(LIMIT_MS);
  }
  await done;
  return { res: result as SmsSendResult, inserts: () => inserts };
}

describe('sendSms with the real senders and a slow sms_deliveries insert', () => {
  it.each([
    ['D7 first', ['d7', 'digits'], 'd7', 'd7-accepted', 'api.d7networks.com'],
    ['Digits first', ['digits', 'd7'], 'digits', 'digits-accepted', 'api.totp.digits-cloud.com'],
  ])('%s: an insert that never finishes leaves one send, accepted, with its id', async (_l, chain, provider, id, host) => {
    const { res, inserts } = await sendOnFakeClock(chain, 'never');
    expect(res).toMatchObject({ ok: true, provider, requestId: id });
    expect(res.attempts).toHaveLength(1);
    expect(fetched).toHaveLength(1);
    expect(fetched[0]).toContain(host);
    expect(inserts()).toBe(1);
  });

  it.each([
    ['D7 first', ['d7', 'digits'], 'd7'],
    ['Digits first', ['digits', 'd7'], 'digits'],
  ])('%s: an insert slower than the limit leaves one send, accepted', async (_l, chain, provider) => {
    const insertMs = 2 * LIMIT_MS;
    const { res, inserts } = await sendOnFakeClock(chain, insertMs);
    expect(res).toMatchObject({ ok: true, provider });
    expect(res.attempts).toHaveLength(1);
    // The insert then finishes on its own, and nothing is sent again.
    await vi.advanceTimersByTimeAsync(insertMs);
    expect(fetched).toHaveLength(1);
    expect(inserts()).toBe(1);
  });
});
