import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real send-ride-receipt handler. Replaced: supabase-js (esm.sh) by a fake client
// that answers from `db`, the rate limiter (the test decides which buckets are full) and
// fetch (the relay to send-email is observed, and the test decides its answer).
// The amounts of the receipt are in index.fare.test.ts.
const limiter = vi.hoisted(() => ({ rateLimit: vi.fn() }));
vi.mock('../_shared/rate-limiter.ts', () => limiter);

interface Ride {
  id: string;
  status: string;
  customer_id: string;
  driver_id: string | null;
  completed_at: string | null;
  final_fare_cup: number | null;
}

const db = vi.hoisted(() => ({
  user: null as { id: string } | null,
  rides: [] as Ride[],
  drivers: [] as { id: string; user_id: string }[],
  mailable: new Map<string, string>(),
  mailableError: null as { message: string } | null,
  receipt: { pickup_address: 'Capitolio', final_fare: 2400 } as Record<string, unknown> | null,
  driverReceipt: { gross_fare: 2400, commission_rate: 0.15, commission_amount: 360, tip_amount: 100, net_earnings: 2140 },
  rpcCalls: [] as { fn: string; args: unknown }[],
}));

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => {
  function query(table: string) {
    const filters: Record<string, unknown> = {};
    const q: Record<string, unknown> = {};
    let columns: string[] = [];
    q.select = (selected: string) => {
      columns = selected.split(',').map((column) => column.trim());
      return q;
    };
    q.eq = (col: string, val: unknown) => {
      filters[col] = val;
      return q;
    };
    // The price's own reads (snapshots, stops, subsidy): this ride has none of them.
    q.order = q.limit = () => q;
    q.then = (resolve: (answer: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
    q.maybeSingle = async () => {
      const rows: Record<string, unknown>[] =
        table === 'rides' ? (db.rides as unknown as Record<string, unknown>[]) :
        table === 'driver_profiles' ? (db.drivers as unknown as Record<string, unknown>[]) : [];
      const row = rows.find((r) => Object.entries(filters).every(([k, v]) => r[k] === v));
      return { data: row ? Object.fromEntries(columns.map((column) => [column, row[column]])) : null, error: null };
    };
    return q;
  }
  return {
    createClient: () => ({
      auth: {
        getUser: async () =>
          db.user
            ? { data: { user: db.user }, error: null }
            : { data: { user: null }, error: { message: 'invalid JWT' } },
      },
      from: (table: string) => query(table),
      rpc: async (fn: string, args: Record<string, unknown>) => {
        db.rpcCalls.push({ fn, args });
        if (fn === 'mailable_user_emails') {
          if (db.mailableError) return { data: null, error: db.mailableError };
          const ids = args.p_user_ids as string[];
          return {
            data: ids.filter((id) => db.mailable.has(id)).map((id) => ({ user_id: id, email: db.mailable.get(id) })),
            error: null,
          };
        }
        if (fn === '_ride_driver_receipt_email_data') return { data: db.driverReceipt, error: null };
        if (fn === '_ride_receipt_email_data') return { data: db.receipt, error: null };
        return { data: null, error: { message: `unknown rpc ${fn}` } };
      },
    }),
  };
});

// Fake key material: same shape as a real secret key, not a credential.
const SERVICE_KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const RIDER = '00000000-0000-4000-8000-0000000000a1';
const DRIVER_USER = '00000000-0000-4000-8000-0000000000a2';
const STRANGER = '00000000-0000-4000-8000-0000000000a3';
const DRIVER_PROFILE = '00000000-0000-4000-8000-0000000000d1';
const RIDE = '00000000-0000-4000-8000-0000000000b1';
const CLIENT_IP = '152.206.10.20';

const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_test',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SERVICE_KEY }),
};

const relay = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));

let handler: (req: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (h: typeof handler) => {
      handler = h;
    },
  });
  vi.stubGlobal('fetch', relay);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await import('./index.ts');
});

beforeEach(() => {
  limiter.rateLimit.mockReset();
  buckets();
  relay.mockReset();
  relay.mockImplementation(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
  db.user = { id: RIDER };
  db.rides = [{ id: RIDE, status: 'completed', customer_id: RIDER, driver_id: DRIVER_PROFILE,
    completed_at: '2026-12-12T15:00:00Z', final_fare_cup: 2400 }];
  db.drivers = [{ id: DRIVER_PROFILE, user_id: DRIVER_USER }];
  db.mailable = new Map([
    [RIDER, 'rider@example.com'],
    [DRIVER_USER, 'driver@example.com'],
  ]);
  db.mailableError = null;
  db.receipt = { pickup_address: 'Capitolio', final_fare: 2400 };
  db.rpcCalls = [];
});

function buckets(...full: string[]) {
  limiter.rateLimit.mockImplementation(async (key: string) => {
    const allowed = !full.some((prefix) => key.startsWith(prefix));
    return { allowed, remaining: allowed ? 1 : 0, retryAfterMs: allowed ? 0 : 1_200_000, source: 'db' };
  });
}

function ask(body: unknown = { ride_id: RIDE }, auth = 'Bearer user.jwt.token'): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'x-forwarded-for': `${CLIENT_IP}, 10.0.0.1` };
  if (auth) headers.Authorization = auth;
  return new Request('https://example.supabase.co/functions/v1/send-ride-receipt', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

function relayed(): { url: string; headers: Record<string, string>; body: Record<string, unknown> } {
  const [url, init] = relay.mock.calls[0] as unknown as [string, RequestInit];
  return { url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
}

describe('send-ride-receipt', () => {
  it('mails the rider the receipt data of the ride, with the service key', async () => {
    const res = await handler(ask());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: true });
    expect(relay).toHaveBeenCalledTimes(1);
    const sent = relayed();
    expect(sent.url).toBe('https://example.supabase.co/functions/v1/send-email');
    expect(sent.headers.Authorization).toBe(`Bearer ${SERVICE_KEY}`);
    expect(sent.body).toMatchObject({
      template: 'ride_receipt',
      recipient_email: 'rider@example.com',
      data: { pickup_address: 'Capitolio', final_fare: 2400 },
    });
    expect(db.rpcCalls).toContainEqual({ fn: '_ride_receipt_email_data', args: { p_ride_id: RIDE } });
  });

  it('mails the driver of the ride at the driver\'s own address', async () => {
    db.user = { id: DRIVER_USER };
    const res = await handler(ask());
    expect(res.status).toBe(200);
    expect(relayed().body).toMatchObject({
      template: 'ride_driver_receipt', recipient_email: 'driver@example.com', data: db.driverReceipt,
    });
    expect(db.rpcCalls).toContainEqual({ fn: '_ride_driver_receipt_email_data', args: { p_ride_id: RIDE } });
    expect(db.rpcCalls.some((c) => c.fn === '_ride_receipt_email_data')).toBe(false);
  });

  it.each([
    [undefined, 'ride_receipt'], ['driver', 'ride_driver_receipt'], ['rider', 'ride_receipt'],
  ])('a caller with both roles requests %s and gets %s', async (role, template) => {
    db.drivers[0].user_id = RIDER;
    const res = await handler(ask({ ride_id: RIDE, ...(role ? { role } : {}) }));
    expect(res.status).toBe(200);
    expect(relayed().body).toMatchObject({ template, recipient_email: 'rider@example.com' });
  });

  it.each([['driver', RIDER], ['rider', DRIVER_USER]])('refuses role %s for the other party', async (role, id) => {
    db.user = { id };
    const res = await handler(ask({ ride_id: RIDE, role }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ sent: false, error: 'ride_not_found' });
    expect(relay).not.toHaveBeenCalled();
    expect(db.rpcCalls).toEqual([]);
  });

  it.each(['x', null, 1, {}, []].map((role) => [role]))('refuses invalid role %j', async (role) => {
    const res = await handler(ask({ ride_id: RIDE, role }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ sent: false, error: 'invalid_role' });
    expect(relay).not.toHaveBeenCalled();
  });

  it('accepts a disputed ride (completed, under review)', async () => {
    db.rides[0].status = 'disputed';
    const res = await handler(ask());
    expect(res.status).toBe(200);
  });

  describe('R1-01: receipts require evidence of a charge after authorization', () => {
    const callers = [
      { id: RIDER, role: undefined, name: 'rider default' },
      { id: DRIVER_USER, role: undefined, name: 'driver default' },
      { id: RIDER, role: 'rider', name: 'rider explicit' },
      { id: DRIVER_USER, role: 'driver', name: 'driver explicit' },
    ];
    const missingEvidence = [
      { name: 'both charge fields', completed_at: null, final_fare_cup: null },
      { name: 'completion time', completed_at: null, final_fare_cup: 2400 },
      { name: 'final fare', completed_at: '2026-12-12T15:00:00Z', final_fare_cup: null },
    ];
    for (const caller of callers) {
      for (const status of ['disputed', 'completed']) {
        it.each(missingEvidence)(`R1-01: rejects ${caller.name}, ${status}, missing $name`, async (evidence) => {
          db.user = { id: caller.id };
          Object.assign(db.rides[0], { status, completed_at: evidence.completed_at, final_fare_cup: evidence.final_fare_cup });
          const res = await handler(ask({ ride_id: RIDE, role: caller.role }));
          expect(res.status).toBe(409);
          expect(await res.json()).toEqual({ sent: false, error: 'ride_not_finished' });
          expect(relay).not.toHaveBeenCalled();
          // Reject before looking up an email address or building either receipt.
          expect(db.rpcCalls).toEqual([]);
        });

        it.each([2400, 0])(`R1-01: accepts ${caller.name}, charged ${status}, fare %i`, async (fare) => {
          db.user = { id: caller.id };
          Object.assign(db.rides[0], { status, final_fare_cup: fare });
          const res = await handler(ask({ ride_id: RIDE, role: caller.role }));
          expect(res.status).toBe(200);
          expect(await res.json()).toEqual({ sent: true });
          expect(relay).toHaveBeenCalledTimes(1);
          expect(relayed().body.template).toBe(caller.id === RIDER ? 'ride_receipt' : 'ride_driver_receipt');
        });
      }
    }

    it.each(['disputed', 'completed'])('R1-01: hides an uncharged %s ride from a stranger', async (status) => {
      db.user = { id: STRANGER };
      Object.assign(db.rides[0], { status, completed_at: null, final_fare_cup: null });
      const res = await handler(ask());
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ sent: false, error: 'ride_not_found' });
      expect(relay).not.toHaveBeenCalled();
      expect(db.rpcCalls).toEqual([]);
    });
  });

  it('refuses a request without a session', async () => {
    db.user = null;
    const res = await handler(ask(undefined, ''));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ sent: false, error: 'unauthorized' });
    const res2 = await handler(ask());
    expect(res2.status).toBe(401);
    expect(relay).not.toHaveBeenCalled();
    expect(limiter.rateLimit).not.toHaveBeenCalled();
  });

  it('answers a stranger as if the ride did not exist, and sends nothing', async () => {
    db.user = { id: STRANGER };
    db.mailable.set(STRANGER, 'stranger@example.com');
    const res = await handler(ask());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ sent: false, error: 'ride_not_found' });
    expect(relay).not.toHaveBeenCalled();
    expect(db.rpcCalls.some((c) => c.fn === '_ride_receipt_email_data')).toBe(false);
  });

  it('refuses a ride that does not exist and a ride_id that is not a uuid', async () => {
    db.rides = [];
    expect((await handler(ask())).status).toBe(404);
    const bad = await handler(ask({ ride_id: "x' OR 1=1" }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ sent: false, error: 'invalid_ride_id' });
    expect(relay).not.toHaveBeenCalled();
  });

  it.each(['searching', 'accepted', 'in_progress', 'arrived_at_destination', 'canceled'])(
    'refuses a %s ride: it has no receipt',
    async (status) => {
      db.rides[0].status = status;
      const res = await handler(ask());
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ sent: false, error: 'ride_not_finished' });
      expect(relay).not.toHaveBeenCalled();
    },
  );

  it('returns internal when the proven-address lookup fails and sends nothing', async () => {
    db.mailableError = { message: 'database temporarily unavailable' };
    const errors = console.error as unknown as ReturnType<typeof vi.fn>;
    errors.mockClear();
    const res = await handler(ask());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ sent: false, error: 'internal' });
    expect(relay).not.toHaveBeenCalled();
    expect(db.rpcCalls).toEqual([{ fn: 'mailable_user_emails', args: { p_user_ids: [RIDER] } }]);
    expect(errors).toHaveBeenCalled();
  });

  it('sends nothing without a proven address', async () => {
    db.mailable.delete(RIDER);
    const res = await handler(ask());
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ sent: false, error: 'no_proven_email' });
    expect(relay).not.toHaveBeenCalled();
  });

  it.each([['pt', 'pt'], ['en-US', 'en'], ['fr', 'es'], [undefined, 'es'], [{ evil: 1 }, 'es']])(
    'asks for the receipt in the language of the app (%j is %s)',
    async (locale, language) => {
      expect((await handler(ask({ ride_id: RIDE, locale }))).status).toBe(200);
      const { body } = relayed();
      expect(body.locale).toBe(language);
      expect(body.data).toMatchObject({ locale: language });
      // The template writes the subject in that language.
      expect(body).not.toHaveProperty('subject');
    },
  );

  it('ignores an address or data sent by the client', async () => {
    const res = await handler(ask({ ride_id: RIDE, recipient_email: 'evil@example.com', data: { final_fare: 1 } }));
    expect(res.status).toBe(200);
    expect(relayed().body.recipient_email).toBe('rider@example.com');
    expect((relayed().body.data as Record<string, unknown>).final_fare).toBe(2400);
  });

  it('counts the user and the client IP after the session check', async () => {
    await handler(ask());
    expect(limiter.rateLimit).toHaveBeenCalledWith(`ride-receipt:${RIDER}`, 5, 3_600_000);
    expect(limiter.rateLimit).toHaveBeenCalledWith(`ride-receipt-ip:${CLIENT_IP}`, 10, 3_600_000);
  });

  it.each(['ride-receipt:', 'ride-receipt-ip:'])('stops at the %s limit and sends nothing', async (prefix) => {
    buckets(prefix);
    const res = await handler(ask());
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('1200');
    expect(await res.json()).toEqual({ sent: false, error: 'rate_limited' });
    expect(relay).not.toHaveBeenCalled();
  });

  it('says not sent when send-email refuses', async () => {
    relay.mockImplementation(async () => new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }));
    const res = await handler(ask());
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ sent: false, error: 'send_failed' });
  });

  it('says not sent when send-email answers 200 without success', async () => {
    relay.mockImplementation(async () => new Response(JSON.stringify({ success: false }), { status: 200 }));
    expect((await handler(ask())).status).toBe(502);
  });

  it('says not sent when send-email cannot be reached', async () => {
    relay.mockImplementation(async () => {
      throw new TypeError('network');
    });
    expect((await handler(ask())).status).toBe(502);
  });

  it('never logs the address', async () => {
    const errors = console.error as unknown as ReturnType<typeof vi.fn>;
    errors.mockClear();
    relay.mockImplementation(async () => new Response('{}', { status: 500 }));
    await handler(ask());
    expect(errors).toHaveBeenCalled();
    expect(JSON.stringify(errors.mock.calls)).not.toContain('rider@example.com');
  });
});
