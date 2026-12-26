// Eliminar cuenta and the session on this device, with the installed supabase-js: only the network
// and the phone's storage are fake. Codex, chat-queue-everywhere-v5, B1: A deleted their account, B
// signed in before the answer, one read of the session failed, and B was signed out.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onAccountDeleted } from '../../accountDeletion';
import { authService } from '../auth.service';
import { createStorageAdapter } from '../../storage';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const KEY = 'sb-test-auth';

let client: SupabaseClient;
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const tokenOf = (id: string, exp = 4_102_444_800) => `${b64({ alg: 'ES256', typ: 'JWT' })}.${b64({ sub: id, exp, role: 'authenticated' })}.${b64(id)}`;
const sessionOf = (id: string, exp?: number) => ({
  access_token: tokenOf(id, exp), refresh_token: `refresh-${id}`, expires_in: 3600, expires_at: exp ?? 4_102_444_800,
  token_type: 'bearer', user: { id, aud: 'authenticated', role: 'authenticated' },
});

/** The phone's keychain. */
let phone: Map<string, string>;
/** Runs in the middle of the next read of the session; what it throws, the phone throws. */
let onRead: (() => void) | null;
/** The phone does not remove this many times, and says nothing. */
let stuck: number;
/** Runs while the server deletes the account; what it throws, the connection throws. */
let meanwhile: () => Promise<void> | void;
/** GoTrue's answer about A's token. */
let account: () => Response;
let events: string[];
let requests: { path: string; token: string }[];
const forgotten: string[] = [];
onAccountDeleted(async (id) => { forgotten.push(id); });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const refuse = (code: string) => json({ code: 403, error_code: code, msg: code }, 403);
const enters = (id: string) => client.auth.setSession(sessionOf(id));
const onThePhone = () => (JSON.parse(phone.get(KEY) ?? 'null') as { user: { id: string } } | null)?.user.id ?? null;
/** The next reads of the session fail, as with the keychain locked. */
const fails = (times = 1) => {
  onRead = () => {
    if (times > 1) fails(times - 1);
    throw new Error('User interaction is not allowed');
  };
};
/** Eliminar cuenta, with the short waits it can have. */
async function deletes() {
  const deletion = authService.deleteAccount();
  deletion.catch(() => {});
  await vi.advanceTimersByTimeAsync(1_000);
  return deletion;
}

beforeEach(async () => {
  phone = new Map([[KEY, JSON.stringify(sessionOf(A))]]);
  onRead = null;
  stuck = 0;
  meanwhile = () => {};
  account = () => refuse('user_not_found');
  events = [];
  requests = [];
  forgotten.length = 0;
  client = createClient('https://sessions.invalid', 'publishable', {
    auth: {
      storageKey: KEY,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storage: createStorageAdapter({
        get: async (key) => {
          const run = key === KEY ? onRead : null;
          if (run) onRead = null;
          const value = phone.get(key) ?? null;
          run?.();
          await Promise.resolve();
          return value;
        },
        set: async (key, value) => { phone.set(key, value); },
        remove: async (key) => {
          if (key === KEY && stuck-- > 0) throw new Error('keychain');
          phone.delete(key);
        },
      }),
    },
    global: {
      fetch: async (url, init) => {
        const path = new URL(String(url)).pathname;
        const token = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '') ?? '';
        requests.push({ path, token });
        if (path.endsWith('/delete-account')) { await meanwhile(); return json({ success: true }); }
        if (path !== '/auth/v1/user') return json({ code: 404, msg: 'not found' }, 404);
        return token === tokenOf(B)
          ? json({ id: B, aud: 'authenticated', role: 'authenticated' })
          : account();
      },
    },
  });
  await client.auth.getSession();
  client.auth.onAuthStateChange((event) => { events.push(event); });
  vi.useFakeTimers();
  await vi.advanceTimersByTimeAsync(0);
  requests = [];
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

const later = () => vi.advanceTimersByTimeAsync(3_600_000);
async function expectBToStay() {
  expect(onThePhone()).toBe(B);
  expect((await client.auth.getSession()).data.session?.user.id).toBe(B);
  // Whatever ended, ended before B came in.
  expect(events.slice(events.lastIndexOf('SIGNED_IN'))).toEqual(['SIGNED_IN']);
  expect(requests.filter((r) => r.path.endsWith('/logout'))).toEqual([]);
  expect(forgotten.every((id) => id === A) && forgotten.length > 0).toBe(true);
}

describe('the session on the phone after an account is deleted', () => {
  it('of that account: it is ended, without asking the server', async () => {
    await deletes();
    expect(onThePhone()).toBeNull();
    expect(events.filter((e) => e === 'SIGNED_OUT')).toHaveLength(1);
    expect(requests.map((r) => r.path)).toEqual(['/functions/v1/delete-account']);
    await later();
    expect(requests).toHaveLength(1);
  });

  it('with its token expired: it is ended too', async () => {
    meanwhile = () => { phone.set(KEY, JSON.stringify(sessionOf(A, 1))); };
    await deletes();
    expect(onThePhone()).toBeNull();
    expect(events).toContain('SIGNED_OUT');
  });

  it('B signs in before the answer: B stays', async () => {
    meanwhile = async () => { await enters(B); };
    await deletes();
    await later();
    await expectBToStay();
  });

  it('B signs in before the answer and the next read fails: B stays', async () => {
    meanwhile = async () => { await enters(B); fails(); };
    await deletes();
    await expectBToStay();
    await later();
    await expectBToStay();
  });

  it('B signs in while it is being looked at whose session it is: B stays', async () => {
    let entering: Promise<unknown> | undefined;
    meanwhile = () => { onRead = () => { entering = enters(B); }; };
    await deletes();
    await entering;
    await later();
    await expectBToStay();
  });

  it('one read fails and the next one brings that account: it is ended before the screen goes on', async () => {
    meanwhile = () => fails();
    expect(await deletes()).toEqual({ appleRevoked: false });
    expect(onThePhone()).toBeNull();
    expect(events.filter((e) => e === 'SIGNED_OUT')).toHaveLength(1);
  });

  it('no read works for a while: it is ended when one does, without a connection', async () => {
    meanwhile = () => fails(3);
    account = () => { throw new TypeError('Network request failed'); };
    expect(await deletes()).toEqual({ appleRevoked: false });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(onThePhone()).toBeNull();
    expect(events.filter((e) => e === 'SIGNED_OUT')).toHaveLength(1);
    await later();
    expect(requests.map((r) => r.path)).toEqual(['/functions/v1/delete-account']);
  });

  it('the phone does not remove it at first: it is tried again', async () => {
    stuck = 1;
    await deletes();
    expect(onThePhone()).toBeNull();
  });

  describe('when the answer was lost', () => {
    const lost = () => { throw new TypeError('Network request failed'); };

    it.each([
      ['the account is there and its session was closed', 'session_not_found', []],
      ['the account is gone', 'user_not_found', [A]],
    ])('%s, with B already in: B stays', async (_, code, gone) => {
      meanwhile = lost;
      account = () => json({ id: A });
      await expect(deletes()).rejects.toThrow();
      await enters(B);
      account = () => refuse(code);
      await later();
      expect(onThePhone()).toBe(B);
      expect(events.slice(events.lastIndexOf('SIGNED_IN'))).toEqual(['SIGNED_IN']);
      expect(forgotten).toEqual(gone);
    });

    it.each([
      ['GoTrue answers 429', () => json({ code: 429, error_code: 'over_request_rate_limit' }, 429)],
      ['GoTrue answers 500', () => json({}, 500)],
      ["a Wi-Fi's sign-in page answers 403", () => new Response('<html></html>', { status: 403 })],
    ])('and %s once: it is asked again', async (_, once) => {
      meanwhile = lost;
      account = () => { account = () => refuse('user_not_found'); return once(); };
      await expect(deletes()).rejects.toThrow();
      expect(onThePhone()).toBe(A);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(onThePhone()).toBeNull();
      expect(forgotten).toEqual([A]);
    });
  });
});
