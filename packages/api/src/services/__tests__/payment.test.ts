import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock the Supabase client
const mockInvoke = vi.fn();
const mockSingle = vi.fn();
const mockSelect = vi.fn(() => ({ eq: vi.fn(() => ({ single: mockSingle })) }));
const mockFrom = vi.fn(() => ({ select: mockSelect }));
const mockLimit = vi.fn();
const mockRange = vi.fn();
const mockOrder = vi.fn(() => ({ range: mockRange, limit: mockLimit }));
const mockIn = vi.fn(() => ({ order: vi.fn(() => ({ limit: mockLimit })) }));
const mockRpc = vi.fn();
const mockSupabase = {
  rpc: mockRpc,
  from: mockFrom,
  functions: { invoke: mockInvoke },
};

vi.mock('../../client', () => ({
  getSupabaseClient: () => mockSupabase,
}));

// Import after mock
import { paymentService, isBillingCountryNeeded, isCardRegionRefusal, isRechargeShortfallNotShown } from '../payment.service';

describe('paymentService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // TODO: Add tests for createRechargeIntent (NETOPIA path) — currently only
  // covered E2E via the sandbox dry-run, not via unit tests. Below, only its refusals.

  // ─── Provider settings (TG-464) ───
  describe('the settings of the payment provider', () => {
    const DOWN = { code: '57014', message: 'Timed out' };
    let rows: { key: string; value: unknown }[] | null;
    let failed: typeof DOWN | null;
    beforeEach(() => {
      rows = [];
      failed = null;
      mockFrom.mockReturnValue({
        select: vi.fn(() => ({
          in: vi.fn(async (_col: string, keys: string[]) => ({ data: failed ? null : rows!.filter((r) => keys.includes(r.key)), error: failed })),
          eq: vi.fn((_col: string, key: string) => ({
            maybeSingle: vi.fn(async () => ({ data: failed ? null : rows!.find((r) => r.key === key) ?? null, error: failed })),
          })),
        })),
      } as never);
    });

    it('a read that fails throws, and never says that a provider is enabled', async () => {
      failed = DOWN;
      await expect(paymentService.getPaymentProviderConfig('netopia')).rejects.toBe(DOWN);
      await expect(paymentService.getActivePaymentProvider()).rejects.toBe(DOWN);
      await expect(paymentService.getEnabledPaymentProviders()).rejects.toBe(DOWN);
    });

    it('a key that is not there keeps its default', async () => {
      expect(await paymentService.getActivePaymentProvider()).toBe('netopia');
      expect(await paymentService.getPaymentProviderConfig('netopia')).toEqual({
        provider: 'netopia', enabled: true, publishableKey: '', minRechargeCup: 500, maxRechargeCup: 50000, feeUsd: 2, feeType: 'fixed',
      });
    });

    it.each([[false], ['false'], ['"false"']])('a provider that is off (%j) is off', async (value) => {
      rows = [{ key: 'netopia_enabled', value }, { key: 'stripe_enabled', value: true }, { key: 'active_payment_provider', value: 'stripe' }];
      expect((await paymentService.getPaymentProviderConfig('netopia')).enabled).toBe(false);
      expect(await paymentService.getEnabledPaymentProviders()).not.toContain('netopia');
      expect(await paymentService.getActivePaymentProvider()).toBe('stripe');
    });
  });

  // ─── createRechargeIntent refused (TG-133) ───
  describe('createRechargeIntent when the function refuses', () => {
    /** The 451 of create-netopia-payment-intent for a card paid from Cuba, as it sends it. */
    const FROM_CUBA = {
      ok: false,
      error: 'region_unsupported',
      detail: 'Card payments are not available from this region. Ask a contact abroad to top-up the wallet on your behalf.',
    };
    const REQUEST = { provider: 'netopia', userId: 'u1', amountUsd: 50, billingCountry: 'ES' } as const;

    function answer(status: number, body: unknown) {
      Object.assign(mockSupabase, {
        supabaseUrl: 'https://project.example',
        auth: { getSession: vi.fn(async () => ({ data: { session: { access_token: 'token' } } })) },
      });
      const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
      vi.stubGlobal('fetch', fetchMock);
      return fetchMock;
    }
    afterEach(() => { vi.unstubAllGlobals(); });

    it('from Cuba: a refusal the screens recognise, in Spanish, never the English detail', async () => {
      const fetchMock = answer(451, FROM_CUBA);
      const err = await paymentService.createRechargeIntent(REQUEST).catch((e: unknown) => e);
      expect(isCardRegionRefusal(err)).toBe(true);
      expect((err as Error).message).toMatch(/^No se puede pagar con tarjeta desde tu país/);
      expect((err as Error).message).not.toMatch(/not available|region/i);
      expect(fetchMock).toHaveBeenCalledWith('https://project.example/functions/v1/create-netopia-payment-intent', expect.anything());
    });

    it('sends the country of the card the person chose (TG-491)', async () => {
      const fetchMock = answer(200, { ok: true, intentId: 'i1', paymentURL: 'https://pay.example/1' });
      await paymentService.createRechargeIntent(REQUEST);
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
      expect(JSON.parse(init.body)).toMatchObject({ billing_country: 'ES', amount_usd: 50 });
    });

    it('sends the one the screen had when nobody chose it, and never both', async () => {
      const fetchMock = answer(200, { ok: true, intentId: 'i1', paymentURL: 'https://pay.example/1' });
      const { billingCountry: _chosen, ...rest } = REQUEST;
      await paymentService.createRechargeIntent({ ...rest, billingCountryShown: 'CU' });
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
      expect(JSON.parse(init.body)).toMatchObject({ billing_country_shown: 'CU' });
      expect(JSON.parse(init.body)).not.toHaveProperty('billing_country');
    });

    it.each([['CU', 'CU'], [null, null], [undefined, null]])('says which country the server has when it needs another one (%s)', async (country, expected) => {
      answer(422, { ok: false, error: 'billing_country_required', detail: 'x', country });
      const err = await paymentService.createRechargeIntent(REQUEST).catch((e: unknown) => e);
      expect(isBillingCountryNeeded(err) && err.country).toBe(expected);
      expect(isBillingCountryNeeded(new Error('billing_country_required'))).toBe(false);
    });

    // What these answers bring is English, a code or what NETOPIA or the database said, and it reached the screen.
    it.each([
      [502, { ok: false, error: 'netopia_error', detail: 'Error: netopia returned non-JSON response (HTTP 403): <!doctype html>' }, 'RECHARGE_NOT_STARTED', undefined],
      [503, { ok: false, error: 'netopia_disabled', detail: 'NETOPIA payments are currently disabled' }, 'RECHARGE_NOT_STARTED', undefined],
      [400, { ok: false, error: 'amount_too_high', max_usd: 500 }, 'RECHARGE_NOT_STARTED', undefined],
      [500, {}, 'RECHARGE_NOT_STARTED', undefined],
      [403, { ok: false, error: 'corporate_account_not_allowed', reason: 'forbidden' }, 'RECHARGE_COMPANY_NOT_ALLOWED', undefined],
      [401, { error: 'Invalid or expired token' }, 'RECHARGE_NOT_STARTED', 401],
      [429, { error: 'Too many requests. Try again later.', retryAfterSec: 30 }, 'RECHARGE_NOT_STARTED', 429],
      [429, { ok: false, error: 'velocity_limit', detail: 'You have reached the recharge limit. Please try again later.' }, 'RECHARGE_LIMIT', undefined],
      [503, { ok: false, error: 'fx_unavailable', detail: 'Tipo de cambio USD→CUP no disponible o desactualizado. Inténtalo más tarde.' }, 'RECHARGE_RATE_UNAVAILABLE', undefined],
    ])('any other refusal is said in our words (%i %o)', async (status, body, code, said) => {
      answer(status, body);
      const err = await paymentService.createRechargeIntent(REQUEST).catch((e: unknown) => e) as Error & { code?: string; status?: number };
      expect(isCardRegionRefusal(err)).toBe(false);
      expect(err.code).toBe(code);
      expect(err.status).toBe(said);
      // Trying again does not help who cannot recharge that company.
      expect(err.message.includes('Inténtalo')).toBe(code !== 'RECHARGE_COMPANY_NOT_ALLOWED');
      expect(err.message).not.toMatch(/netopia|amount_|requests|token|limit\b|USD|html/i);
    });

    // The gateway answers with a page when the function does not: "JSON Parse error: Unexpected character: <" reached the screen.
    it.each([[502, '<html><body>502 Bad Gateway</body></html>'], [504, ''], [200, '<!doctype html>']])('a page instead of an answer (%i %j) is said in our words too', async (status, page) => {
      answer(status, {}).mockImplementation(async () => new Response(page, { status }));
      await expect(paymentService.createRechargeIntent(REQUEST)).rejects.toMatchObject({
        code: 'RECHARGE_NOT_STARTED', message: 'No pudimos abrir el pago. Inténtalo de nuevo en unos minutos.',
      });
    });

    it('for a recharge left to cover: what is owed and the rate, for the screen to say it before asking again (TG-493)', async () => {
      const fetchMock = answer(409, { ok: false, error: 'recharge_shortfall', shortfall: { owed_cup: 3000, covers_cup: 3000, arrives_cup: 7000 }, exchange_rate: 500, detail: 'Falta cubrir una recarga devuelta. Actualiza la app o recarga en tricigo.com.' });
      const err = await paymentService.createRechargeIntent(REQUEST).catch((e: unknown) => e);
      expect(isRechargeShortfallNotShown(err) && [err.owedCup, err.exchangeRate]).toEqual([3000, 500]);
      expect(isCardRegionRefusal(err)).toBe(false);
      const sent = () => JSON.parse(String((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body));
      expect(sent()).not.toHaveProperty('shortfall');
      await paymentService.createRechargeIntent({ ...REQUEST, shortfall: { owedCup: 3000, coversCup: 3000, arrivesCup: 7000 } }).catch(() => {});
      expect(sent()).toMatchObject({ shortfall: { owed_cup: 3000, covers_cup: 3000, arrives_cup: 7000 } });
    });

    it('isCardRegionRefusal reads only that code', () => {
      expect(isCardRegionRefusal(new Error('region_unsupported'))).toBe(false);
      expect(isCardRegionRefusal({ code: 'region_unsupported' })).toBe(false);
      expect(isCardRegionRefusal(null)).toBe(false);
    });
  });

  // ─── getRechargeShortfall (00860, TG-493) ───
  it.each([
    ['what is owed', { data: 3000, error: null }, 3000],
    ['0 when nothing is', { data: 0, error: null }, 0],
    ['unknown before the migration', { data: null, error: { code: 'PGRST202', message: 'no such function' } }, null],
    ['unknown for an answer that is not an amount', { data: '3000', error: null }, null],
  ])('getRechargeShortfall is %s', async (_name, answer, cup) => {
    mockRpc.mockResolvedValue(answer);
    expect(await paymentService.getRechargeShortfall()).toBe(cup);
    expect(mockRpc).toHaveBeenCalledWith('get_my_recharge_shortfall');
  });
  it('getRechargeShortfall is unknown offline', async () => {
    mockRpc.mockRejectedValue(new TypeError('Network request failed'));
    expect(await paymentService.getRechargeShortfall()).toBeNull();
  });

  // ─── getRechargeResult (00736, TG-133) ───
  describe('getRechargeResult', () => {
    const ID = 'e0000000-0000-4000-8000-000000000001';

    it.each(['processing', 'credited', 'confirming', 'canceled', 'declined', 'closed', 'unconfirmed', 'refunded'])('passes on %s', async (result) => {
      mockRpc.mockResolvedValue({ data: result, error: null });
      expect(await paymentService.getRechargeResult(ID)).toBe(result);
      expect(mockRpc).toHaveBeenCalledWith('get_recharge_result', { p_intent_id: ID });
    });

    it.each([
      ['the server fails', { data: null, error: { code: '57014', message: 'timeout' } }],
      ['the id is unknown', { data: null, error: null }],
      ['the answer is a word it does not know', { data: 'completed', error: null }],
    ])('is null when %s', async (_name, answer) => {
      mockRpc.mockResolvedValue(answer);
      expect(await paymentService.getRechargeResult(ID)).toBeNull();
    });

    it.each([
      ['completed', 'credited'], ['failed', 'confirming'], ['expired', 'unconfirmed'],
      ['refunded', 'refunded'], ['pending', 'processing'],
    ])('before 00736, reads the owner\'s row: %s is %s', async (status, result) => {
      mockRpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'not found' } });
      const read = vi.spyOn(paymentService, 'getPaymentIntent').mockResolvedValue({ status } as never);
      expect(await paymentService.getRechargeResult(ID)).toBe(result);
      read.mockResolvedValue(null);
      expect(await paymentService.getRechargeResult(ID)).toBeNull();
      read.mockRestore();
    });

    it('is null when the request throws', async () => {
      mockRpc.mockRejectedValue(new TypeError('Failed to fetch'));
      expect(await paymentService.getRechargeResult(ID)).toBeNull();
    });

    it('does not ask for something that is not an id', async () => {
      expect(await paymentService.getRechargeResult('success')).toBeNull();
      expect(mockRpc).not.toHaveBeenCalled();
    });
  });

  // ─── checkRecharge (check-netopia-payment, TG-133) ───
  describe('checkRecharge', () => {
    const ID = 'e0000000-0000-4000-8000-000000000001';

    it.each(['declined', 'closed', 'confirming', 'credited', 'not_started', 'unknown'])('passes on %s', async (result) => {
      mockInvoke.mockResolvedValue({ data: { result }, error: null });
      expect(await paymentService.checkRecharge(ID)).toBe(result);
      expect(mockInvoke).toHaveBeenCalledWith('check-netopia-payment', { body: { intent_id: ID } });
    });

    it.each([
      ['NETOPIA gave no answer (503) or too many tries (429)', () => mockInvoke.mockResolvedValue({ data: null, error: new Error('non-2xx') })],
      ['there is no connection', () => mockInvoke.mockRejectedValue(new TypeError('Failed to fetch'))],
      ['the answer is a word it does not know', () => mockInvoke.mockResolvedValue({ data: { result: 'paid' }, error: null })],
    ])('is unavailable, never a result, when %s', async (_why, arrange) => {
      arrange();
      expect(await paymentService.checkRecharge(ID)).toBe('unavailable');
    });

    it('stops waiting at 30 seconds', async () => {
      vi.useFakeTimers();
      mockInvoke.mockReturnValue(new Promise(() => {}));
      const asked = paymentService.checkRecharge(ID);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await asked).toBe('unavailable');
      vi.useRealTimers();
    });
  });

  // ─── getPaymentIntent ───
  describe('getPaymentIntent', () => {
    it('returns payment intent by ID', async () => {
      const mockIntent = {
        id: 'intent-123',
        user_id: 'user-1',
        status: 'completed',
        amount_trc: 144,
      };
      mockFrom.mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: mockIntent, error: null }),
          }),
        }),
      });

      const result = await paymentService.getPaymentIntent('intent-123');
      expect(result).toEqual(mockIntent);
    });

    it('returns null when intent not found (PGRST116)', async () => {
      mockFrom.mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: null,
              error: { code: 'PGRST116', message: 'Not found' },
            }),
          }),
        }),
      });

      const result = await paymentService.getPaymentIntent('nonexistent');
      expect(result).toBeNull();
    });

    it('throws on other database errors', async () => {
      mockFrom.mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: null,
              error: { code: 'UNEXPECTED', message: 'Database error' },
            }),
          }),
        }),
      });

      await expect(paymentService.getPaymentIntent('intent-123')).rejects.toEqual({
        code: 'UNEXPECTED',
        message: 'Database error',
      });
    });
  });
});
