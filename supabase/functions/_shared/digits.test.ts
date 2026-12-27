import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DIGITS_API_URL, digitsConfigured, digitsSignature, scrubDigitsText, sendSmsViaDigits } from './digits.ts';

// Runs the real digits.ts. Replaced: Deno (its env) and fetch.
const PHONE = '+5363555012';
const env: Record<string, string | undefined> = {};
let fetchMock: ReturnType<typeof vi.fn>;
let logs: string[];

beforeEach(() => {
  for (const k of Object.keys(env)) delete env[k];
  env.DIGITS_PUBLIC_KEY = 'pk_test_public';
  env.DIGITS_SECRET_KEY = 'sk_test_secret';
  vi.stubGlobal('Deno', { env: { get: (name: string) => env[name] } });
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  logs = [];
  const keep = (...args: unknown[]) => {
    logs.push(args.map(String).join(' '));
  };
  vi.spyOn(console, 'log').mockImplementation(keep);
  vi.spyOn(console, 'warn').mockImplementation(keep);
  vi.spyOn(console, 'error').mockImplementation(keep);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const answer = (status: number, json: unknown) =>
  new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });

/** Digits accepted: the data echoes the phone, like the real API. */
const accepted = (id = 'msg-1') =>
  answer(200, {
    success: true,
    message: 'Mensaje encolado',
    data: { id, type: 1, phone: PHONE, countryIsoCode: 'CU', segments: 1, price: 0.01, status: 1, reference: 'x' },
  });

/** The request fetch got: url, headers and the parsed body. */
function request(i = 0) {
  const [url, init] = fetchMock.mock.calls[i] as [string, RequestInit];
  return { url, init, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
}

/** 'throw' throws like a broken client; 'error' answers { error } like supabase-js does. */
function fakeTracker(fail: false | 'throw' | 'error' = false) {
  const rows: Record<string, unknown>[] = [];
  const tracker = {
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        if (fail === 'throw') throw new Error('db down');
        if (fail === 'error') return { data: null, error: { code: '23505', message: 'duplicate key value' } };
        rows.push({ table, ...row });
        return { error: null };
      },
    }),
  };
  return Object.assign(tracker, { rows });
}

describe('digitsSignature', () => {
  it('is the Base64 HMAC-SHA256 of the body keyed with the secret key, as X-SecretHash expects', async () => {
    const body = '{"phone":"+34600123456","language":"es","reference":"login-8842"}';
    const expected = createHmac('sha256', 'sk_example').update(body, 'utf8').digest('base64');
    expect(await digitsSignature('sk_example', body)).toBe(expected);
  });

  it('signs the empty string for a request without body', async () => {
    expect(await digitsSignature('sk_example', '')).toBe(createHmac('sha256', 'sk_example').update('').digest('base64'));
  });
});

describe('digitsConfigured', () => {
  it('needs both keys', () => {
    expect(digitsConfigured()).toBe(true);
    delete env.DIGITS_SECRET_KEY;
    expect(digitsConfigured()).toBe(false);
    env.DIGITS_SECRET_KEY = 'sk';
    delete env.DIGITS_PUBLIC_KEY;
    expect(digitsConfigured()).toBe(false);
  });
});

describe('sendSmsViaDigits', () => {
  it('fails fast without its keys and calls nothing', async () => {
    delete env.DIGITS_PUBLIC_KEY;
    const res = await sendSmsViaDigits({ phone: PHONE, body: 'x', code: '482915' });
    expect(res).toEqual({ ok: false, status: 0, error: 'digits_not_configured' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends a login code to /api/Otp/Send with OUR code, in Spanish, signed over the exact body', async () => {
    fetchMock.mockResolvedValue(accepted());
    await sendSmsViaDigits({ phone: PHONE, body: 'Tu código TriciGo es 482915.', code: '482915', eventType: 'otp' });
    const { url, init, headers, body } = request();
    expect(url).toBe(`${DIGITS_API_URL}/api/Otp/Send`);
    expect(init.method).toBe('POST');
    expect(body).toEqual({ phone: PHONE, language: 'es', code: '482915', reference: expect.stringMatching(/^tgn-[0-9a-f-]{36}$/) });
    expect(headers['X-Public-Key']).toBe('pk_test_public');
    expect(headers['X-SecretHash']).toBe(createHmac('sha256', 'sk_test_secret').update(String(init.body), 'utf8').digest('base64'));
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('names the template when DIGITS_OTP_TEMPLATE is set', async () => {
    env.DIGITS_OTP_TEMPLATE = 'login-tricigo';
    fetchMock.mockResolvedValue(accepted());
    await sendSmsViaDigits({ phone: PHONE, body: 'x', code: '482915' });
    expect(request().body.template).toBe('login-tricigo');
  });

  it('never puts the phone in the reference, and uses a new one per send', async () => {
    fetchMock.mockResolvedValue(accepted());
    await sendSmsViaDigits({ phone: PHONE, body: 'x', code: '482915' });
    fetchMock.mockResolvedValue(accepted('msg-2'));
    await sendSmsViaDigits({ phone: PHONE, body: 'x', code: '482915' });
    const [a, b] = [request(0).body.reference, request(1).body.reference];
    expect(a).not.toBe(b);
    expect(a).not.toContain('5363555012');
  });

  it('sends any other text to /api/Message/Send as written', async () => {
    fetchMock.mockResolvedValue(accepted());
    await sendSmsViaDigits({ phone: PHONE, body: 'TriciGo: tu conductor llegó', eventType: 'ride_arrived' });
    const { url, body } = request();
    expect(url).toBe(`${DIGITS_API_URL}/api/Message/Send`);
    expect(body).toEqual({ phone: PHONE, text: 'TriciGo: tu conductor llegó', reference: expect.stringMatching(/^tgn-/) });
  });

  it('is accepted with HTTP 200, success true and a message id, and records sms_deliveries as provider digits', async () => {
    fetchMock.mockResolvedValue(accepted('msg-9'));
    const tracker = fakeTracker();
    const res = await sendSmsViaDigits({ phone: PHONE, body: 'x', code: '482915', eventType: 'otp' }, { tracker: tracker as never });
    expect(res).toEqual({ ok: true, status: 200, requestId: 'msg-9', error: undefined });
    // The receipt of this one is waited for: its row is coming (process-digits-dlr).
    expect(request().body.reference).toMatch(/^tg-[0-9a-f-]{36}$/);
    expect(tracker.rows).toEqual([
      expect.objectContaining({
        table: 'sms_deliveries',
        request_id: 'msg-9',
        recipient: PHONE,
        provider: 'digits',
        status: 'sent',
        raw_dlr: {
          initial_send_response: expect.objectContaining({ path: '/api/Otp/Send', status: 1, segments: 1, price: 0.01 }),
          event_type: 'otp',
        },
      }),
    ]);
  });

  it.each([
    ['a refusal (success false)', 200, { success: false, message: 'Los SMS de texto libre no están habilitados' }],
    ['a 401', 401, { success: false, message: 'Credencial desconocida' }],
    ['success without an id', 200, { success: true, message: 'ok', data: {} }],
    ['an answer that is not JSON', 502, 'Bad Gateway'],
  ])('is not accepted on %s, and records nothing', async (_label, status, json) => {
    fetchMock.mockResolvedValue(
      typeof json === 'string' ? new Response(json, { status }) : answer(status, json),
    );
    const tracker = fakeTracker();
    const res = await sendSmsViaDigits({ phone: PHONE, body: 'x', code: '482915' }, { tracker: tracker as never });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(status);
    expect(tracker.rows).toEqual([]);
  });

  it('masks a phone number quoted in an error, in the result and in the logs', async () => {
    fetchMock.mockResolvedValue(answer(400, { success: false, message: `El número ${PHONE} no es válido` }));
    const res = await sendSmsViaDigits({ phone: PHONE, body: 'x', code: '482915' });
    expect(JSON.stringify(res)).not.toContain('5363555012');
    expect(JSON.stringify(res)).toContain('[number]');
    expect(logs.join('\n')).not.toContain('5363555012');
  });

  it('never logs the phone number the answer echoes', async () => {
    fetchMock.mockResolvedValue(accepted());
    await sendSmsViaDigits({ phone: PHONE, body: 'x', code: '482915' }, { tracker: fakeTracker() as never });
    expect(logs.join('\n')).not.toContain('5363555012');
    expect(logs.join('\n')).not.toContain('482915');
  });

  it('is not accepted on a network error', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    expect(await sendSmsViaDigits({ phone: PHONE, body: 'x', code: '482915' })).toEqual({
      ok: false,
      status: 0,
      error: 'fetch failed',
    });
  });

  it('passes the signal to fetch and says timeout when it was aborted', async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      expect(init.signal).toBe(controller.signal);
      controller.abort();
      throw new DOMException('The operation was aborted.', 'AbortError');
    });
    const res = await sendSmsViaDigits({ phone: PHONE, body: 'x', code: '482915' }, { signal: controller.signal });
    expect(res).toEqual({ ok: false, status: 0, error: 'timeout' });
  });

  it.each([['throws'], ['answers { error }']])('stays accepted when the sms_deliveries insert %s, and says so in the log', async (how) => {
    fetchMock.mockResolvedValue(accepted('msg-3'));
    const tracker = fakeTracker(how === 'throws' ? 'throw' : 'error');
    const res = await sendSmsViaDigits({ phone: PHONE, body: 'x', code: '482915' }, { tracker: tracker as never });
    expect(res.ok).toBe(true);
    expect(res.requestId).toBe('msg-3');
    const logged = logs.join('\n');
    expect(logged).toContain('sms_deliveries insert failed');
    expect(logged).not.toContain('5363555012');
  });

  it('masks the code and the phone when Digits quotes them, in the result and in the logs', async () => {
    fetchMock.mockResolvedValue(answer(400, { success: false, message: 'El codigo 482915 ya fue enviado a 5363555012 (63555012)' }));
    const res = await sendSmsViaDigits({ phone: PHONE, body: 'x', code: '482915' });
    const seen = JSON.stringify(res) + logs.join('\n');
    expect(seen).not.toContain('482915');
    expect(seen).not.toContain('63555012');
  });
});

describe('scrubDigitsText', () => {
  it.each([
    ['El codigo 482915 ya fue usado', 'El codigo [number] ya fue usado'],
    ['Numero +53-63-555-012 invalido', 'Numero [number] invalido'],
    ['Numero (+53) 63555012', 'Numero ([number]'],
    ['Numero +53 6355 5012', 'Numero [number]'],
    ['Saldo insuficiente', 'Saldo insuficiente'],
    ['Plantilla 12345 no existe', 'Plantilla 12345 no existe'],
  ])('%j -> %j', (text, expected) => {
    expect(scrubDigitsText(text, [])).toBe(expected);
  });

  it('replaces the phone and the code it is given, with or without + and 53', () => {
    expect(scrubDigitsText('a +5363555012 b 5363555012 c 63555012 d 4829', ['+5363555012', '4829'])).toBe(
      'a [number] b [number] c [number] d [number]',
    );
  });

  it('is null when there is no text', () => {
    expect(scrubDigitsText(undefined, [])).toBeNull();
    expect(scrubDigitsText({ a: 1 }, [])).toBeNull();
  });
});

describe('sendSmsViaDigits onAccepted', () => {
  it('is called with the message id before the sms_deliveries insert finishes', async () => {
    fetchMock.mockResolvedValue(accepted('msg-7'));
    const order: string[] = [];
    let release!: () => void;
    const tracker = {
      from: () => ({
        insert: () => {
          order.push('insert started');
          return new Promise((resolve) => {
            release = () => resolve({ error: null });
          });
        },
      }),
    };
    const sent = sendSmsViaDigits(
      { phone: PHONE, body: 'x', code: '482915' },
      { tracker: tracker as never, onAccepted: (r) => order.push(`accepted ${r.requestId}`) },
    );
    await vi.waitFor(() => expect(order).toEqual(['accepted msg-7', 'insert started']));
    release();
    expect((await sent).ok).toBe(true);
  });

  it('is not called when Digits refuses', async () => {
    fetchMock.mockResolvedValue(answer(400, { success: false, message: 'no' }));
    const onAccepted = vi.fn();
    await sendSmsViaDigits({ phone: PHONE, body: 'x', code: '482915' }, { onAccepted });
    expect(onAccepted).not.toHaveBeenCalled();
  });
});
