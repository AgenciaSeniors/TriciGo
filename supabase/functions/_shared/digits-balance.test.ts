import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DIGITS_BALANCE_URL, fetchDigitsBalance } from './digits-balance.ts';

// Runs the real digits-balance.ts with a stubbed fetch (TG-37).
const PK = 'pk_example0123456789';
const SK = 'sk_example0123456789';

const fetchMock = vi.fn();

function answer(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * What a real fetch does with its signal: it stops at once when the signal comes already aborted.
 * The limit counts the signature too, so on a loaded machine 20 ms can be over before the call. A
 * fake that only listened for the event waited for ever then, and the test timed out in CI.
 */
function onAbort(init: RequestInit, stop: (reason: DOMException) => void): void {
  const end = () => stop(new DOMException('The signal has been aborted', 'AbortError'));
  if (init.signal?.aborted) end();
  else init.signal?.addEventListener('abort', end);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('fetchDigitsBalance', () => {
  it('asks GET /api/Account/Balance signed with the HMAC of the empty body', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { success: true, data: { spendableCredit: 10.39 } }));
    await fetchDigitsBalance(PK, SK);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(DIGITS_BALANCE_URL);
    expect(url).toBe('https://api.totp.digits-cloud.com/api/Account/Balance');
    expect(init.method ?? 'GET').toBe('GET');
    expect(init.body).toBeUndefined();
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Public-Key']).toBe(PK);
    expect(headers['X-SecretHash']).toBe(createHmac('sha256', SK).update('').digest('base64'));
    expect(JSON.stringify(init)).not.toContain(SK);
  });

  it('reads spendableCredit as a number', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, {
      success: true,
      message: null,
      data: { customerId: '00000000-0000-0000-0000-000000000000', availableCredit: 10.39, creditLimit: 0, spendableCredit: 10.39, currency: 'USD' },
    }));
    expect(await fetchDigitsBalance(PK, SK)).toEqual({ balance: 10.39, error: '' });
  });

  it('reads spendableCredit as a numeric string, and a zero', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { success: true, data: { spendableCredit: ' 3.5 ' } }));
    expect(await fetchDigitsBalance(PK, SK)).toEqual({ balance: 3.5, error: '' });
    fetchMock.mockResolvedValueOnce(answer(200, { success: true, data: { spendableCredit: '0' } }));
    expect(await fetchDigitsBalance(PK, SK)).toEqual({ balance: 0, error: '' });
  });

  it('reads what is left to spend, not the available credit', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { success: true, data: { availableCredit: -2, creditLimit: 5, spendableCredit: 3 } }));
    expect((await fetchDigitsBalance(PK, SK)).balance).toBe(3);
  });

  it('a 401 is an error with its status, Digits\' message and no key', async () => {
    fetchMock.mockResolvedValueOnce(answer(401, { success: false, message: 'Credencial inválida' }));
    const read = await fetchDigitsBalance(PK, SK);
    expect(read).toEqual({ balance: null, error: 'http_401: Credencial inválida' });
    expect(read.error).not.toContain(SK);
    expect(read.error).not.toContain(PK);
  });

  it('a 403 (the IP allow list) is an error', async () => {
    fetchMock.mockResolvedValueOnce(answer(403, ''));
    expect(await fetchDigitsBalance(PK, SK)).toEqual({ balance: null, error: 'http_403' });
  });

  it('success false is an error even with HTTP 200', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { success: false, message: 'No disponible', data: { spendableCredit: 10 } }));
    expect(await fetchDigitsBalance(PK, SK)).toEqual({ balance: null, error: 'not_success: No disponible' });
  });

  // The error ends up in sms_digits_balance_error, which the publishable key can read: it keeps
  // Digits' message and never the rest of the answer (the customer id, the credit figures).
  it('never keeps the rest of the answer in the error', async () => {
    const data = { customerId: 'cus_7f3a91', availableCredit: 12.5, creditLimit: 55, spendableCredit: 'n/d' };
    fetchMock.mockResolvedValueOnce(answer(200, { success: false, message: 'Cuenta en revisión', data }));
    const refused = await fetchDigitsBalance(PK, SK);
    fetchMock.mockResolvedValueOnce(answer(200, { success: true, message: 'ok', data }));
    const unreadable = await fetchDigitsBalance(PK, SK);
    expect(refused.error).toBe('not_success: Cuenta en revisión');
    expect(unreadable.error).toBe('unparseable_balance: spendableCredit="n/d"');
    for (const { error } of [refused, unreadable]) {
      expect(error).not.toContain('cus_7f3a91');
      expect(error).not.toContain('55');
      expect(error).not.toContain('12.5');
    }
  });

  it('masks a key-looking word in Digits\' message', async () => {
    fetchMock.mockResolvedValueOnce(answer(401, { success: false, message: 'Firma inválida para pk_live_Ab12-cd' }));
    expect(await fetchDigitsBalance(PK, SK)).toEqual({ balance: null, error: 'http_401: Firma inválida para pk_…' });
  });

  it.each([
    ['missing', { success: true, data: {} }],
    ['no data', { success: true, data: null }],
    ['text', { success: true, data: { spendableCredit: 'diez' } }],
    ['a number with a comma', { success: true, data: { spendableCredit: '10,39' } }],
    ['infinite', { success: true, data: { spendableCredit: '1e999' } }],
    // Cross-review attempt of 2026-12-09: it matches the amount pattern and Number() makes it Infinity.
    ['too long for a number', { success: true, data: { spendableCredit: '9'.repeat(400) } }],
  ])('a balance that is not a number (%s) is an error', async (_label, body) => {
    fetchMock.mockResolvedValueOnce(answer(200, body));
    const read = await fetchDigitsBalance(PK, SK);
    expect(read.balance).toBeNull();
    expect(read.error).toMatch(/^unparseable_balance: /);
  });

  it('an answer that is not JSON is an error', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>bad gateway</html>', { status: 200 }));
    expect(await fetchDigitsBalance(PK, SK)).toEqual({ balance: null, error: 'not_success' });
  });

  it('a network error is an error', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await fetchDigitsBalance(PK, SK)).toEqual({ balance: null, error: 'network: fetch failed' });
  });

  it('gives up after its time limit and says so', async () => {
    fetchMock.mockImplementationOnce((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      onAbort(init, reject);
    }));
    expect(await fetchDigitsBalance(PK, SK, 20)).toEqual({ balance: null, error: 'timeout: no answer in 20 ms' });
  });

  it('a signature slower than the time limit is a timeout too', async () => {
    const sign = crypto.subtle.sign.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, 'sign').mockImplementation(async (...args: Parameters<typeof sign>) => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      return sign(...args);
    });
    let abortedBefore: boolean | undefined;
    fetchMock.mockImplementationOnce((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      abortedBefore = init.signal?.aborted;
      onAbort(init, reject);
    }));
    expect(await fetchDigitsBalance(PK, SK, 20)).toEqual({ balance: null, error: 'timeout: no answer in 20 ms' });
    expect(abortedBefore).toBe(true);
  });

  // Edge Functions review: headers arrive and the body stalls. The abort ends the read, and that is
  // a timeout, not Digits refusing (it used to say "not_success: null").
  it('a body that stalls past the time limit is a timeout', async () => {
    fetchMock.mockImplementationOnce(async (_url: string, init: RequestInit) => {
      const body = new ReadableStream({
        start(controller) {
          onAbort(init, (reason) => controller.error(reason));
        },
      });
      return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    expect(await fetchDigitsBalance(PK, SK, 20)).toEqual({ balance: null, error: 'timeout: no answer in 20 ms' });
  });
});
