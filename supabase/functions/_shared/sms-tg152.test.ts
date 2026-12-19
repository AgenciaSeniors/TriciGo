import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  digitsServes,
  isDefiniteRefusal,
  loadSmsRoutingState,
  sendSms,
  type SmsMessage,
  type SmsProvider,
  type SmsProviderResult,
  type SmsTrack,
} from './sms.ts';
import { recordSmsSend } from './sms-receipts.ts';

// TG-152 release A: what sms.ts and sms-receipts.ts add for login codes. Replaced: Deno (its env)
// and the two adapters (sms.ts imports them; these tests use fake providers).
vi.mock('./d7.ts', () => ({ sendSmsViaD7: vi.fn() }));
vi.mock('./digits.ts', () => ({ sendSmsViaDigits: vi.fn(), digitsConfigured: vi.fn(() => false) }));

beforeEach(() => {
  vi.stubGlobal('Deno', { env: { get: () => undefined } });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const MESSAGE: SmsMessage = { phone: '+5358880142', body: 'Tu código TriciGo es 004219.', code: '004219', eventType: 'otp' };

function fakeProvider(name: string, results: Array<Partial<SmsProviderResult>> = []) {
  const tracks: Array<SmsTrack | undefined> = [];
  const provider: SmsProvider = {
    name,
    configured: () => true,
    send: async (_m, _db, _signal, _onAccepted, track) => {
      tracks.push(track);
      return { ok: false, status: 0, ...(results.shift() ?? { ok: true, status: 200, requestId: `${name}-1` }) };
    },
  };
  return Object.assign(provider, { tracks });
}

describe('sendSms advance (R4, R5)', () => {
  it('asks before the second provider and stops when the answer is no: one adapter call', async () => {
    const a = fakeProvider('d7', [{ ok: false, status: 0, error: 'timeout' }]);
    const b = fakeProvider('digits');
    const advance = vi.fn(async () => false);
    const res = await sendSms(MESSAGE, { chain: [a, b], advance });
    expect(res.ok).toBe(false);
    expect(advance).toHaveBeenCalledTimes(1);
    expect(advance.mock.calls[0][1]).toBe(b);
    expect(b.tracks).toHaveLength(0);
  });

  it('moves on when the answer is yes', async () => {
    const a = fakeProvider('d7', [{ ok: false, status: 400 }]);
    const b = fakeProvider('digits');
    const res = await sendSms(MESSAGE, { chain: [a, b], advance: async () => true });
    expect(res).toMatchObject({ ok: true, provider: 'digits' });
  });

  it('treats a throwing advance check as no', async () => {
    const a = fakeProvider('d7', [{ ok: false, status: 400 }]);
    const b = fakeProvider('digits');
    const res = await sendSms(MESSAGE, { chain: [a, b], advance: async () => { throw new Error('db down'); } });
    expect(res.ok).toBe(false);
    expect(b.tracks).toHaveLength(0);
  });

  it('without advance moves on as before', async () => {
    const a = fakeProvider('d7', [{ ok: false, status: 0, error: 'timeout' }]);
    const b = fakeProvider('digits');
    expect((await sendSms(MESSAGE, { chain: [a, b] })).provider).toBe('digits');
  });
});

describe('sendSms tracking', () => {
  it('passes the code id and the kind of each attempt to the adapter, the last kind repeating', async () => {
    const a = fakeProvider('d7', [{ ok: false, status: 400 }]);
    const b = fakeProvider('digits');
    await sendSms(MESSAGE, { chain: [a, b], tracking: { otpId: 'O', kinds: ['first', 'fallback'] } });
    expect(a.tracks).toEqual([{ otpId: 'O', attemptKind: 'first' }]);
    expect(b.tracks).toEqual([{ otpId: 'O', attemptKind: 'fallback' }]);
  });

  it('passes nothing for an untracked message, and never for a guest acceptance', async () => {
    const a = fakeProvider('d7');
    await sendSms(MESSAGE, { chain: [a] });
    const g = fakeProvider('d7');
    await sendSms({ ...MESSAGE, eventType: 'guest_ride_accepted' }, { chain: [g], tracking: { otpId: 'O', kinds: ['first'] } });
    expect(a.tracks).toEqual([undefined]);
    expect(g.tracks).toEqual([undefined]);
  });
});

describe('isDefiniteRefusal (R4)', () => {
  it.each([
    [{ ok: false, status: 400 }, true],
    [{ ok: false, status: 200 }, true],
    [{ ok: false, status: 0, error: 'digits_not_configured' }, true],
    [{ ok: false, status: 0, error: 'timeout' }, false],
    [{ ok: false, status: 0, error: 'network' }, false],
    [{ ok: false, status: 502 }, false],
    [{ ok: true, status: 200 }, false],
  ])('%j is %s', (attempt, definite) => {
    expect(isDefiniteRefusal(attempt)).toBe(definite);
  });
});

describe('digitsServes', () => {
  it.each([['+5363555012', true], ['+12025550199', true], ['+34612345678', true], ['+59899123456', true], ['+447700900123', false], ['+61412345678', false]])(
    '%s is %s', (phone, served) => expect(digitsServes(phone)).toBe(served));
});

/** platform_config rows by key; 'hang' never answers. */
function configDb(rows: Record<string, unknown | 'hang' | Error>) {
  return {
    from: () => {
      let key = '';
      const q = {
        select: () => q,
        eq: (_c: string, v: string) => { key = v; return q; },
        abortSignal: () => q,
        maybeSingle: () => {
          const row = rows[key];
          if (row === 'hang') return new Promise(() => {});
          if (row instanceof Error) return Promise.resolve({ data: null, error: { message: row.message } });
          return Promise.resolve({ data: row === undefined ? null : { value: row }, error: null });
        },
      };
      return q;
    },
  };
}

describe('loadSmsRoutingState (R1)', () => {
  const fresh = new Date(Date.now() - 8 * 60_000).toISOString();
  const stale = new Date(Date.now() - 2 * 3_600_000 - 1000).toISOString();

  it('knows a fresh empty Digits balance', async () => {
    const s = await loadSmsRoutingState(configDb({
      sms_routes: { default: ['d7', 'digits'] }, sms_digits_balance_status: 'empty', sms_digits_balance_at: fresh,
    }) as never, ['d7', 'digits']);
    expect(s).toEqual({ routes: { default: ['d7', 'digits'] }, routesRead: true, d7Empty: false, digitsEmpty: true });
  });

  it('does not count an empty Digits status read 2 h + 1 s ago, nor a late one', async () => {
    const old = await loadSmsRoutingState(configDb({
      sms_routes: { default: ['d7'] }, sms_digits_balance_status: 'empty', sms_digits_balance_at: stale,
    }) as never, ['d7', 'digits']);
    expect(old.digitsEmpty).toBe(false);
    const late = await loadSmsRoutingState(configDb({
      sms_routes: { default: ['d7'] }, sms_digits_balance_status: 'hang', sms_digits_balance_at: fresh,
    }) as never, ['d7', 'digits'], 50);
    expect(late).toMatchObject({ routesRead: true, digitsEmpty: false });
  });

  it('tells a failed route read apart from a table with no entry', async () => {
    const failed = await loadSmsRoutingState(configDb({ sms_routes: new Error('boom') }) as never, ['d7', 'digits']);
    expect(failed).toEqual({ routes: null, routesRead: false, d7Empty: false, digitsEmpty: false });
    const missing = await loadSmsRoutingState(configDb({}) as never, ['d7', 'digits']);
    expect(missing).toMatchObject({ routes: null, routesRead: true });
  });
});

describe('recordSmsSend', () => {
  const rec = { provider: 'd7' as const, requestId: 'd1', recipient: '+5358880142', originator: 'TriciGo', eventType: 'otp', initial: {} };

  it('records through sms_delivery_record_send with the code id, and returns the merge result', async () => {
    const rpc = vi.fn(async () => ({ data: { result: 'bound', status: 'insufficient_credit' }, error: null }));
    const out = await recordSmsSend({ rpc } as never, { ...rec, track: { otpId: 'O', attemptKind: 'first' } }, 'd7');
    expect(out).toEqual({ result: 'bound', status: 'insufficient_credit' });
    expect(rpc).toHaveBeenCalledWith('sms_delivery_record_send', expect.objectContaining({
      p_provider: 'd7', p_request_id: 'd1', p_otp_id: 'O', p_attempt_kind: 'first',
    }));
  });

  it('falls back to the plain insert before 00786 (PGRST202)', async () => {
    const insert = vi.fn(async () => ({ error: null }));
    const out = await recordSmsSend({
      rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'not found' } }),
      from: () => ({ insert }),
    } as never, rec, 'd7');
    expect(out).toEqual({ result: 'legacy', status: 'sent' });
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it('never throws, and logs a refused record by name without the number', async () => {
    const errors: string[] = [];
    vi.mocked(console.error).mockImplementation((...a: unknown[]) => { errors.push(a.join(' ')); });
    const out = await recordSmsSend({ rpc: async () => ({ data: { result: 'provider_conflict' }, error: null }) } as never, rec, 'd7');
    expect(out.result).toBe('provider_conflict');
    expect(errors.join('\n')).toContain('provider_conflict');
    expect(errors.join('\n')).not.toContain('5358880142');
    expect(await recordSmsSend({ rpc: async () => { throw new Error('x'); } } as never, rec, 'd7')).toEqual({ result: 'failed' });
  });
});
