import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// TG-152 release A: planResend and the automatic recovery after a D7 failure receipt. Replaced:
// Deno (its env), the two adapters (sms.ts imports them; fake providers are passed instead), the
// rate limiter (an in-memory counter that can say 'memory') and the service client.
vi.mock('./d7.ts', () => ({ sendSmsViaD7: vi.fn() }));
vi.mock('./digits.ts', () => ({ sendSmsViaDigits: vi.fn(), digitsConfigured: vi.fn(() => true) }));
const limiter = vi.hoisted(() => ({
  counts: new Map<string, number>(),
  full: [] as string[],
  source: 'db' as 'db' | 'memory',
  refunds: [] as Array<[string, number, string | undefined]>,
}));
vi.mock('./rate-limiter.ts', () => ({
  rateLimit: async (key: string, max: number) => {
    const n = (limiter.counts.get(key) ?? 0) + 1;
    limiter.counts.set(key, n);
    return { allowed: n <= max && !limiter.full.some((p) => key.startsWith(p)), remaining: 0, retryAfterMs: 0, source: limiter.source };
  },
  refundRateLimit: async (key: string, windowMs: number, source?: string) => {
    limiter.refunds.push([key, windowMs, source]);
    limiter.counts.set(key, Math.max(0, (limiter.counts.get(key) ?? 0) - 1));
  },
}));

import { planResend, recoverAfterD7Failure } from './sms-otp-resend.ts';
import type { SmsProvider, SmsProviderResult, SmsRoutingState, SmsTrack } from './sms.ts';

const env: Record<string, string> = {};
beforeEach(() => {
  vi.stubGlobal('Deno', { env: { get: (n: string) => env[n] } });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  limiter.counts.clear();
  limiter.full.length = 0;
  limiter.source = 'db';
  limiter.refunds.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const k of Object.keys(env)) delete env[k];
});

function provider(name: string, results: Array<Partial<SmsProviderResult>> = [], configured = true) {
  const sent: Array<{ phone: string; code?: string; track?: SmsTrack }> = [];
  const p: SmsProvider = {
    name,
    configured: () => configured,
    send: async (m, _db, _s, _a, track) => {
      sent.push({ phone: m.phone, code: m.code, track });
      return { ok: false, status: 0, ...(results.shift() ?? { ok: true, status: 200, requestId: `${name}-2` }) };
    },
  };
  return Object.assign(p, { sent });
}
const state = (o: Partial<SmsRoutingState> = {}): SmsRoutingState => ({
  routes: { default: ['d7', 'digits'], '+536': ['digits', 'd7'] }, routesRead: true, d7Empty: false, digitsEmpty: false, ...o,
});
const A = '+5363555012';
const B = '+5358880142';

describe('planResend', () => {
  const reg = () => ({ d7: provider('d7'), digits: provider('digits') });

  it('+536: Digits alone, even with D7 in a narrower route, a failed route read, or D7 with credit', () => {
    const r = reg();
    for (const s of [state(), state({ routes: null, routesRead: false }), state({ routes: { default: ['d7', 'digits'], '+5363': ['digits', 'd7'] } })]) {
      const plan = planResend(A, s, [{ provider: 'digits', status: 'sent', sent_at: 'x' }], r);
      expect(plan).toEqual({ kind: 'send', chain: [r.digits] });
    }
  });

  it('+536: unavailable with no Digits credentials, a fresh empty Digits balance, or a route that names no Digits', () => {
    expect(planResend(A, state(), null, { d7: provider('d7'), digits: provider('digits', [], false) }).kind).toBe('unavailable');
    expect(planResend(A, state({ digitsEmpty: true }), null, reg()).kind).toBe('unavailable');
    expect(planResend(A, state({ routes: { default: ['d7'] } }), null, reg()).kind).toBe('unavailable');
  });

  it('others: the provider that did not carry the last accepted attempt goes first, two at most', () => {
    const r = reg();
    const afterD7 = planResend(B, state(), [{ provider: 'd7', status: 'sent', sent_at: '2026-12-18T12:08:00Z' }], r);
    expect(afterD7).toEqual({ kind: 'send', chain: [r.digits, r.d7] });
    const afterDigits = planResend(B, state(), [{ provider: 'digits', status: 'sent', sent_at: '2026-12-18T12:08:00Z' }], r);
    expect(afterDigits).toEqual({ kind: 'send', chain: [r.d7, r.digits] });
    expect(planResend(B, state(), null, r)).toEqual({ kind: 'send', chain: [r.d7, r.digits] });
  });

  it('skips a fresh empty D7, a D7 with an insufficient_credit receipt for the code, a fresh empty Digits and Digits abroad', () => {
    const r = reg();
    const g1 = [{ provider: 'digits', status: 'sent', sent_at: 'x' }];
    expect(planResend(B, state({ d7Empty: true }), g1, r)).toEqual({ kind: 'send', chain: [r.digits] });
    expect(planResend(B, state(), [{ provider: 'd7', status: 'insufficient_credit', sent_at: 'x' }], r)).toEqual({ kind: 'send', chain: [r.digits] });
    expect(planResend(B, state({ digitsEmpty: true }), null, r)).toEqual({ kind: 'send', chain: [r.d7] });
    expect(planResend('+447700900123', state(), null, r)).toEqual({ kind: 'send', chain: [r.d7] });
  });

  it('with nothing viable, the first configured provider of the route; with none configured, not_configured', () => {
    const r = reg();
    expect(planResend(B, state({ d7Empty: true, digitsEmpty: true }), null, r)).toEqual({ kind: 'send', chain: [r.d7] });
    expect(planResend(B, state(), null, { d7: provider('d7', [], false), digits: provider('digits', [], false) }).kind).toBe('not_configured');
  });
});

// ── The service client: platform_config, otp_codes and the 00786 claim functions. ──
type Row = Record<string, unknown>;
function fakeDb(o: {
  config?: Record<string, unknown>;
  code?: Row | null;
  claim?: (args: Row) => Row | null;
  /** The account holding the number (lookup_auth_user_by_contact); 'throw' makes the lookup fail. */
  owner?: { confirmed: boolean } | 'throw';
} = {}) {
  const rpcs: Array<[string, Row]> = [];
  const config = { sms_routes: { default: ['d7', 'digits'], '+536': ['digits', 'd7'] }, sms_otp_d7_recovery: true, ...o.config };
  const code = o.code === undefined ? { id: 'O', phone: B, last_dispatch_at: null } : o.code;
  const db = {
    rpcs,
    from: (table: string) => {
      let key = '';
      const q = {
        select: () => q,
        eq: (_c: string, v: string) => { key = v; return q; },
        abortSignal: () => q,
        maybeSingle: async () => {
          if (table === 'platform_config') {
            const value = (config as Record<string, unknown>)[key];
            return { data: value === undefined ? null : { value }, error: null };
          }
          if (table === 'otp_codes') return { data: code, error: null };
          return { data: null, error: null };
        },
      };
      return q;
    },
    auth: {
      admin: {
        getUserById: async () => ({
          data: { user: o.owner && o.owner !== 'throw' && o.owner.confirmed ? { phone_confirmed_at: '2026-12-01T00:00:00Z' } : { phone_confirmed_at: null } },
        }),
      },
    },
    rpc: async (name: string, args: Row) => {
      rpcs.push([name, args]);
      if (name === 'lookup_auth_user_by_contact') {
        if (o.owner === 'throw') throw new Error('lookup down');
        return { data: o.owner ? 'owner-1' : null, error: null };
      }
      if (name === 'sms_otp_claim_repeat') {
        const answer = o.claim ? o.claim(args) : args.p_check_only ? { status: 'eligible' } : {
          status: 'claimed', code: '004219', phone: B, claimed_at: 'C', previous_expires_at: 'E', previous_dispatch_at: null,
        };
        return { data: answer, error: null };
      }
      if (name === 'sms_otp_finish_repeat') return { data: { status: 'recorded' }, error: null };
      return { data: null, error: { code: 'PGRST202' } };
    },
  };
  return db;
}
const claims = (db: ReturnType<typeof fakeDb>) => db.rpcs.filter(([n, a]) => n === 'sms_otp_claim_repeat' && !a.p_check_only);
const failure = { requestId: 'd1', otpId: 'O', status: 'insufficient_credit' };

describe('recoverAfterD7Failure', () => {
  it('B, insufficient_credit, switch on: one Digits send of 004219 linked as auto_repeat, no D7', async () => {
    const d7 = provider('d7');
    const digits = provider('digits');
    const db = fakeDb();
    expect(await recoverAfterD7Failure(db as never, failure, { providers: { d7, digits } })).toBe('recovered');
    expect(digits.sent).toEqual([{ phone: B, code: '004219', track: { otpId: 'O', attemptKind: 'auto_repeat' } }]);
    expect(d7.sent).toEqual([]);
    expect(claims(db)).toHaveLength(1);
    expect(claims(db)[0][1]).toMatchObject({ p_reason: 'd7_failure', p_target: 'digits', p_failed_request_id: 'd1',
      p_failure_statuses: ['insufficient_credit'], p_ttl_seconds: 600 });
    // Phone and day budgets charged once, never the webhook IP or the user lock.
    expect([...limiter.counts.keys()].sort()).toEqual([`otp-send-day:${B}`, `send-sms-otp:phone:${B}`]);
  });

  it('switch off: nothing read past the switches, nothing sent', async () => {
    const digits = provider('digits');
    const db = fakeDb({ config: { sms_otp_d7_recovery: false } });
    expect(await recoverAfterD7Failure(db as never, failure, { providers: { d7: provider('d7'), digits } })).toBe('switched_off');
    expect(db.rpcs).toEqual([]);
    expect(digits.sent).toEqual([]);
  });

  it('un_delivered needs the all-failures switch; spam_content never recovers', async () => {
    const digits = provider('digits');
    expect(await recoverAfterD7Failure(fakeDb() as never, { ...failure, status: 'un_delivered' }, { providers: { digits } })).toBe('switched_off');
    expect(await recoverAfterD7Failure(fakeDb({ config: { sms_otp_d7_recovery_all_failures: true } }) as never,
      { ...failure, status: 'un_delivered' }, { providers: { digits } })).toBe('recovered');
    expect(await recoverAfterD7Failure(fakeDb({ config: { sms_otp_d7_recovery_all_failures: true } }) as never,
      { ...failure, status: 'spam_content' }, { providers: { digits } })).toBe('not_recoverable');
  });

  it('R1: a fresh empty Digits balance: zero sends, claim unspent, no budget charged; 2 h + 1 s old: one send', async () => {
    const digits = provider('digits');
    const fresh = fakeDb({ config: { sms_digits_balance_status: 'empty', sms_digits_balance_at: new Date(Date.now() - 8 * 60_000).toISOString() } });
    expect(await recoverAfterD7Failure(fresh as never, failure, { providers: { digits } })).toBe('digits_empty');
    expect(fresh.rpcs).toEqual([]);
    expect(limiter.counts.size).toBe(0);
    const old = fakeDb({ config: { sms_digits_balance_status: 'empty', sms_digits_balance_at: new Date(Date.now() - 2 * 3_600_000 - 1000).toISOString() } });
    expect(await recoverAfterD7Failure(old as never, failure, { providers: { digits } })).toBe('recovered');
    expect(digits.sent).toHaveLength(1);
  });

  it('R3: the demo number never claims', async () => {
    env.DEMO_PHONE = '+5355550100';
    env.DEMO_OTP_CODE = '482915';
    const digits = provider('digits');
    const db = fakeDb({ code: { id: 'O', phone: '+5355550100' } });
    expect(await recoverAfterD7Failure(db as never, failure, { providers: { digits } })).toBe('demo');
    expect(db.rpcs).toEqual([]);
    expect(digits.sent).toEqual([]);
  });

  it.each([['verified'], ['expired'], ['spent'], ['delivered'], ['not_linked'], ['attempts'], ['paused'], ['superseded']])(
    'a check-only answer of %s: no budget, no claim, no send', async (status) => {
      const digits = provider('digits');
      const db = fakeDb({ claim: () => ({ status }) });
      expect(await recoverAfterD7Failure(db as never, failure, { providers: { digits } })).toBe(status);
      expect(claims(db)).toEqual([]);
      expect(limiter.counts.size).toBe(0);
      expect(digits.sent).toEqual([]);
    });

  it('a claim lost after the check gives the budgets back and sends nothing', async () => {
    const digits = provider('digits');
    const db = fakeDb({ claim: (a) => (a.p_check_only ? { status: 'eligible' } : { status: 'spent' }) });
    expect(await recoverAfterD7Failure(db as never, failure, { providers: { digits } })).toBe('spent');
    expect(digits.sent).toEqual([]);
    expect(limiter.refunds.map(([k]) => k).sort()).toEqual([`otp-send-day:${B}`, `send-sms-otp:phone:${B}`]);
  });

  it('a capped phone budget, or a limiter that fell back to memory: no send, every token back', async () => {
    const digits = provider('digits');
    limiter.full.push('send-sms-otp:phone:');
    expect(await recoverAfterD7Failure(fakeDb() as never, failure, { providers: { digits } })).toBe('budget');
    limiter.full.length = 0;
    limiter.source = 'memory';
    expect(await recoverAfterD7Failure(fakeDb() as never, failure, { providers: { digits } })).toBe('budget_uncertain');
    expect(digits.sent).toEqual([]);
    expect([...limiter.counts.values()].every((n) => n === 0)).toBe(true);
  });

  it('a foreign number also charges the shared foreign budget', async () => {
    const digits = provider('digits');
    await recoverAfterD7Failure(fakeDb({ code: { id: 'O', phone: '+12025550199' } }) as never, failure, { providers: { digits } });
    expect(limiter.counts.get('send-sms-otp:foreign:global')).toBe(1);
  });

  it('cross-review R4: with the foreign budget full, a confirmed owner stays eligible; unconfirmed or a failed lookup stays blocked', async () => {
    const foreign = { id: 'O', phone: '+12025550199' };
    limiter.full.push('send-sms-otp:foreign:');
    const digits = provider('digits');
    const confirmed = fakeDb({ code: foreign, owner: { confirmed: true } });
    expect(await recoverAfterD7Failure(confirmed as never, failure, { providers: { digits } })).toBe('recovered');
    expect(digits.sent).toHaveLength(1);
    expect(limiter.counts.get('send-sms-otp:foreign:global') ?? 0).toBe(0);
    for (const owner of [{ confirmed: false }, undefined, 'throw' as const]) {
      const db = fakeDb({ code: foreign, ...(owner ? { owner } : {}) });
      expect(await recoverAfterD7Failure(db as never, failure, { providers: { digits } })).toBe('budget');
      expect(claims(db)).toHaveLength(0);
    }
    expect(digits.sent).toHaveLength(1);
  });

  it('an unreadable route, Digits not in the route, or no Digits credentials: no automatic send', async () => {
    const digits = provider('digits');
    const unreadable = fakeDb({ config: { sms_routes: undefined } });
    unreadable.from = ((orig) => (t: string) => {
      const q = orig(t);
      if (t === 'platform_config') {
        const m = q.maybeSingle;
        q.maybeSingle = async () => {
          const r = await m();
          return r.data === null ? { data: null, error: { message: 'boom' } } : r;
        };
      }
      return q;
    })(unreadable.from);
    expect(await recoverAfterD7Failure(unreadable as never, failure, { providers: { digits } })).toBe('route_unreadable');
    expect(await recoverAfterD7Failure(fakeDb({ config: { sms_routes: { default: ['d7'] } } }) as never, failure, { providers: { digits } })).toBe('not_in_route');
    expect(await recoverAfterD7Failure(fakeDb() as never, failure, { providers: { digits: provider('digits', [], false) } })).toBe('digits_unavailable');
    expect(digits.sent).toEqual([]);
  });

  it('a Digits refusal after the claim restores the expiry through finish and gives the budgets back; a timeout keeps them spent', async () => {
    const refused = fakeDb();
    await recoverAfterD7Failure(refused as never, failure, { providers: { digits: provider('digits', [{ ok: false, status: 400 }]) } });
    expect(refused.rpcs.find(([n]) => n === 'sms_otp_finish_repeat')?.[1]).toMatchObject({ p_outcome: 'rejected', p_previous_expires_at: 'E' });
    expect(limiter.refunds).toHaveLength(2);
    limiter.refunds.length = 0;
    const timedOut = fakeDb();
    await recoverAfterD7Failure(timedOut as never, failure, { providers: { digits: provider('digits', [{ ok: false, status: 0, error: 'timeout' }]) } });
    expect(timedOut.rpcs.find(([n]) => n === 'sms_otp_finish_repeat')?.[1]).toMatchObject({ p_outcome: 'ambiguous' });
    expect(limiter.refunds).toEqual([]);
  });
});
