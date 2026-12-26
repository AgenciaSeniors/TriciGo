import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Run the real handler and shared helpers. The fake DB evaluates claim predicates.
type Row = Record<string, unknown>;
const fake = vi.hoisted(() => ({
  intent: null as Row | null,
  writes: [] as { values: Row; filters: [string, unknown][] }[],
  unexpected: [] as string[],
  reads: [] as [string, unknown][][],
  loseClaim: false, processError: false, creditCommitsThenFails: false, claimError: false, readError: false, leftError: false,
  // When set, the read after an empty claim waits for it: a test can let another run act in between.
  beforeReread: null as Promise<void> | null,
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
      let columns = '';
      const filters: [string, unknown][] = [];
      const preds: ((row: Row) => boolean)[] = [];
      // The claim's PostgREST `or` filter (claimFilter in _shared/payment-intent-claim.ts):
      // a claimable status, or a 'processing' row whose lease ended before the cutoff.
      const orPredicate = (expr: string) => {
        const m = /^status\.in\.\(([^)]*)\),and\(status\.eq\.processing,updated_at\.lt\."([^"]+)"\)$/.exec(expr);
        if (!m) throw new Error(`Unexpected or filter: ${expr}`);
        const statuses = m[1].split(',');
        const cutoff = m[2];
        return (row: Row) => statuses.includes(String(row.status))
          || (row.status === 'processing' && String(row.updated_at) < cutoff);
      };
      const run = () => {
        if (!patch) fake.reads.push([...filters]);
        if (patch) fake.writes.push({ values: { ...patch }, filters: [...filters] });
        const row = fake.intent;
        if (!row) return [];
        if (filters.some(([k, v]) => k !== 'or' && (Array.isArray(v) ? !v.includes(row[k]) : row[k] !== v))) return [];
        if (!preds.every(pred => pred(row))) return [];
        if (patch) {
          // Another execution wins between the initial SELECT and the atomic UPDATE:
          // it holds the row in 'processing' with a fresh lease.
          if (fake.loseClaim && patch.status === 'processing') {
            Object.assign(row, { status: 'processing', updated_at: new Date().toISOString() });
            return [];
          }
          Object.assign(row, patch);
        }
        return [{ ...row }];
      };
      const result = () => {
        if (patch && patch.status === 'processing' && fake.claimError) return { data: null, error: { message: 'test claim failed' } };
        if (fake.leftError && /recovers_cup/.test(columns)) return { data: null, error: { code: '57014', message: 'test timeout' } };
        if (!patch && fake.readError && filters.length === 1) return { data: null, error: { message: 'test read failed' } };
        return { data: run(), error: null };
      };
      const q = {
        select: (wanted = '') => { columns = wanted; return q; },
        eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
        in: (k: string, vs: unknown[]) => { filters.push([k, vs]); return q; },
        or: (expr: string) => { filters.push(['or', expr]); preds.push(orPredicate(expr)); return q; },
        update: (v: Row) => { patch = v; return q; },
        single: async () => ({ data: run()[0] ?? null, error: null }),
        maybeSingle: async () => {
          if (!patch && fake.beforeReread) await fake.beforeReread;
          const r = result();
          return { data: Array.isArray(r.data) ? r.data[0] ?? null : null, error: r.error };
        },
        then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, fail),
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
  fake.creditCommitsThenFails = false; fake.claimError = false; fake.readError = false; fake.leftError = false; fake.beforeReread = null;
  fake.event = { type: 'checkout.session.completed', data: { object: { id: 'cs_test_session', client_reference_id: 'intent-1', payment_status: 'paid' } } };
  fake.verify.mockImplementation(async () => fake.event);
  fake.rpc.mockImplementation(async (fn: string) => {
    if (fn !== 'process_recharge_payment') {
      fake.unexpected.push(`rpc: ${fn}`);
      throw new Error(`Unexpected RPC: ${fn}`);
    }
    expect(fake.intent?.status).toBe('processing');
    if (fake.creditCommitsThenFails) {
      // The RPC committed and only its answer was lost.
      fake.intent!.status = 'completed';
      return { error: { message: 'test answer lost' } };
    }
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
const CLAIM_FILTER = expect.stringMatching(/^status\.in\.\(pending,created,failed,expired\),and\(status\.eq\.processing,updated_at\.lt\."[^"]+"\)$/);
async function ackWithoutCredit_afterCompleted() {
  fake.rpc.mockClear(); fake.net.mockClear();
  const res = await call();
  expect(res.status).toBe(200); expect(await res.json()).toEqual({ received: true });
  expect(fake.rpc).not.toHaveBeenCalled(); expect(fake.net).not.toHaveBeenCalled();
}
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
  it.each([
    [undefined, 'Te recargaron 10,000 TriciCoin en tu billetera.'],
    [3000, 'Te recargaron 10,000 TriciCoin en tu billetera. Se descontaron 3,000 TriciCoin de una recarga anterior que se devolvió.'],
  ])('says in the notice what covered an earlier recharge: %s (TG-493)', async (recovers_cup, text) => {
    Object.assign(fake.intent!, { recovers_cup });
    expect((await call()).status).toBe(200);
    const push = fake.net.mock.calls.find(([url]) => String(url).endsWith('/send-push')) as unknown as [string, RequestInit];
    expect(JSON.parse(String(push[1].body)).body).toBe(text);
  });
  it('does not say that all of it arrived when what was taken cannot be read (TG-493)', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    fake.leftError = true;
    expect((await call()).status).toBe(200);
    const push = fake.net.mock.calls.find(([url]) => String(url).endsWith('/send-push')) as unknown as [string, RequestInit];
    expect(JSON.parse(String(push[1].body)).body).toBe('Te recargaron 10,000 TriciCoin en tu billetera. Si se descontó algo por una recarga anterior que se devolvió, lo ves en tu historial.');
    log.mockRestore();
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
  async function retryWithoutCredit() {
    const res = await call();
    expect(res.status).toBe(503); expect(await res.json()).toEqual({ error: 'intent_processing' });
    expect(fake.rpc).not.toHaveBeenCalled(); expect(fake.net).not.toHaveBeenCalled();
  }
  it('asks Stripe to retry when a concurrent run wins the claim', async () => {
    fake.loseClaim = true;
    await retryWithoutCredit(); expect(fake.intent!.status).toBe('processing');
  });
  it('asks Stripe to retry while another run holds a fresh processing lease', async () => {
    fake.intent!.status = 'processing';
    fake.intent!.updated_at = new Date(Date.now() - 60_000).toISOString();
    await retryWithoutCredit(); expect(fake.intent!.status).toBe('processing');
    expect(fake.writes).toEqual([{ values: { status: 'processing', error_message: null, updated_at: expect.any(String) }, filters: [['id', 'intent-1'], ['or', CLAIM_FILTER]] }]);
  });
  it('claims and credits a processing intent whose lease ran out', async () => {
    fake.intent!.status = 'processing';
    fake.intent!.updated_at = new Date(Date.now() - 11 * 60_000).toISOString();
    const res = await call();
    expect(res.status).toBe(200); expect(await res.json()).toEqual({ received: true });
    expect(fake.rpc).toHaveBeenCalledTimes(1); expect(fake.intent!.status).toBe('completed');
  });
  it('acknowledges an empty claim on a settled intent', async () => {
    fake.intent!.status = 'refunded';
    await ackWithoutCredit(); expect(fake.intent!.status).toBe('refunded');
  });
  it('returns claim_error and does not credit when the claim query fails', async () => {
    fake.claimError = true;
    const res = await call();
    expect(res.status).toBe(500); expect(await res.json()).toEqual({ error: 'claim_error' });
    expect(fake.rpc).not.toHaveBeenCalled(); expect(fake.net).not.toHaveBeenCalled();
  });
  it('returns claim_status_error when the intent cannot be read after an empty claim', async () => {
    fake.loseClaim = true; fake.readError = true;
    const res = await call();
    expect(res.status).toBe(500); expect(await res.json()).toEqual({ error: 'claim_status_error' });
    expect(fake.rpc).not.toHaveBeenCalled(); expect(fake.net).not.toHaveBeenCalled();
  });
  it.each(['pending', 'created', 'failed', 'expired'])('claims %s and credits the net amount exactly once through the RPC', async status => {
    fake.intent!.status = status;
    const res = await call();
    expect(res.status).toBe(200); expect(await res.json()).toEqual({ received: true });
    expect(fake.verify).toHaveBeenCalledExactlyOnceWith('{"signed":"raw body"}', 'test-signature', 'whsec_TEST_ONLY');
    expect(fake.writes).toEqual([{ values: { status: 'processing', error_message: null, updated_at: expect.any(String) }, filters: [['id', 'intent-1'], ['or', CLAIM_FILTER]] }]);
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
  it('returns process_error and gives the claim back to pending when the credit RPC fails', async () => {
    fake.processError = true;
    const res = await call();
    expect(res.status).toBe(500); expect(await res.json()).toEqual({ error: 'process_error', detail: 'test credit failed' });
    expect(fake.rpc).toHaveBeenCalledTimes(1); expect(fake.net).not.toHaveBeenCalled();
    expect(fake.writes[1]).toEqual({
      values: { status: 'pending', error_message: 'credit_failed: test credit failed', updated_at: expect.any(String) },
      filters: [['id', 'intent-1'], ['status', 'processing']],
    });
    expect(fake.intent!.status).toBe('pending');
  });
  it('credits on the retry after a transient RPC failure', async () => {
    fake.processError = true;
    expect((await call()).status).toBe(500);
    fake.processError = false;
    const res = await call();
    expect(res.status).toBe(200); expect(await res.json()).toEqual({ received: true });
    expect(fake.rpc).toHaveBeenCalledTimes(2); expect(fake.intent!.status).toBe('completed');
    expect(fake.net).toHaveBeenCalledTimes(2);
  });
  it('asks Stripe to retry when the winner gives the claim back between the empty claim and the read', async () => {
    // Two deliveries at once. A claims and its credit fails; B's claim finds A's fresh lease, and
    // A puts the row back to pending before B reads it. B must not ACK: that would close the
    // delivery with no credit. A later delivery credits it once.
    let failA!: () => void;
    const creditA = new Promise<void>((resolve) => { failA = resolve; });
    let readB!: () => void;
    fake.beforeReread = new Promise<void>((resolve) => { readB = resolve; });
    let credits = 0;
    fake.rpc.mockImplementation(async (fn: string) => {
      if (fn !== 'process_recharge_payment') {
        fake.unexpected.push(`rpc: ${fn}`);
        throw new Error(`Unexpected RPC: ${fn}`);
      }
      expect(fake.intent?.status).toBe('processing');
      if (fake.rpc.mock.calls.length === 1) {
        await creditA;
        return { error: { message: 'test credit failed' } };
      }
      credits += 1;
      fake.intent!.status = 'completed';
      return { data: 'ledger-transaction-1', error: null };
    });

    const a = call();
    await vi.waitFor(() => expect(fake.rpc).toHaveBeenCalledTimes(1));
    const b = call();
    await vi.waitFor(() => expect(fake.writes.filter((w) => w.values.status === 'processing')).toHaveLength(2));
    expect(fake.intent!.status).toBe('processing');

    failA();
    const resA = await a;
    expect(resA.status).toBe(500);
    expect(fake.intent!.status).toBe('pending');

    readB();
    const resB = await b;
    expect(resB.status).toBe(503);
    expect(await resB.json()).toEqual({ error: 'intent_processing' });
    expect(credits).toBe(0);

    fake.beforeReread = null;
    const resC = await call();
    expect(resC.status).toBe(200);
    expect(credits).toBe(1);
    expect(fake.rpc).toHaveBeenCalledTimes(2);
    expect(fake.intent!.status).toBe('completed');
  });
  it('leaves a completed intent completed when only the RPC answer was lost', async () => {
    fake.creditCommitsThenFails = true;
    const res = await call();
    expect(res.status).toBe(500);
    expect(fake.intent!.status).toBe('completed');
    await ackWithoutCredit_afterCompleted();
  });
});
