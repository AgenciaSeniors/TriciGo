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

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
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

  it('a 401 is an error with its status and no key', async () => {
    fetchMock.mockResolvedValueOnce(answer(401, { success: false, message: 'Credencial inválida' }));
    const read = await fetchDigitsBalance(PK, SK);
    expect(read.balance).toBeNull();
    expect(read.error).toMatch(/^http_401: /);
    expect(read.error).not.toContain(SK);
    expect(read.error).not.toContain(PK);
  });

  it('a 403 (the IP allow list) is an error', async () => {
    fetchMock.mockResolvedValueOnce(answer(403, ''));
    const read = await fetchDigitsBalance(PK, SK);
    expect(read.balance).toBeNull();
    expect(read.error).toMatch(/^http_403: /);
  });

  it('success false is an error even with HTTP 200', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { success: false, message: 'No disponible', data: { spendableCredit: 10 } }));
    const read = await fetchDigitsBalance(PK, SK);
    expect(read.balance).toBeNull();
    expect(read.error).toMatch(/^not_success: /);
  });

  it.each([
    ['missing', { success: true, data: {} }],
    ['no data', { success: true, data: null }],
    ['text', { success: true, data: { spendableCredit: 'diez' } }],
    ['a number with a comma', { success: true, data: { spendableCredit: '10,39' } }],
    ['infinite', { success: true, data: { spendableCredit: '1e999' } }],
  ])('a balance that is not a number (%s) is an error', async (_label, body) => {
    fetchMock.mockResolvedValueOnce(answer(200, body));
    const read = await fetchDigitsBalance(PK, SK);
    expect(read.balance).toBeNull();
    expect(read.error).toMatch(/^unparseable_balance: /);
  });

  it('an answer that is not JSON is an error', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>bad gateway</html>', { status: 200 }));
    const read = await fetchDigitsBalance(PK, SK);
    expect(read.balance).toBeNull();
    expect(read.error).toMatch(/^not_success: /);
  });

  it('a network error is an error', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await fetchDigitsBalance(PK, SK)).toEqual({ balance: null, error: 'network: fetch failed' });
  });

  it('gives up after its time limit and says so', async () => {
    fetchMock.mockImplementationOnce((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('The signal has been aborted', 'AbortError')));
    }));
    expect(await fetchDigitsBalance(PK, SK, 20)).toEqual({ balance: null, error: 'timeout: no answer in 20 ms' });
  });
});
