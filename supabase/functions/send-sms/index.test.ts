import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real send-sms handler. Replaced: supabase-js (esm.sh) with a fake client that records
// the sms_log rows, and the D7 sender, whose options are what these tests look at.
const d7 = vi.hoisted(() => ({ sendSmsViaD7: vi.fn() }));
vi.mock('../_shared/d7.ts', () => d7);

const db = vi.hoisted(() => ({ logged: [] as Array<Record<string, unknown>> }));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        db.logged.push(row);
        return { error: null };
      },
    }),
  }),
}));

const KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: KEY }),
};

let handler: (req: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (h: typeof handler) => {
      handler = h;
    },
  });
  await import('./index.ts');
});

beforeEach(() => {
  d7.sendSmsViaD7.mockReset();
  d7.sendSmsViaD7.mockResolvedValue({ ok: true, status: 200, requestId: 'req-1' });
  db.logged = [];
});

const send = (body: Record<string, unknown>, apikey = KEY) =>
  handler(
    new Request('https://example.supabase.co/functions/v1/send-sms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey },
      body: JSON.stringify({ phone: '+5355512345', body: 'TriciGo: hola', event_type: 'fleet_invite', ...body }),
    }),
  );

/** The options the handler gave the D7 sender. */
const d7Options = () => d7.sendSmsViaD7.mock.calls[0][2] as Record<string, unknown>;

describe('send-sms data coding', () => {
  it('asks D7 for text with gsm7: true', async () => {
    const res = await send({ gsm7: true });
    expect(res.status).toBe(200);
    expect(d7Options().dataCoding).toBe('text');
  });

  it('does not ask for it without the field', async () => {
    await send({});
    expect(d7Options()).toEqual({ tracker: expect.anything(), eventType: 'fleet_invite', signal: expect.any(AbortSignal), onAccepted: expect.any(Function) });
  });

  it.each([[false], [null], ['true'], [1], [{}]])('does not ask for it with gsm7: %j', async (gsm7) => {
    await send({ gsm7 });
    expect(d7Options()).toEqual({ tracker: expect.anything(), eventType: 'fleet_invite', signal: expect.any(AbortSignal), onAccepted: expect.any(Function) });
  });

  it('passes the phone and the text as they came', async () => {
    await send({ gsm7: true });
    expect(d7.sendSmsViaD7.mock.calls[0].slice(0, 2)).toEqual(['+5355512345', 'TriciGo: hola']);
  });

  it('writes the same sms_log row either way', async () => {
    await send({ gsm7: true });
    await send({});
    expect(db.logged).toHaveLength(2);
    expect(db.logged[0]).toEqual(db.logged[1]);
    expect(Object.keys(db.logged[0]).sort()).toEqual(
      ['event_type', 'message_body', 'phone', 'ride_id', 'status', 'twilio_sid', 'user_id'],
    );
  });

  it('stays internal: a wrong key is refused before anything is sent', async () => {
    const res = await send({ gsm7: true }, 'not-the-key');
    expect(res.status).toBe(401);
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
  });
});

describe('send-sms audit log', () => {
  it('keeps the request id of a rejected send in sms_log.twilio_sid', async () => {
    d7.sendSmsViaD7.mockResolvedValue({ ok: false, status: 200, requestId: 'req-rejected', error: 'blocked' });
    const res = await send({});
    expect(await res.json()).toEqual({ success: false, error: 'SMS provider failed' });
    expect(db.logged).toHaveLength(1);
    expect(db.logged[0]).toMatchObject({ twilio_sid: 'req-rejected', status: 'failed' });
  });
});

// TG-85: the delivery code reaches the recipient through this function
// (notify_delivery_recipient_on_accept → send-sms), with the number as
// delivery_details holds it. Rows saved before the app (#1354) and the trigger
// (00717) stored it in international form have 8 digits without +53, and D7 does
// not deliver those (the two texts of 2026-11-19 came back un_delivered).
describe('send-sms phone form (TG-85)', () => {
  const sentTo = () => d7.sendSmsViaD7.mock.calls[0][0];

  it('hands a Cuban number saved without +53 to the provider with +53', async () => {
    const res = await send({ phone: '50000000', event_type: 'delivery_recipient_notify' });
    expect(res.status).toBe(200);
    expect(sentTo()).toBe('+5350000000');
  });

  it('logs the number it texted, not the one it got', async () => {
    await send({ phone: ' 5123-4567 ', event_type: 'delivery_recipient_notify' });
    expect(db.logged).toHaveLength(1);
    expect(db.logged[0]).toMatchObject({ phone: '+5351234567' });
  });

  it('adds the + to a Cuban number saved as 53 and 8 digits', async () => {
    await send({ phone: '5363234567' });
    expect(sentTo()).toBe('+5363234567');
  });

  it('takes the separators out of a number from abroad', async () => {
    await send({ phone: '+1 (305) 555-0142' });
    expect(sentTo()).toBe('+13055550142');
  });

  it('leaves a number in international form as it is', async () => {
    await send({ phone: '+5355512345' });
    expect(sentTo()).toBe('+5355512345');
  });

  it('leaves anything else as it came, trimmed', async () => {
    await send({ phone: ' 5123456 ' });
    expect(sentTo()).toBe('5123456');
  });

  it('still refuses a request without a phone', async () => {
    const res = await send({ phone: '' });
    expect(res.status).toBe(400);
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
  });
});
