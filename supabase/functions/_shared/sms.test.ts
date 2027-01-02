import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BALANCE_STATUS_MAX_AGE_MS,
  DEFAULT_CHAIN,
  DIGITS_SEND_TIMEOUT_MS,
  PROVIDER_SEND_TIMEOUT_MS,
  ROUTES_READ_TIMEOUT_MS,
  SMS_PROVIDERS,
  d7Provider,
  demoteProvider,
  digitsProvider,
  loadSmsRoutes,
  parseSmsRoutes,
  resolveSmsChain,
  sendSms,
  smsChainFor,
  type SmsMessage,
  type SmsProvider,
  type SmsProviderResult,
} from './sms.ts';

// Runs the real sms.ts. Replaced: Deno (its env), and _shared/d7.ts and _shared/digits.ts, whose calls the providers make.
const d7 = vi.hoisted(() => ({ sendSmsViaD7: vi.fn() }));
vi.mock('./d7.ts', () => d7);
const digits = vi.hoisted(() => ({ sendSmsViaDigits: vi.fn(), digitsConfigured: vi.fn(() => false) }));
vi.mock('./digits.ts', () => digits);

const env: Record<string, string> = {};
beforeEach(() => {
  vi.stubGlobal('Deno', { env: { get: (name: string) => env[name] } });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const KNOWN = ['d7', 'other'];

describe('parseSmsRoutes', () => {
  it('reads an object of prefix -> ordered provider names', () => {
    expect(parseSmsRoutes({ default: ['d7', 'other'], '+536': ['other', 'd7'] }, KNOWN)).toEqual({
      routes: { default: ['d7', 'other'], '+536': ['other', 'd7'] },
      ignored: 0,
    });
  });

  it('reads the same table stored as text, as the panel saves it', () => {
    expect(parseSmsRoutes('{"default":["d7"],"+536":["other"]}', KNOWN)?.routes).toEqual({
      default: ['d7'],
      '+536': ['other'],
    });
  });

  it.each([['{not json'], [['d7']], [42], [null], [true]])('is null for %j', (value) => {
    expect(parseSmsRoutes(value, KNOWN)).toBeNull();
  });

  it('drops providers that are not registered and an entry left empty', () => {
    expect(parseSmsRoutes({ default: ['d7', 'mesagio'], '+536': ['mesagio'] }, KNOWN)).toEqual({
      routes: { default: ['d7'] },
      ignored: 2,
    });
  });

  it('keeps the first of a repeated name', () => {
    expect(parseSmsRoutes({ default: ['other', 'd7', 'other'] }, KNOWN)?.routes).toEqual({ default: ['other', 'd7'] });
  });

  it.each([['536'], ['+53a'], [''], ['+']])('ignores the key %j', (key) => {
    expect(parseSmsRoutes({ [key]: ['d7'] }, KNOWN)).toEqual({ routes: {}, ignored: 1 });
  });

  // platform_config is readable with the publishable key (00517): a full number would be public.
  it.each([['+5363555012'], ['+1202555']])('refuses %j, longer than 6 digits', (key) => {
    expect(parseSmsRoutes({ [key]: ['d7'] }, KNOWN)).toEqual({ routes: {}, ignored: 1 });
  });

  it('takes a prefix of exactly 6 digits', () => {
    expect(parseSmsRoutes({ '+536312': ['other'] }, KNOWN)?.routes).toEqual({ '+536312': ['other'] });
  });

  it('ignores an entry that is not a list', () => {
    expect(parseSmsRoutes({ default: 'd7' }, KNOWN)).toEqual({ routes: {}, ignored: 1 });
  });
});

describe('resolveSmsChain', () => {
  const routes = { default: ['d7', 'other'], '+536': ['other', 'd7'], '+5363': ['d7'] };

  it('is D7 alone with no table', () => {
    expect(resolveSmsChain(null, '+5363555012')).toEqual(['d7']);
    expect(DEFAULT_CHAIN).toEqual(['d7']);
  });

  it('takes the longest prefix that matches', () => {
    expect(resolveSmsChain(routes, '+5364555012')).toEqual(['other', 'd7']);
    expect(resolveSmsChain(routes, '+5363555012')).toEqual(['d7']);
  });

  it('takes the default when no prefix matches', () => {
    expect(resolveSmsChain(routes, '+5355512345')).toEqual(['d7', 'other']);
  });

  it('is D7 alone when nothing matches and there is no default', () => {
    expect(resolveSmsChain({ '+536': ['other'] }, '+5355512345')).toEqual(['d7']);
  });

  it('returns a copy', () => {
    const chain = resolveSmsChain(routes, '+5355512345');
    chain.push('x');
    expect(routes.default).toEqual(['d7', 'other']);
  });
});

/** A provider that answers `results` in order (an Error is thrown), then accepts. */
function fakeProvider(name: string, results: Array<Partial<SmsProviderResult> | Error> = []) {
  const calls: SmsMessage[] = [];
  const provider: SmsProvider = {
    name,
    configured: () => true,
    send: async (message) => {
      calls.push(message);
      const next = results.shift() ?? { ok: true, status: 200, requestId: `${name}-1` };
      if (next instanceof Error) throw next;
      return { ok: false, status: 0, ...next };
    },
  };
  return Object.assign(provider, { calls });
}

/** A fake service client that answers the platform_config read with `answer` ('hang' never answers). */
function fakeDb(answer: { data?: unknown; error?: unknown } | Error | 'hang') {
  const reads: string[] = [];
  const signals: AbortSignal[] = [];
  const db = {
    from: (table: string) => {
      reads.push(table);
      const q = {
        select: () => q,
        eq: () => q,
        abortSignal: (signal: AbortSignal) => {
          signals.push(signal);
          return q;
        },
        maybeSingle: () => {
          if (answer === 'hang') return new Promise(() => {});
          if (answer instanceof Error) return Promise.reject(answer);
          return Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null });
        },
      };
      return q;
    },
  };
  return Object.assign(db, { reads, signals });
}

/** A fake service client that answers each platform_config key on its own (a missing key: no row; 'hang': never). */
function fakeDbByKey(answers: Record<string, { data?: unknown; error?: unknown } | Error | 'hang'>) {
  const keys: string[] = [];
  const db = {
    from: () => {
      let key = '';
      const q = {
        select: () => q,
        eq: (_col: string, value: string) => {
          key = value;
          keys.push(value);
          return q;
        },
        abortSignal: () => q,
        maybeSingle: () => {
          const answer = answers[key] ?? { data: null };
          if (answer === 'hang') return new Promise(() => {});
          if (answer instanceof Error) return Promise.reject(answer);
          return Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null });
        },
      };
      return q;
    },
  };
  return Object.assign(db, { keys });
}

const MESSAGE: SmsMessage = { phone: '+5363555012', body: 'Tu código TriciGo es 482915.', code: '482915', eventType: 'otp' };

describe('loadSmsRoutes', () => {
  it('reads platform_config.sms_routes', async () => {
    const db = fakeDb({ data: { value: { '+536': ['d7'] } } });
    expect(await loadSmsRoutes(db as never)).toEqual({ '+536': ['d7'] });
    // The sms_routes row and the two balance rows (status and time), read together.
    expect(db.reads).toEqual(['platform_config', 'platform_config', 'platform_config']);
  });

  it('is null with no row, a read error, a client that throws or a table that is not one', async () => {
    expect(await loadSmsRoutes(fakeDb({ data: null }) as never)).toBeNull();
    expect(await loadSmsRoutes(fakeDb({ error: { message: 'boom' } }) as never)).toBeNull();
    expect(await loadSmsRoutes(fakeDb(new Error('network')) as never)).toBeNull();
    expect(await loadSmsRoutes(fakeDb({ data: { value: '{oops' } }) as never)).toBeNull();
    expect(await loadSmsRoutes(undefined)).toBeNull();
  });

  it('drops a provider that is not registered (only d7 is, in delivery 1)', async () => {
    expect(await loadSmsRoutes(fakeDb({ data: { value: { '+536': ['messaggio', 'd7'] } } }) as never)).toEqual({
      '+536': ['d7'],
    });
  });

  it('says how many entries it dropped, never which (they can be phone numbers)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await loadSmsRoutes(
      fakeDb({ data: { value: { '+12025550199': ['future-provider', 'd7'], '+536': ['x9'] } } }) as never,
    );
    const logged = warn.mock.calls.flat().map(String).join(' ');
    expect(logged).toContain('dropped 2');
    expect(logged).not.toContain('12025550199');
    expect(logged).not.toContain('future-provider');
    expect(logged).not.toContain('x9');
  });

  describe('with the D7 balance empty (sms_balance_status)', () => {
    const ROUTES = { data: { value: { default: ['d7', 'digits'], '+536': ['digits', 'd7'] } } };

    const fresh = () => ({ data: { value: new Date(Date.now() - 30 * 60 * 1000).toISOString() } });

    it('reads sms_routes, sms_balance_status and sms_balance_at', async () => {
      const db = fakeDbByKey({ sms_routes: ROUTES });
      await loadSmsRoutes(db as never);
      expect(db.keys.sort()).toEqual(['sms_balance_at', 'sms_balance_status', 'sms_routes']);
    });

    it.each([['empty'], ['"empty"'], [' empty ']])('tries D7 last while the status is %j and was read recently', async (value) => {
      const db = fakeDbByKey({ sms_routes: ROUTES, sms_balance_status: { data: { value } }, sms_balance_at: fresh() });
      expect(await loadSmsRoutes(db as never)).toEqual({ default: ['digits', 'd7'], '+536': ['digits', 'd7'] });
    });

    it.each([['ok'], ['low'], ['short'], [null], [{ status: 'empty' }]])('leaves the table as it is with %j', async (value) => {
      const db = fakeDbByKey({ sms_routes: ROUTES, sms_balance_status: { data: { value } }, sms_balance_at: fresh() });
      expect(await loadSmsRoutes(db as never)).toEqual(ROUTES.data.value);
    });

    // check-sms-balance changes neither row when D7's balance API fails: an old 'empty' may be a topped-up D7.
    it.each([
      ['older than BALANCE_STATUS_MAX_AGE_MS', { data: { value: new Date(Date.now() - BALANCE_STATUS_MAX_AGE_MS - 60_000).toISOString() } }],
      ['missing', { data: null }],
      ['not a date', { data: { value: 'yesterday' } }],
      ['far in the future', { data: { value: new Date(Date.now() + 60 * 60 * 1000).toISOString() } }],
    ])('ignores an empty status whose time is %s', async (_label, at) => {
      const db = fakeDbByKey({ sms_routes: ROUTES, sms_balance_status: { data: { value: 'empty' } }, sms_balance_at: at });
      expect(await loadSmsRoutes(db as never)).toEqual(ROUTES.data.value);
    });

    it('leaves the table as it is when the balance cannot be read', async () => {
      expect(await loadSmsRoutes(fakeDbByKey({ sms_routes: ROUTES, sms_balance_status: { error: { message: 'boom' } }, sms_balance_at: fresh() }) as never))
        .toEqual(ROUTES.data.value);
      expect(await loadSmsRoutes(fakeDbByKey({ sms_routes: ROUTES, sms_balance_status: new Error('network'), sms_balance_at: fresh() }) as never))
        .toEqual(ROUTES.data.value);
      expect(await loadSmsRoutes(fakeDbByKey({ sms_routes: ROUTES, sms_balance_status: { data: { value: 'empty' } }, sms_balance_at: new Error('network') }) as never))
        .toEqual(ROUTES.data.value);
    });

    it('is still null (D7 alone) with no table', async () => {
      expect(await loadSmsRoutes(fakeDbByKey({ sms_balance_status: { data: { value: 'empty' } }, sms_balance_at: fresh() }) as never)).toBeNull();
    });

    describe('a balance read that does not answer', () => {
      beforeEach(() => vi.useFakeTimers());
      afterEach(() => vi.useRealTimers());

      it('keeps the table as it is once the limit passes (the routes are not thrown away)', async () => {
        const db = fakeDbByKey({ sms_routes: ROUTES, sms_balance_status: 'hang', sms_balance_at: fresh() });
        const read = loadSmsRoutes(db as never);
        await vi.advanceTimersByTimeAsync(ROUTES_READ_TIMEOUT_MS);
        expect(await read).toEqual(ROUTES.data.value);
      });
    });
  });

  describe('a read that does not answer', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('gives up after ROUTES_READ_TIMEOUT_MS, aborts the query and returns null', async () => {
      const db = fakeDb('hang');
      const read = loadSmsRoutes(db as never);
      await vi.advanceTimersByTimeAsync(ROUTES_READ_TIMEOUT_MS);
      expect(await read).toBeNull();
      expect(db.signals[0].aborted).toBe(true);
    });

    it('lets the SMS go out through D7 once the limit passes', async () => {
      d7.sendSmsViaD7.mockReset();
      d7.sendSmsViaD7.mockResolvedValue({ ok: true, status: 200, requestId: 'req-1' });
      const sent = sendSms(MESSAGE, { db: fakeDb('hang') as never });
      await vi.advanceTimersByTimeAsync(ROUTES_READ_TIMEOUT_MS - 1);
      expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(await sent).toMatchObject({ ok: true, provider: 'd7' });
      expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
    });
  });
});

describe('sendSms', () => {
  it('stops at the first provider that accepts', async () => {
    const a = fakeProvider('a');
    const b = fakeProvider('b');
    const res = await sendSms(MESSAGE, { chain: [a, b] });
    expect(res).toMatchObject({ ok: true, provider: 'a', requestId: 'a-1' });
    expect(b.calls).toEqual([]);
    expect(res.attempts).toEqual([{ provider: 'a', ok: true, status: 200, requestId: 'a-1' }]);
  });

  it('gives the next provider the same message when one does not accept', async () => {
    const a = fakeProvider('a', [{ ok: false, status: 400, error: 'rejected' }]);
    const b = fakeProvider('b');
    const res = await sendSms(MESSAGE, { chain: [a, b] });
    expect(res).toMatchObject({ ok: true, provider: 'b', requestId: 'b-1' });
    expect(b.calls).toEqual([MESSAGE]);
    expect(b.calls[0].code).toBe(a.calls[0].code);
    expect(res.attempts).toEqual([
      { provider: 'a', ok: false, status: 400, error: 'rejected' },
      { provider: 'b', ok: true, status: 200, requestId: 'b-1' },
    ]);
  });

  it('counts a provider that throws as one that did not accept', async () => {
    const a = fakeProvider('a', [new Error('socket hang up')]);
    const b = fakeProvider('b');
    const res = await sendSms(MESSAGE, { chain: [a, b] });
    expect(res).toMatchObject({ ok: true, provider: 'b' });
    expect(res.attempts[0]).toEqual({ provider: 'a', ok: false, status: 0, error: 'socket hang up' });
  });

  it('fails with the last error when no provider accepts', async () => {
    const a = fakeProvider('a', [{ ok: false, status: 400, error: 'first' }]);
    const b = fakeProvider('b', [{ ok: false, status: 502, error: 'second' }]);
    const res = await sendSms(MESSAGE, { chain: [a, b] });
    expect(res).toMatchObject({ ok: false, status: 502, error: 'second' });
    expect(res.provider).toBeUndefined();
    expect(res.attempts.map((x) => x.provider)).toEqual(['a', 'b']);
  });

  it('keeps the request id of the last rejected attempt (send-sms logs it)', async () => {
    const a = fakeProvider('a', [{ ok: false, status: 200, requestId: 'req-rejected', error: 'blocked' }]);
    const res = await sendSms(MESSAGE, { chain: [a] });
    expect(res).toMatchObject({ ok: false, status: 200, requestId: 'req-rejected', error: 'blocked' });
    expect(res.attempts).toEqual([
      { provider: 'a', ok: false, status: 200, requestId: 'req-rejected', error: 'blocked' },
    ]);
  });

  it('fails without sending when the chain is empty', async () => {
    const res = await sendSms(MESSAGE, { chain: [] });
    expect(res).toEqual({ ok: false, status: 0, error: 'sms_not_configured', attempts: [] });
  });

  describe('a provider that does not answer', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    /** A provider whose send never settles; it keeps the signal it got. */
    function hangingProvider(name: string) {
      const signals: AbortSignal[] = [];
      const provider: SmsProvider = {
        name,
        configured: () => true,
        send: (_message, _db, signal) => {
          if (signal) signals.push(signal);
          return new Promise(() => {});
        },
      };
      return Object.assign(provider, { signals });
    }

    it('aborts it after the time limit and tries the next one with the same message', async () => {
      const a = hangingProvider('a');
      const b = fakeProvider('b');
      const sent = sendSms(MESSAGE, { chain: [a, b], sendTimeoutMs: 50 });
      await vi.advanceTimersByTimeAsync(49);
      expect(b.calls).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      const res = await sent;
      expect(a.signals[0].aborted).toBe(true);
      expect(res).toMatchObject({ ok: true, provider: 'b' });
      expect(b.calls).toEqual([MESSAGE]);
      expect(res.attempts[0]).toEqual({ provider: 'a', ok: false, status: 0, error: 'timeout' });
    });

    it('makes a single provider attempt for a guest acceptance after an ambiguous timeout', async () => {
      const a = hangingProvider('a');
      const b = fakeProvider('b');
      const sent = sendSms({ ...MESSAGE, eventType: 'guest_ride_accepted' }, { chain: [a, b], sendTimeoutMs: 50 });
      await vi.advanceTimersByTimeAsync(50);
      expect(a.signals[0].aborted).toBe(true);
      expect((await sent).attempts.map((attempt) => attempt.provider)).toEqual(['a']);
      expect(b.calls).toEqual([]);
    });

    it('uses PROVIDER_SEND_TIMEOUT_MS by default', async () => {
      const a = hangingProvider('a');
      const sent = sendSms(MESSAGE, { chain: [a] });
      await vi.advanceTimersByTimeAsync(PROVIDER_SEND_TIMEOUT_MS);
      expect(await sent).toMatchObject({ ok: false, error: 'timeout' });
    });

    it("waits a provider's own limit when it has one, and only then tries the next", async () => {
      const a = Object.assign(hangingProvider('a'), { sendTimeoutMs: 15_000 });
      const b = fakeProvider('b');
      const sent = sendSms(MESSAGE, { chain: [a, b] });
      await vi.advanceTimersByTimeAsync(PROVIDER_SEND_TIMEOUT_MS);
      expect(a.signals[0].aborted).toBe(false);
      expect(b.calls).toEqual([]);
      await vi.advanceTimersByTimeAsync(15_000 - PROVIDER_SEND_TIMEOUT_MS);
      const res = await sent;
      expect(a.signals[0].aborted).toBe(true);
      expect(res).toMatchObject({ ok: true, provider: 'b' });
      expect(res.attempts[0]).toEqual({ provider: 'a', ok: false, status: 0, error: 'timeout' });
    });

    it("gives the next provider its own limit, not the one before's", async () => {
      const a = fakeProvider('a', [{ ok: false, status: 400 }]);
      const b = Object.assign(hangingProvider('b'), { sendTimeoutMs: 15_000 });
      const c = hangingProvider('c');
      const sent = sendSms(MESSAGE, { chain: [a, b, c] });
      await vi.advanceTimersByTimeAsync(PROVIDER_SEND_TIMEOUT_MS);
      expect(b.signals[0].aborted).toBe(false);
      expect(c.signals).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(15_000 - PROVIDER_SEND_TIMEOUT_MS);
      expect(b.signals[0].aborted).toBe(true);
      expect(c.signals).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(PROVIDER_SEND_TIMEOUT_MS - 1);
      expect(c.signals[0].aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect((await sent).attempts.map((x) => x.error)).toEqual([undefined, 'timeout', 'timeout']);
    });

    it("lets the caller's sendTimeoutMs override a provider's own limit", async () => {
      const a = Object.assign(hangingProvider('a'), { sendTimeoutMs: 15_000 });
      const sent = sendSms(MESSAGE, { chain: [a], sendTimeoutMs: 50 });
      await vi.advanceTimersByTimeAsync(50);
      expect(await sent).toMatchObject({ ok: false, error: 'timeout' });
    });

    /** A provider that accepts at once and then never finishes (or throws in) its bookkeeping. */
    function acceptsThenStalls(name: string, then: 'hang' | 'throw') {
      const signals: AbortSignal[] = [];
      const provider: SmsProvider = {
        name,
        configured: () => true,
        send: (_message, _db, signal, onAccepted) => {
          if (signal) signals.push(signal);
          onAccepted?.({ ok: true, status: 200, requestId: `${name}-1` });
          return then === 'hang' ? new Promise(() => {}) : Promise.reject(new Error('insert blew up'));
        },
      };
      return Object.assign(provider, { signals });
    }

    it('keeps a send the provider accepted when its bookkeeping outlasts the limit: no next provider', async () => {
      const a = acceptsThenStalls('a', 'hang');
      const b = fakeProvider('b');
      const sent = sendSms(MESSAGE, { chain: [a, b], sendTimeoutMs: 50 });
      await vi.advanceTimersByTimeAsync(50);
      const res = await sent;
      expect(res).toMatchObject({ ok: true, provider: 'a', requestId: 'a-1' });
      expect(b.calls).toEqual([]);
      expect(a.signals[0].aborted).toBe(false);
      expect(res.attempts).toEqual([{ provider: 'a', ok: true, status: 200, requestId: 'a-1' }]);
    });

    it('keeps a send the provider accepted when its bookkeeping then throws', async () => {
      const a = acceptsThenStalls('a', 'throw');
      const b = fakeProvider('b');
      const res = await sendSms(MESSAGE, { chain: [a, b], sendTimeoutMs: 50 });
      expect(res).toMatchObject({ ok: true, provider: 'a', requestId: 'a-1' });
      expect(b.calls).toEqual([]);
    });

    it('gives a provider that answers in time a signal that is not aborted', async () => {
      let got: AbortSignal | undefined;
      const a: SmsProvider = {
        name: 'a',
        configured: () => true,
        send: async (_m, _db, signal) => {
          got = signal;
          return { ok: true, status: 200, requestId: 'a-1' };
        },
      };
      await sendSms(MESSAGE, { chain: [a] });
      await vi.advanceTimersByTimeAsync(PROVIDER_SEND_TIMEOUT_MS);
      expect(got?.aborted).toBe(false);
    });
  });

  it('reads the table once from db when it gets no chain or routes', async () => {
    const db = fakeDb({ data: { value: { default: ['b', 'a'] } } });
    const a = fakeProvider('a');
    const b = fakeProvider('b', [{ ok: false, status: 400 }]);
    const res = await sendSms(MESSAGE, { db: db as never, providers: { a, b } });
    expect(db.reads).toEqual(['platform_config', 'platform_config', 'platform_config']);
    expect(res.provider).toBe('a');
    expect(b.calls).toHaveLength(1);
  });

  it('uses routes it is given without reading the table', async () => {
    const db = fakeDb({ data: { value: { default: ['b'] } } });
    const a = fakeProvider('a');
    const res = await sendSms(MESSAGE, { db: db as never, routes: { default: ['a'] }, providers: { a } });
    expect(db.reads).toEqual([]);
    expect(res.provider).toBe('a');
  });
});

describe('smsChainFor', () => {
  it('maps the names of the chain to registered providers, in order', async () => {
    const a = fakeProvider('a');
    const b = fakeProvider('b');
    const chain = await smsChainFor('+5363555012', { routes: { '+536': ['b', 'a'] }, providers: { a, b } });
    expect(chain.map((p) => p.name)).toEqual(['b', 'a']);
  });

  it('knows Digits Cloud in the real registry', async () => {
    expect(Object.keys(SMS_PROVIDERS)).toEqual(['d7', 'digits']);
    const chain = await smsChainFor('+5363555012', { routes: { default: ['d7', 'digits'], '+536': ['digits', 'd7'] } });
    expect(chain).toEqual([digitsProvider, d7Provider]);
    expect(await smsChainFor('+5355512345', { routes: { default: ['d7', 'digits'], '+536': ['digits', 'd7'] } })).toEqual([
      d7Provider,
      digitsProvider,
    ]);
  });

  it('is D7 alone with the real registry and no table', async () => {
    const chain = await smsChainFor('+5363555012', { routes: null });
    expect(chain).toEqual([d7Provider]);
  });

  // TG-152: the order of a resend.
  describe('with the provider of the last SMS (lastProvider)', () => {
    const order = async (phone: string, lastProvider: string, rows: Record<string, unknown> = {}) => {
      const db = fakeDbByKey({ sms_routes: { data: { value: { default: ['digits', 'd7'], '+536': ['digits', 'd7'] } } }, ...rows });
      return (await smsChainFor(phone, { db: db as never, lastProvider })).map((p) => p.name);
    };

    it('tries it after the others, and never drops it', async () => {
      expect(await order('+5355512345', 'digits')).toEqual(['d7', 'digits']);
      expect(await order('+5355512345', 'd7')).toEqual(['digits', 'd7']);
    });

    it('does not move a +536 number to D7', async () => {
      expect(await order('+5363555012', 'digits')).toEqual(['digits', 'd7']);
    });

    it('keeps an empty D7 last, whoever sent before', async () => {
      const empty = { sms_balance_status: { data: { value: 'empty' } }, sms_balance_at: { data: { value: new Date().toISOString() } } };
      expect(await order('+5355512345', 'digits', empty)).toEqual(['digits', 'd7']);
    });

    it('changes nothing with a provider that is not in the list', async () => {
      expect(await order('+5355512345', 'twilio')).toEqual(['digits', 'd7']);
    });
  });
});

describe('d7Provider', () => {
  beforeEach(() => {
    d7.sendSmsViaD7.mockReset();
    d7.sendSmsViaD7.mockResolvedValue({ ok: true, status: 200, requestId: 'req-1' });
  });

  it('passes the phone, the text and the options D7 took before', async () => {
    const db = {} as never;
    await d7Provider.send({ phone: '+5355512345', body: 'hola', eventType: 'fleet_invite' }, db);
    expect(d7.sendSmsViaD7).toHaveBeenCalledWith('+5355512345', 'hola', { tracker: db, eventType: 'fleet_invite' });
  });

  it('passes the data coding only when the caller chose one', async () => {
    await d7Provider.send({ phone: '+5355512345', body: 'hola', dataCoding: 'text' });
    expect(d7.sendSmsViaD7.mock.calls[0][2]).toEqual({ tracker: undefined, eventType: undefined, dataCoding: 'text' });
    await d7Provider.send({ phone: '+5355512345', body: 'hola' });
    expect(Object.keys(d7.sendSmsViaD7.mock.calls[1][2])).not.toContain('dataCoding');
  });

  it('is configured when D7_API_TOKEN is set', () => {
    delete env.D7_API_TOKEN;
    expect(d7Provider.configured()).toBe(false);
    env.D7_API_TOKEN = 'd7-test';
    expect(d7Provider.configured()).toBe(true);
  });
});

describe('d7Provider and the time limit', () => {
  it('passes the signal to D7 when it gets one', async () => {
    d7.sendSmsViaD7.mockReset();
    d7.sendSmsViaD7.mockResolvedValue({ ok: true, status: 200, requestId: 'req-1' });
    const signal = new AbortController().signal;
    await d7Provider.send({ phone: '+5355512345', body: 'hola' }, undefined, signal);
    expect(d7.sendSmsViaD7.mock.calls[0][2]).toEqual({ tracker: undefined, eventType: undefined, signal });
  });
});

describe('digitsProvider', () => {
  beforeEach(() => {
    digits.sendSmsViaDigits.mockReset();
    digits.sendSmsViaDigits.mockResolvedValue({ ok: true, status: 200, requestId: 'msg-1' });
  });

  it('passes the phone, the text, OUR code, the event, the tracker and the signal', async () => {
    const db = {} as never;
    const signal = new AbortController().signal;
    const res = await digitsProvider.send(MESSAGE, db, signal);
    expect(res).toEqual({ ok: true, status: 200, requestId: 'msg-1' });
    expect(digits.sendSmsViaDigits).toHaveBeenCalledWith(
      { phone: MESSAGE.phone, body: MESSAGE.body, code: '482915', eventType: 'otp' },
      { tracker: db, signal },
    );
  });

  it('is configured when _shared/digits.ts says so', () => {
    digits.digitsConfigured.mockReturnValueOnce(true);
    expect(digitsProvider.configured()).toBe(true);
    expect(digitsProvider.configured()).toBe(false);
  });

  // 2026-12-06 12:08 UTC: the first Digits send after the deploy took more than 10 s to be accepted.
  it('gets 20 s to accept (DIGITS_SEND_TIMEOUT_MS); D7 keeps the default limit', () => {
    expect(DIGITS_SEND_TIMEOUT_MS).toBe(20_000);
    expect(digitsProvider.sendTimeoutMs).toBe(DIGITS_SEND_TIMEOUT_MS);
    expect(d7Provider.sendTimeoutMs).toBeUndefined();
  });
});

describe('demoteProvider', () => {
  it('moves the provider to the end of every list that has another one', () => {
    expect(demoteProvider({ default: ['d7', 'digits'], '+536': ['digits', 'd7'], '+1': ['d7'] }, 'd7')).toEqual({
      default: ['digits', 'd7'],
      '+536': ['digits', 'd7'],
      '+1': ['d7'],
    });
  });

  it('leaves lists without it alone and does not change the input', () => {
    const routes = { default: ['d7', 'digits'], '+52': ['digits'] };
    expect(demoteProvider(routes, 'd7')).toEqual({ default: ['digits', 'd7'], '+52': ['digits'] });
    expect(routes.default).toEqual(['d7', 'digits']);
  });
});

describe('only sms.ts talks to D7', () => {
  const functionsDir = join(dirname(fileURLToPath(import.meta.url)), '..');
  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name);
      if (e.isDirectory()) return sources(path);
      return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [path] : [];
    });

  // Every relative specifier: `from '…'` (imports, type imports, re-exports), `import('…')` and `import '…'`.
  const SPECIFIER_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]+)\1/g;

  /** Whether `source`, the file `fileRel` (relative to supabase/functions), reaches D7's sender. */
  const talksToD7 = (source: string, fileRel: string): boolean => {
    for (const match of source.matchAll(SPECIFIER_RE)) {
      if (posix.normalize(posix.join(posix.dirname(fileRel), match[2])) === '_shared/d7.ts') return true;
    }
    return source.includes('api.d7networks.com/messages/v1/send');
  };

  it.each([
    ['a named import', 'x/index.ts', "import { sendSmsViaD7 } from '../_shared/d7.ts';", true],
    ['a type-only import', 'x/index.ts', "import type { D7SendResult } from '../_shared/d7.ts';", true],
    ['a dynamic import', 'x/index.ts', "const d7 = await import('../_shared/d7.ts');", true],
    ['an import for its side effects', 'x/index.ts', "import '../_shared/d7.ts';", true],
    ['a re-export', 'x/index.ts', "export { sendSmsViaD7 } from '../_shared/d7.ts';", true],
    ['an import from a nested folder', '_shared/competitors/a.ts', "import { sendSmsViaD7 } from '../d7.ts';", true],
    ['a raw call to the send URL', 'x/index.ts', "await fetch('https://api.d7networks.com/messages/v1/send', {});", true],
    ['the balance helper', 'x/index.ts', "import { fetchD7Balance } from '../_shared/d7-balance.ts';", false],
    ['the sender of this file', 'x/index.ts', "import { sendSms } from '../_shared/sms.ts';", false],
  ])('sees %s', (_label, fileRel, source, expected) => {
    expect(talksToD7(source, fileRel)).toBe(expected);
  });

  it('no function reaches _shared/d7.ts or the D7 send URL but _shared/sms.ts', () => {
    const importers = sources(functionsDir)
      .map((file) => relative(functionsDir, file).replaceAll('\\', '/'))
      .filter((fileRel) => fileRel !== '_shared/d7.ts' && talksToD7(readFileSync(join(functionsDir, fileRel), 'utf8'), fileRel));
    expect(importers).toEqual(['_shared/sms.ts']);
  });
});

describe('only sms.ts talks to Digits Cloud', () => {
  const functionsDir = join(dirname(fileURLToPath(import.meta.url)), '..');
  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name);
      if (e.isDirectory()) return sources(path);
      return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [path] : [];
    });
  const SPECIFIER_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]+)\1/g;

  /**
   * Whether `source`, the file `fileRel` (relative to supabase/functions), reaches Digits' sender:
   * an import of digits.ts, or one of the send endpoints (/api/Otp/… and /api/Message/…). As with
   * D7's send URL, the host alone is allowed: digits-balance.ts reads /api/Account/Balance for
   * check-digits-balance and sends nothing.
   */
  const talksToDigits = (source: string, fileRel: string): boolean => {
    for (const match of source.matchAll(SPECIFIER_RE)) {
      if (posix.normalize(posix.join(posix.dirname(fileRel), match[2])) === '_shared/digits.ts') return true;
    }
    return /\/api\/(?:Otp|Message)\//.test(source);
  };

  it.each([
    ['a named import', 'x/index.ts', "import { sendSmsViaDigits } from '../_shared/digits.ts';", true],
    ['a dynamic import', 'x/index.ts', "const d = await import('../_shared/digits.ts');", true],
    ['a raw call to the code endpoint', 'x/index.ts', "await fetch('https://api.totp.digits-cloud.com/api/Otp/Send', {});", true],
    ['a raw call to the free-text endpoint', 'x/index.ts', "await fetch(`${base}/api/Message/Send`, {});", true],
    ['a raw call to the template endpoint', 'x/index.ts', "await fetch('https://api.totp.digits-cloud.com/api/Message/SendTemplate');", true],
    ['the balance helper', 'x/index.ts', "import { fetchDigitsBalance } from '../_shared/digits-balance.ts';", false],
    ['a call to the balance endpoint', 'x/index.ts', "await fetch('https://api.totp.digits-cloud.com/api/Account/Balance');", false],
    ['the signer', '_shared/digits-balance.ts', "import { digitsSignature } from './digits-auth.ts';", false],
    ['the sender of this file', 'x/index.ts', "import { sendSms } from '../_shared/sms.ts';", false],
  ])('sees %s', (_label, fileRel, source, expected) => {
    expect(talksToDigits(source, fileRel)).toBe(expected);
  });

  it('no function reaches _shared/digits.ts or the Digits send endpoints but _shared/sms.ts', () => {
    const importers = sources(functionsDir)
      .map((file) => relative(functionsDir, file).replaceAll('\\', '/'))
      .filter((fileRel) => fileRel !== '_shared/digits.ts' && talksToDigits(readFileSync(join(functionsDir, fileRel), 'utf8'), fileRel));
    expect(importers).toEqual(['_shared/sms.ts']);
  });

  // The signer is the other way to Digits: with it, a send path built from parts would pass the
  // check above. The sender and the balance reader sign, and process-digits-dlr checks what Digits signed.
  const importsSigner = (source: string, fileRel: string): boolean =>
    [...source.matchAll(SPECIFIER_RE)].some(
      (match) => posix.normalize(posix.join(posix.dirname(fileRel), match[2])) === '_shared/digits-auth.ts',
    );

  it.each([
    ['the signer from a function', 'x/index.ts', "import { digitsSignature } from '../_shared/digits-auth.ts';", true],
    ['the signer from _shared', '_shared/other.ts', "import { digitsSignature } from './digits-auth.ts';", true],
    ['the re-export of digits.ts', 'x/index.ts', "import { digitsSignature } from '../_shared/digits.ts';", false],
  ])('sees an import of the signer: %s', (_label, fileRel, source, expected) => {
    expect(importsSigner(source, fileRel)).toBe(expected);
  });

  it('only the sender, the balance reader and the receipts import the Digits signer', () => {
    const importers = sources(functionsDir)
      .map((file) => relative(functionsDir, file).replaceAll('\\', '/'))
      .filter((fileRel) => importsSigner(readFileSync(join(functionsDir, fileRel), 'utf8'), fileRel))
      .sort();
    expect(importers).toEqual(['_shared/digits-balance.ts', '_shared/digits.ts', 'process-digits-dlr/index.ts']);
  });
});
