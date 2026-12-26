import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real send-email handler. Two things are replaced:
//  - the rate limiter: it is DB-backed (check_rate_limit RPC) and imports supabase-js
//    from esm.sh, which vitest cannot load. The test decides whether the bucket is full;
//  - fetch, so nothing reaches Resend.
const limiter = vi.hoisted(() => ({
  rateLimit: vi.fn(),
  rateLimitResponse: vi.fn(
    (retryAfterMs: number) =>
      new Response(JSON.stringify({ error: 'Too many requests. Try again later.' }), {
        status: 429,
        headers: { 'Retry-After': String(Math.ceil(retryAfterMs / 1000)) },
      }),
  ),
}));
vi.mock('../_shared/rate-limiter.ts', () => limiter);

// index.ts reads Deno.env and calls Deno.serve while it loads, so Deno is
// stubbed in vi.hoisted, which runs before the static import below.
const { SERVICE_KEY, served } = vi.hoisted(() => {
  // Fake key material: same shape as a real secret key, not a credential.
  const SERVICE_KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
  const env: Record<string, string> = {
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: SERVICE_KEY }),
    RESEND_API_KEY: 're_test_not_a_key',
  };
  const served: { handler?: (req: Request) => Promise<Response> } = {};
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (h: (req: Request) => Promise<Response>) => {
      served.handler = h;
    },
  });
  return { SERVICE_KEY, served };
});

// Keep this import static. In a beforeAll, loading the handler and its 20
// e-mail templates took 8 to 11 s when every package's suite ran in parallel,
// at or past the 10 s hook timeout.
import './index.ts';

// Fake too: SERVICE_KEY with its last character changed.
const NEAR_MISS_KEY = 'sb_secret_TESTtestTESTtestTESTtest02';
const PG_NET_IP = '44.234.196.74'; // every database trigger and cron leaves from here
const OUTSIDE_IP = '203.0.113.7'; // TEST-NET-3

const resend = vi.fn(
  async () =>
    new Response(JSON.stringify({ id: 'email_test_1' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
);

const handler = (req: Request) => served.handler!(req);

beforeAll(() => {
  vi.stubGlobal('fetch', resend);
});

beforeEach(() => {
  limiter.rateLimit.mockReset();
  limiter.rateLimitResponse.mockClear();
  resend.mockClear();
});

function bucket(allowed: boolean) {
  limiter.rateLimit.mockResolvedValue({ allowed, remaining: 0, retryAfterMs: allowed ? 0 : 30_000 });
}

// A raw-HTML alert, like the watchdog and support e-mails the database queues.
function sendEmail(headers: Record<string, string>): Request {
  return new Request('https://example.supabase.co/functions/v1/send-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      template: '<p>Hola {{name}}</p>',
      data: { name: 'Ana' },
      recipient_email: 'alertas@example.com',
      subject: 'Prueba',
    }),
  });
}

describe('send-email rate limit', () => {
  it('sends a call that carries the service key even when its IP bucket is full', async () => {
    bucket(false);

    const res = await handler(
      sendEmail({ apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'x-forwarded-for': PG_NET_IP }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, email_id: 'email_test_1' });
    expect(limiter.rateLimit).not.toHaveBeenCalled();
    expect(resend).toHaveBeenCalledTimes(1);
  });

  it('also skips the limiter when the service key only comes as a Bearer token', async () => {
    bucket(false);

    const res = await handler(sendEmail({ Authorization: `Bearer ${SERVICE_KEY}`, 'x-forwarded-for': PG_NET_IP }));

    expect(res.status).toBe(200);
    expect(limiter.rateLimit).not.toHaveBeenCalled();
    expect(resend).toHaveBeenCalledTimes(1);
  });

  it('still answers 429 to a caller without a key once its IP bucket is full', async () => {
    bucket(false);

    const res = await handler(sendEmail({ 'x-forwarded-for': OUTSIDE_IP }));

    expect(res.status).toBe(429);
    expect(limiter.rateLimit).toHaveBeenCalledWith(`send-email:${OUTSIDE_IP}`, 10, 60_000);
    expect(limiter.rateLimitResponse).toHaveBeenCalledWith(30_000);
    expect(resend).not.toHaveBeenCalled();
  });

  it('counts a near-miss key against the limiter and rejects it with 401', async () => {
    bucket(true);

    const res = await handler(
      sendEmail({ apikey: NEAR_MISS_KEY, Authorization: `Bearer ${NEAR_MISS_KEY}`, 'x-forwarded-for': OUTSIDE_IP }),
    );

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Forbidden: send-email is internal-only' });
    expect(limiter.rateLimit).toHaveBeenCalledTimes(1);
    expect(limiter.rateLimit).toHaveBeenCalledWith(`send-email:${OUTSIDE_IP}`, 10, 60_000);
    expect(resend).not.toHaveBeenCalled();
  });

  it('reads the key the same way as the auth check: a wrong apikey wins over a valid Bearer', async () => {
    bucket(true);

    const res = await handler(
      sendEmail({ apikey: NEAR_MISS_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'x-forwarded-for': OUTSIDE_IP }),
    );

    expect(res.status).toBe(401);
    expect(limiter.rateLimit).toHaveBeenCalledTimes(1);
    expect(resend).not.toHaveBeenCalled();
  });
});

// The driver's two e-mails (TG-3, 00724): the triggers send only the template key and the data.
describe('send-email unsubscribe headers', () => {
  const sendWith = async (list_unsubscribe?: unknown) => {
    bucket(true);
    const res = await handler(new Request('https://example.supabase.co/functions/v1/send-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SERVICE_KEY },
      body: JSON.stringify({ template: 'win_back', data: { days_since_last_ride: 9 }, recipient_email: 'ana@example.com', list_unsubscribe }),
    }));
    expect(res.status).toBe(200);
    const [, init] = resend.mock.calls[0] as unknown as [string, { body: string }];
    return JSON.parse(init.body).headers;
  };

  it('puts the address of a marketing e-mail in the headers that mail apps read', async () => {
    const url = 'https://example.supabase.co/functions/v1/marketing-unsubscribe?u=1&t=2';
    expect(await sendWith(url)).toEqual({ 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  });

  it.each([[undefined], ['https://x.co>\r\nBcc: a@x.co'], ['mailto:a@x.co'], [7]])('sends without them otherwise: %j', async (value) => {
    expect(await sendWith(value)).toBeUndefined();
  });
});

describe('send-email driver templates', () => {
  function templateEmail(template: string, data: Record<string, unknown>): Request {
    return new Request('https://example.supabase.co/functions/v1/send-email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        'x-forwarded-for': PG_NET_IP,
      },
      body: JSON.stringify({ template, data, recipient_email: 'conductor@example.com' }),
    });
  }

  /** What send-email posted to Resend. */
  function sent(): { subject: string; html: string; to: string } {
    const init = (resend.mock.calls[0] as unknown as [string, RequestInit])[1];
    return JSON.parse(String(init.body));
  }

  /** The Subject header back to text (send-email encodes non-ASCII subjects as RFC 2047). */
  function subject(raw: string): string {
    const m = /^=\?UTF-8\?B\?(.+)\?=$/.exec(raw);
    return m ? new TextDecoder().decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0))) : raw;
  }

  it('sends the driver welcome with its own subject', async () => {
    const res = await handler(templateEmail('driver_welcome', { full_name: 'Ana' }));

    expect(res.status).toBe(200);
    expect(resend).toHaveBeenCalledTimes(1);
    const mail = sent();
    expect(mail.to).toBe('conductor@example.com');
    expect(subject(mail.subject)).toBe('Recibimos tu solicitud para conducir con TriciGo');
    expect(mail.html).toContain('Recibimos tu solicitud');
  });

  it('sends a re-approval with the re-approval subject, and a first approval with the bonus', async () => {
    await handler(templateEmail('driver_approved', { full_name: 'Ana', first_approval: false, bonus_cup: 0 }));
    expect(subject(sent().subject)).toBe('Tu cuenta TriciGo Conductor está aprobada de nuevo');

    resend.mockClear();
    await handler(templateEmail('driver_approved', { full_name: 'Ana', first_approval: true, bonus_cup: 1000 }));
    const mail = sent();
    expect(subject(mail.subject)).toBe('¡Tu cuenta TriciGo Conductor fue aprobada!');
    expect(mail.html).toContain('1,000 CUP');
  });
});

describe('send-email: the automatic ride receipt (00817)', () => {
  it('turns what the database recorded into the lines of the price, in the language of the rider', async () => {
    const payloads = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../tests/00817/payloads.json', import.meta.url)), 'utf8'),
    ) as Record<string, unknown>;
    const res = await handler(new Request('https://example.supabase.co/functions/v1/send-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SERVICE_KEY },
      body: JSON.stringify(payloads['stops, raise, discounts, waiting, rain and a wallet that falls short, en']),
    }));
    expect(res.status).toBe(200);
    const sent = JSON.parse(String((resend.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as { subject: string; html: string };
    expect(sent.subject).toBe('Your TriciGo ride receipt');
    expect(sent.html).toContain('Stops surcharge');
    expect(sent.html).toContain('9,837 CUP');
  });
});
