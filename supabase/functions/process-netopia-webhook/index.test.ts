import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real process-netopia-webhook handler on the paid path. Replaced:
//  - supabase-js (esm.sh): an in-memory payment_intents table and platform_config;
//  - jose (esm.sh): never reached, the IPNs here carry no Verification-token;
//  - the rate limiter (DB-backed): always has room;
//  - fetch: NETOPIA's status re-query answers "paid"; send-push and the receipt
//    function answer 200.
// What it pins: a credit that fails must leave the intent claimable again, and a
// delivery that finds another run holding the intent must be retried, not ACKed.
vi.mock('../_shared/rate-limiter.ts', () => ({
  rateLimit: vi.fn(async () => ({ allowed: true, remaining: 49, retryAfterMs: 0 })),
  rateLimitResponse: vi.fn(() => new Response('{}', { status: 429 })),
}));

vi.mock('https://esm.sh/jose@5.9.6', () => ({
  decodeProtectedHeader: () => {
    throw new Error('jose is not expected in these tests');
  },
  importX509: async () => {
    throw new Error('jose is not expected in these tests');
  },
}));

type Intent = {
  id: string;
  status: string;
  user_id: string;
  amount_cup: number;
  intent_type: string;
  corporate_account_id: string | null;
  payment_provider: string;
  stripe_payment_intent_id: string | null;
  metadata: Record<string, unknown> | null;
  updated_at: string;
  error_message?: string | null;
};

const db = vi.hoisted(() => ({
  intents: new Map<string, Record<string, unknown>>(),
  rpcCalls: [] as { fn: string; args: Record<string, unknown> }[],
  rpcError: null as { message: string } | null,
  rpcCommitsThenFails: false,
  /** What process_recharge_payment / _refund leave in the row (00860), and the error of reading it. */
  rpcWrites: {} as Record<string, unknown>,
  leftError: null as { code: string; message: string } | null,
}));

type Row = Record<string, unknown>;
type Pred = (r: Row) => boolean;

/** The claim filter the handler builds; anything else is a test failure. */
function orPredicate(f: string): Pred {
  const m = /^status\.in\.\(([^)]*)\),and\(status\.eq\.processing,updated_at\.lt\."([^"]+)"\)$/.exec(f);
  if (!m) throw new Error(`unexpected or() filter: ${f}`);
  const statuses = m[1].split(',');
  const cutoff = Date.parse(m[2]);
  return (r) =>
    statuses.includes(String(r.status)) || (r.status === 'processing' && Date.parse(String(r.updated_at)) < cutoff);
}

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => {
  function intentsQuery() {
    const preds: Pred[] = [];
    let patch: Row | null = null;
    let columns = '';
    const rows = () => [...db.intents.values()].filter((r) => preds.every((p) => p(r)));
    const run = () => {
      const hit = rows();
      if (patch) for (const r of hit) Object.assign(r, patch);
      return hit.map((r) => ({ ...r }));
    };
    const q: Record<string, unknown> = {
      select: (wanted = '') => {
        columns = wanted;
        return q;
      },
      update: (values: Row) => {
        patch = values;
        return q;
      },
      eq: (col: string, v: unknown) => {
        preds.push((r) => r[col] === v);
        return q;
      },
      neq: (col: string, v: unknown) => {
        preds.push((r) => r[col] !== v);
        return q;
      },
      in: (col: string, vs: unknown[]) => {
        preds.push((r) => vs.includes(r[col]));
        return q;
      },
      or: (f: string) => {
        preds.push(orPredicate(f));
        return q;
      },
      limit: () => q,
      single: async () => {
        const hit = run();
        return hit.length === 1 ? { data: hit[0], error: null } : { data: null, error: { message: 'not found' } };
      },
      maybeSingle: async () => (db.leftError && /recovers_cup/.test(columns)
        ? { data: null, error: db.leftError } : { data: run()[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
        Promise.resolve({ data: run(), error: null }).then(ok, ko),
    };
    return q;
  }

  function configQuery() {
    const rows = [
      { key: 'netopia_environment', value: 'live' },
      { key: 'netopia_live_signature', value: 'TEST-POS-SIGNATURE' },
    ];
    const q: Record<string, unknown> = {
      select: () => q,
      in: () => q,
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(ok, ko),
    };
    return q;
  }

  return {
    createClient: () => ({
      from: (table: string) => {
        if (table === 'payment_intents') return intentsQuery();
        if (table === 'platform_config') return configQuery();
        throw new Error(`unexpected table ${table}`);
      },
      rpc: async (fn: string, args: Record<string, unknown>) => {
        db.rpcCalls.push({ fn, args });
        if (fn !== 'process_recharge_payment' && fn !== 'process_recharge_refund') throw new Error(`unexpected rpc ${fn}`);
        if (db.rpcError) return { data: null, error: db.rpcError };
        const intent = db.intents.get(String(args.p_payment_intent_id))!;
        intent.status = fn === 'process_recharge_refund' ? 'refunded' : 'completed';
        Object.assign(intent, db.rpcWrites);
        if (db.rpcCommitsThenFails) return { data: null, error: { message: 'connection reset' } };
        return { data: 'txn-1', error: null };
      },
    }),
  };
});

// Fake key material: same shape as a real secret key, not a credential.
const SERVICE_KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SERVICE_KEY }),
  NETOPIA_LIVE_API_KEY: 'test-api-key',
};

const ORDER = '8c1b25c4-9c44-4f05-b2a2-fa261f7611aa';
const NTP = '525385531';
const USER = '00000000-0000-4000-8000-0000000000aa';

const answers = async (input: unknown) => {
  const url = String(input);
  if (url.includes('/operation/status')) {
    return new Response(JSON.stringify({ payment: { status: 3 } }), { status: 200 });
  }
  return new Response('{}', { status: 200 });
};
const net = vi.fn(answers);

let handler: (req: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (h: typeof handler) => {
      handler = h;
    },
  });
  vi.stubGlobal('fetch', net);
  await import('./index.ts');
});

beforeEach(() => {
  db.intents.clear();
  db.rpcCalls = [];
  db.rpcError = null;
  db.rpcCommitsThenFails = false;
  db.rpcWrites = {};
  net.mockClear();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

function seed(status: string, updatedAgoMs = 0): Intent {
  const intent: Intent = {
    id: ORDER,
    status,
    user_id: USER,
    amount_cup: 15400,
    intent_type: 'recharge',
    corporate_account_id: null,
    payment_provider: 'netopia',
    stripe_payment_intent_id: NTP,
    metadata: null,
    updated_at: new Date(Date.now() - updatedAgoMs).toISOString(),
  };
  db.intents.set(ORDER, intent);
  return intent;
}

function paidIpn(payment: Record<string, unknown> = {}): Request {
  return new Request('https://example.supabase.co/functions/v1/process-netopia-webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
    body: JSON.stringify({
      order: { orderID: ORDER },
      payment: { ntpID: NTP, status: 3, amount: 20.6, currency: 'USD', ...payment },
    }),
  });
}

const credits = () => db.rpcCalls.filter((c) => c.fn === 'process_recharge_payment').length;

describe('process-netopia-webhook paid path', () => {
  it('credits a pending intent once', async () => {
    seed('pending');
    const res = await handler(paidIpn());
    expect(res.status).toBe(200);
    expect(credits()).toBe(1);
    expect(db.intents.get(ORDER)!.status).toBe('completed');
  });

  it('credits a payment NETOPIA had said was closed, and says so loudly', async () => {
    Object.assign(seed('failed'), { provider_closed_at: '2026-12-10T00:00:00Z' });
    expect((await handler(paidIpn())).status).toBe(200);
    expect(credits()).toBe(1);
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('CRITICAL: intent');
  });

  it('stores the card of the notice, and a notice without it keeps the stored card', async () => {
    seed('pending');
    await handler(paidIpn({ instrument: { panMasked: '9****1234', issuer: 'VISA' } }));
    expect(db.intents.get(ORDER)).toMatchObject({ card_brand: 'VISA', card_last4: '1234' });

    // check-netopia-payment's notice when NETOPIA's status had no card, after a credit that failed.
    Object.assign(db.intents.get(ORDER)!, { status: 'pending' });
    expect((await handler(paidIpn())).status).toBe(200);
    expect(db.intents.get(ORDER)).toMatchObject({ card_brand: 'VISA', card_last4: '1234' });
  });

  it('acknowledges a completed intent without crediting it again', async () => {
    seed('completed');
    const res = await handler(paidIpn());
    expect(res.status).toBe(200);
    expect(credits()).toBe(0);
  });

  it('releases the intent when the credit fails, so the retry can credit it', async () => {
    seed('pending');
    db.rpcError = { message: 'canceling statement due to statement timeout' };
    const first = await handler(paidIpn());
    expect(first.status).toBe(500);
    expect(db.intents.get(ORDER)!.status).toBe('pending');
    expect(db.intents.get(ORDER)!.error_message).toBe('credit_failed: canceling statement due to statement timeout');

    db.rpcError = null;
    const retry = await handler(paidIpn());
    expect(retry.status).toBe(200);
    expect(credits()).toBe(2);
    expect(db.intents.get(ORDER)!.status).toBe('completed');
  });

  it('releases a failed credit to pending, never back to failed', async () => {
    // Going back to 'failed' would fire the payment-failed push and e-mail again.
    seed('failed');
    db.rpcError = { message: 'boom' };
    const res = await handler(paidIpn());
    expect(res.status).toBe(500);
    expect(db.intents.get(ORDER)!.status).toBe('pending');
  });

  it('asks NETOPIA to retry while another run holds the intent', async () => {
    seed('processing', 60_000);
    const res = await handler(paidIpn());
    expect(res.status).toBe(503);
    expect(credits()).toBe(0);
    expect(db.intents.get(ORDER)!.status).toBe('processing');
  });

  it('takes over a processing claim whose run died', async () => {
    seed('processing', 11 * 60_000);
    const res = await handler(paidIpn());
    expect(res.status).toBe(200);
    expect(credits()).toBe(1);
    expect(db.intents.get(ORDER)!.status).toBe('completed');
  });

  it('does not overwrite an intent the credit completed before its answer was lost', async () => {
    // The RPC committed (the row is completed) but the client saw an error.
    seed('pending');
    db.rpcCommitsThenFails = true;
    const res = await handler(paidIpn());
    expect(res.status).toBe(500);
    expect(credits()).toBe(1);
    expect(db.intents.get(ORDER)!.status).toBe('completed');
  });

  // TG-493: a recharge that covers an earlier one says so, and one that was returned says what is left.
  describe('the notice to the person', () => {
    afterEach(() => { net.mockImplementation(answers); db.leftError = null; });
    // Before 00860 the columns do not exist, and there is nothing to say. Any other error is not "nothing was taken".
    const NO_COLUMN = { code: '42703', message: 'column payment_intents.recovers_cup does not exist' };
    const TIMEOUT = { code: '57014', message: 'canceling statement due to statement timeout' };
    const body = () => {
      const push = (net.mock.calls as unknown as [unknown, RequestInit | undefined][]).find(([url]) => String(url).includes('/send-push'));
      return JSON.parse(String(push?.[1]?.body)).body as string;
    };

    it.each([
      [{}, 'Tu recarga de 15,400 CUP ha sido acreditada a tu wallet.'],
      [{ recovers_cup: 0 }, 'Tu recarga de 15,400 CUP ha sido acreditada a tu wallet.'],
      [{ recovers_cup: 3000 }, 'Tu recarga de 15,400 CUP ha sido acreditada a tu wallet. Se descontaron 3,000 CUP de una recarga anterior que se devolvió.'],
    ])('of a credit that left %j', async (writes, text) => {
      seed('pending');
      db.rpcWrites = writes;
      expect((await handler(paidIpn())).status).toBe(200);
      expect(body()).toBe(text);
    });

    it.each([
      [NO_COLUMN, 'Tu recarga de 15,400 CUP ha sido acreditada a tu wallet.', 0],
      [TIMEOUT, 'Tu recarga de 15,400 CUP ha sido acreditada a tu wallet. Si se descontó algo por una recarga anterior que se devolvió, lo ves en tu historial.', 1],
    ])('of a credit whose discount cannot be read: %j', async (error, text, logged) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      seed('pending');
      db.rpcWrites = { recovers_cup: 3000 };
      db.leftError = error;
      expect((await handler(paidIpn())).status).toBe(200);
      expect(body()).toBe(text);
      expect(log.mock.calls.filter(([message]) => String(message).includes('what is left of an earlier recharge'))).toHaveLength(logged);
      log.mockRestore();
    });

    it('of a refund whose rest cannot be read', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      seed('completed');
      db.leftError = TIMEOUT;
      net.mockImplementation(async (input: unknown) => new Response(
        String(input).includes('/operation/status') ? JSON.stringify({ payment: { status: 8 } }) : '{}', { status: 200 }));
      expect((await handler(paidIpn({ status: 8 }))).status).toBe(200);
      expect(body()).toBe('Tu recarga de 15,400 CUP fue reembolsada. Si ya habías usado parte, se descuenta de tu próxima recarga. Si tienes dudas, escríbenos a soporte@tricigo.com.');
      log.mockRestore();
    });

    // Only riders pay it with their next recharge (00860). The wallet of the others already shows what was taken.
    it.each([
      { recharge_type: 'tricicoin' }, { recharge_type: 'driver_quota' }, { recharge_type: 'customer', corporate_account_id: 'c0000000-0000-4000-8000-000000000001' },
    ])('of a refund whose rest cannot be read, to a driver or a company: %j', async (who) => {
      seed('completed');
      Object.assign(db.intents.get(ORDER)!, who);
      db.leftError = TIMEOUT;
      net.mockImplementation(async (input: unknown) => new Response(
        String(input).includes('/operation/status') ? JSON.stringify({ payment: { status: 8 } }) : '{}', { status: 200 }));
      expect((await handler(paidIpn({ status: 8 }))).status).toBe(200);
      expect(body()).toBe('Tu recarga de 15,400 CUP fue reembolsada. Si tienes dudas, escríbenos a soporte@tricigo.com.');
    });

    it.each([
      [{ shortfall_cup: 9000, shortfall_recovered_cup: 9000 }, 'Tu recarga de 15,400 CUP fue reembolsada. Si tienes dudas, escríbenos a soporte@tricigo.com.'],
      [{ shortfall_cup: 9000, shortfall_recovered_cup: 4000 }, 'Tu recarga de 15,400 CUP fue reembolsada. Ya habías usado 5,000 CUP: se descuentan de tu próxima recarga. Si tienes dudas, escríbenos a soporte@tricigo.com.'],
      [{ shortfall_cup: null }, 'Tu recarga de 15,400 CUP fue reembolsada. Si tienes dudas, escríbenos a soporte@tricigo.com.'],
      [{ shortfall_cup: 9000 }, 'Tu recarga de 15,400 CUP fue reembolsada. Ya habías usado 9,000 CUP: se descuentan de tu próxima recarga. Si tienes dudas, escríbenos a soporte@tricigo.com.'],
    ])('of a refund that left %j', async (writes, text) => {
      seed('completed');
      db.rpcWrites = writes;
      net.mockImplementation(async (input: unknown) => new Response(
        String(input).includes('/operation/status') ? JSON.stringify({ payment: { status: 8 } }) : '{}', { status: 200 }));
      const res = await handler(paidIpn({ status: 8 }));
      expect(res.status).toBe(200);
      expect(body()).toBe(text);
    });
  });
});
