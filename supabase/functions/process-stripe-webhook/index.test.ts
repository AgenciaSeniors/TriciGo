import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Run the real handler and shared helpers. The fake DB evaluates claim predicates.
type Row = Record<string, unknown>;
const fake = vi.hoisted(() => ({
  intent: null as Row | null,
  writes: [] as { values: Row; filters: [string, unknown][] }[],
  unexpected: [] as string[],
  reads: [] as [string, unknown][][],
  loseClaim: false, processError: false,
  event: {} as { type: string; data: { object: Row } },
  verify: vi.fn(), rpc: vi.fn(), net: vi.fn(),
}));
vi.mock('https://esm.sh/stripe@17.5.0?target=deno', () => ({
  default: class Stripe {
    static createFetchHttpClient() { return {}; }
    webhooks = { constructEventAsync: fake.verify };
  },
}));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    rpc: fake.rpc,
    from: (table: string) => {
      if (table !== 'payment_intents') {
        fake.unexpected.push(`table: ${table}`);
        throw new Error(`Unexpected table: ${table}`);
      }
      let patch: Row | undefined;
      const filters: [string, unknown][] = [];
      const run = () => {
        if (!patch) fake.reads.push([...filters]);
        if (patch) fake.writes.push({ values: { ...patch }, filters: [...filters] });
        const row = fake.intent;
        if (!row || filters.some(([k, v]) => Array.isArray(v) ? !v.includes(row[k]) : row[k] !== v)) return [];
        if (patch) {
          // Another execution wins between the initial SELECT and atomic UPDATE.
          if (fake.loseClaim) return [];
          Object.assign(row, patch);
        }
        return [{ ...row }];
      };
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
        in: (k: string, vs: unknown[]) => { filters.push([k, vs]); return q; },
        update: (v: Row) => { patch = v; return q; },
        single: async () => ({ data: run()[0] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(ok, fail),
      };
      return q;
    },
  }),
}));
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_TEST_ONLY' }),
  STRIPE_SECRET_KEY: 'sk_test_NOT_A_CREDENTIAL', STRIPE_WEBHOOK_SECRET: 'whsec_TEST_ONLY',
};
let handler: (req: Request) => Promise<Response>;
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (key: string) => env[key] }, serve: (h: typeof handler) => { handler = h; } });
  vi.stubGlobal('fetch', fake.net);
  await import('./index.ts');
});
beforeEach(() => {
  vi.clearAllMocks();
  fake.intent = { id: 'intent-1', user_id: 'recipient', amount_usd: 20, amount_cup: 10000, status: 'pending', error_message: 'old failure' };
  fake.writes = []; fake.reads = []; fake.unexpected = []; fake.loseClaim = false; fake.processError = false;
  fake.event = { type: 'checkout.session.completed', data: { object: { id: 'cs_test_session', client_reference_id: 'intent-1', payment_status: 'paid' } } };
  fake.verify.mockImplementation(async () => fake.event);
  fake.rpc.mockImplementation(async (fn: string) => {
    if (fn !== 'process_recharge_payment') {
      fake.unexpected.push(`rpc: ${fn}`);
      throw new Error(`Unexpected RPC: ${fn}`);
    }
    expect(fake.intent?.status).toBe('processing');
    if (fake.processError) return { error: { message: 'test credit failed' } };
    fake.intent!.status = 'completed';
    return { data: 'ledger-transaction-1', error: null };
  });
  fake.net.mockImplementation(async (input: unknown) => {
    if (['https://example.supabase.co/functions/v1/generate-recharge-receipt', 'https://example.supabase.co/functions/v1/send-push'].includes(String(input))) return Response.json({ ok: true });
    fake.unexpected.push(`fetch: ${String(input)}`);
    throw new Error(`Unexpected fetch: ${String(input)}`);
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { expect(fake.unexpected).toEqual([]); vi.restoreAllMocks(); });
afterAll(() => { vi.unstubAllGlobals(); });
const call = (method = 'POST', signature: string | null = 'test-signature') => handler(new Request('https://example.supabase.co/functions/v1/process-stripe-webhook', {
  method, headers: signature ? { 'stripe-signature': signature } : {}, ...(method === 'POST' ? { body: '{"signed":"raw body"}' } : {}),
}));
async function ackWithoutCredit() {
  const res = await call();
  expect(res.status).toBe(200); expect(await res.json()).toEqual({ received: true });
  expect(fake.rpc).not.toHaveBeenCalled(); expect(fake.net).not.toHaveBeenCalled();
}

describe('process-stripe-webhook handler', () => {
  it.each(['GET', 'PUT', 'OPTIONS'])('rejects %s', async method => {
    const res = await call(method);
    expect(res.status).toBe(405); expect(await res.text()).toBe('method');
    expect(fake.verify).not.toHaveBeenCalled(); expect(fake.writes).toEqual([]);
    expect(fake.rpc).not.toHaveBeenCalled(); expect(fake.net).not.toHaveBeenCalled();
  });
  it.each(['bad-signature', null])('rejects signature %s', async signature => {
    fake.verify.mockRejectedValue(new Error('test invalid signature'));
    const res = await call('POST', signature);
    expect(res.status).toBe(400); expect(await res.json()).toEqual({ error: 'invalid_signature' });
    expect(fake.verify).toHaveBeenCalledWith('{"signed":"raw body"}', signature ?? '', 'whsec_TEST_ONLY');
    expect(fake.writes).toEqual([]); expect(fake.rpc).not.toHaveBeenCalled(); expect(fake.net).not.toHaveBeenCalled();
  });
  it('ignores other event types even with a paid session', async () => {
    fake.event.type = 'checkout.session.expired';
    await ackWithoutCredit(); expect(fake.writes).toEqual([]); expect(fake.reads).toEqual([]);
  });
  it.each(['unpaid', 'no_payment_required', undefined])('ignores session payment status %s', async payment_status => {
    fake.event.data.object.payment_status = payment_status;
    await ackWithoutCredit(); expect(fake.writes).toEqual([]); expect(fake.reads).toEqual([]);
  });
  it('ignores a missing intent reference', async () => {
    delete fake.event.data.object.client_reference_id;
    await ackWithoutCredit(); expect(fake.writes).toEqual([]); expect(fake.reads).toEqual([]);
  });
  it('ignores an unknown intent', async () => {
    fake.intent = null;
    await ackWithoutCredit(); expect(fake.writes).toEqual([]);
  });
  it('acknowledges a completed intent without attempting a claim', async () => {
    fake.intent!.status = 'completed';
    await ackWithoutCredit(); expect(fake.writes).toEqual([]); expect(fake.intent!.status).toBe('completed');
  });
  it('does not credit when a concurrent claim updates zero rows', async () => {
    fake.loseClaim = true;
    await ackWithoutCredit(); expect(fake.intent!.status).toBe('pending');
  });
  it('does not claim an intent already processing', async () => {
    fake.intent!.status = 'processing';
    await ackWithoutCredit(); expect(fake.intent!.status).toBe('processing');
  });
  it.each(['pending', 'created', 'failed', 'expired'])('claims %s and credits the net amount exactly once through the RPC', async status => {
    fake.intent!.status = status;
    const res = await call();
    expect(res.status).toBe(200); expect(await res.json()).toEqual({ received: true });
    expect(fake.verify).toHaveBeenCalledExactlyOnceWith('{"signed":"raw body"}', 'test-signature', 'whsec_TEST_ONLY');
    expect(fake.writes).toEqual([{ values: { status: 'processing', error_message: null, updated_at: expect.any(String) }, filters: [['id', 'intent-1'], ['status', ['pending', 'created', 'failed', 'expired']]] }]);
    expect(fake.rpc).toHaveBeenCalledExactlyOnceWith('process_recharge_payment', {
      p_payment_intent_id: 'intent-1', p_webhook_payload: { stripe_session_id: 'cs_test_session', amount: 20, currency: 'USD', stripe_status: 'paid' },
    });
    expect(fake.intent!.status).toBe('completed'); expect(fake.net).toHaveBeenCalledTimes(2);
    const receipt = fake.net.mock.calls.find(([url]) => String(url).endsWith('/generate-recharge-receipt'))!;
    expect(receipt[1]).toMatchObject({ method: 'POST', headers: { apikey: 'sb_secret_TEST_ONLY', Authorization: 'Bearer sb_secret_TEST_ONLY' } });
    expect(JSON.parse(receipt[1].body)).toEqual({ payment_intent_id: 'intent-1' });
    const push = fake.net.mock.calls.find(([url]) => String(url).endsWith('/send-push'))!;
    expect(JSON.parse(push[1].body)).toMatchObject({ user_id: 'recipient', category: 'wallet_recharge', data: { provider: 'stripe' } });
    await call();
    expect(fake.rpc).toHaveBeenCalledTimes(1); expect(fake.net).toHaveBeenCalledTimes(2);
  });
  it('returns process_error when the credit RPC fails', async () => {
    fake.processError = true;
    const res = await call();
    expect(res.status).toBe(500); expect(await res.json()).toEqual({ error: 'process_error', detail: 'test credit failed' });
    expect(fake.rpc).toHaveBeenCalledTimes(1); expect(fake.net).not.toHaveBeenCalled();
  });
});
