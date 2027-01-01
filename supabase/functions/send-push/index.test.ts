import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OFFERS_CHANNEL_READ_TIMEOUT_MS } from '../_shared/push-channels.ts';
import { newVapidKeys } from '../../../scripts/web-push/generate-vapid-keys.mjs';

// Runs the real send-push handler to check who may send which push (00642, marketing role).
// supabase-js (esm.sh) is replaced with a fake client: a session table for auth.getUser, a role
// per user, the device tokens in db.devices (none unless a test sets them, so nothing reaches
// Expo), the installs and push registrations the apps report (filtered as the query asks), and
// empty answers for everything else. fetch is stubbed so Expo calls are observed.
// The rate limiter is replaced too: it is DB-backed and imports supabase-js itself.

const db = vi.hoisted(() => ({
  sessions: {} as Record<string, string>,
  roles: {} as Record<string, string>,
  devices: [] as Array<{ push_token: string; platform: string }>,
  // What the channel of an offer is decided with (TG-40).
  reports: { app_opens: [], push_registration_status: [] } as Record<string, Array<Record<string, string | null>>>,
  reportReads: [] as string[],
  reportFailure: {} as Record<string, 'error' | 'throw' | 'never'>,
  inserts: [] as Array<{ table: string; rows: unknown }>,
  // The browsers that asked for notices (TG-18), and who opted out of what.
  browsers: [] as Array<{ id: string; user_id: string; endpoint: string; p256dh: string; auth: string }>,
  browserReads: 0,
  browserFailure: null as null | 'error' | 'never',
  preferences: [] as Array<Record<string, unknown>>,
}));

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => {
  function query(table: string) {
    let id: string | null = null;
    const isReport = table in db.reports;
    const filters: Array<(row: Record<string, string | null>) => boolean> = [];
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.in = (col: string, vals: string[]) => {
      filters.push((row) => vals.includes(String(row[col])));
      return q;
    };
    q.not = () => q;
    q.gte = (col: string, val: string) => {
      filters.push((row) => String(row[col]) >= val);
      return q;
    };
    q.abortSignal = () => q;
    q.eq = (col: string, val: string) => {
      if (col === 'id') id = val;
      filters.push((row) => row[col] === val);
      return q;
    };
    q.single = () =>
      Promise.resolve(
        table === 'users' && id && db.roles[id]
          ? { data: { role: db.roles[id] }, error: null }
          : { data: null, error: { message: 'no rows' } },
      );
    q.insert = (rows: unknown) => {
      db.inserts.push({ table, rows });
      return Promise.resolve({ data: null, error: null });
    };
    const answer = (): Promise<unknown> => {
      if (table === 'user_devices') {
        return Promise.resolve({ data: db.devices.map((d) => ({ user_id: TARGET, ...d })), error: null });
      }
      if (table === 'web_push_subscriptions') {
        db.browserReads += 1;
        if (db.browserFailure === 'error') return Promise.resolve({ data: null, error: { message: 'relation does not exist' } });
        if (db.browserFailure === 'never') return new Promise(() => {});
        return Promise.resolve({ data: db.browsers.filter((row) => filters.every((f) => f(row))), error: null });
      }
      if (table === 'notification_preferences') return Promise.resolve({ data: db.preferences, error: null });
      if (!isReport) return Promise.resolve({ data: [], error: null });
      db.reportReads.push(table);
      const failure = db.reportFailure[table];
      if (failure === 'error') return Promise.resolve({ data: null, error: { message: 'statement timeout' } });
      if (failure === 'throw') return Promise.reject(new Error('network down'));
      if (failure === 'never') return new Promise(() => {});
      return Promise.resolve({ data: db.reports[table].filter((row) => filters.every((f) => f(row))), error: null });
    };
    q.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => answer().then(ok, ko);
    return q;
  }
  return {
    createClient: () => ({
      auth: {
        getUser: (token: string) =>
          Promise.resolve(
            db.sessions[token]
              ? { data: { user: { id: db.sessions[token] } }, error: null }
              : { data: { user: null }, error: { message: 'invalid JWT' } },
          ),
      },
      from: (table: string) => query(table),
    }),
  };
});

vi.mock('../_shared/rate-limiter.ts', () => ({
  rateLimit: vi.fn(async () => ({ allowed: true, remaining: 29, retryAfterMs: 0 })),
  rateLimitResponse: vi.fn(() => new Response('{}', { status: 429 })),
}));

// Fake key material: same shape as a real secret key, not a credential.
const SERVICE_KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SERVICE_KEY }),
};

let handler: (req: Request) => Promise<Response>;
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{"data":[]}', { status: 200 }));

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (k: string) => env[k] },
    serve: (h: (req: Request) => Promise<Response>) => {
      handler = h;
    },
  });
  vi.stubGlobal('fetch', fetchMock);
  await import('./index.ts');
});

const ADMIN = '00000000-0000-4000-8000-0000000000a1';
const MARKETING = '00000000-0000-4000-8000-0000000000b1';
const OPERATOR = '00000000-0000-4000-8000-0000000000e1';
const CUSTOMER = '00000000-0000-4000-8000-0000000000c1';
const TARGET = '00000000-0000-4000-8000-0000000000d1';

beforeEach(() => {
  db.inserts.length = 0;
  db.devices = [];
  db.reports = { app_opens: [], push_registration_status: [] };
  db.reportReads.length = 0;
  db.reportFailure = {};
  db.browsers = [];
  db.browserReads = 0;
  db.browserFailure = null;
  db.preferences = [];
  delete env.VAPID_PUBLIC_KEY;
  delete env.VAPID_PRIVATE_KEY;
  fetchMock.mockClear();
  db.sessions = { 'jwt-admin': ADMIN, 'jwt-marketing': MARKETING, 'jwt-customer': CUSTOMER, 'jwt-operator': OPERATOR };
  db.roles = { [ADMIN]: 'admin', [MARKETING]: 'marketing', [CUSTOMER]: 'customer', [OPERATOR]: 'operator' };
});

const push = (token: string, category?: string) =>
  handler(
    new Request('https://example.supabase.co/functions/v1/send-push', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_ids: [TARGET], title: 'Hola', body: 'Cuerpo', ...(category ? { category } : {}) }),
    }),
  );

describe('send-push: who may send which push', () => {
  it.each(['campaign', 'announcement', 'promo', 'blog'])('marketing may send a %s push', async (category) => {
    const res = await push('jwt-marketing', category);
    expect(res.status).toBe(200);
    expect(db.inserts.map((i) => i.table)).toEqual(['notifications']);
  });

  it.each(['ride_offer', 'system', 'sos', 'payment'])('marketing may not send a %s push', async (category) => {
    const res = await push('jwt-marketing', category);
    expect(res.status).toBe(403);
    expect(db.inserts).toEqual([]);
  });

  // Uncategorized pushes are sendToUser's system notices (driver approval, documents). The
  // Notificaciones page's one-user push is an 'announcement', which the server allows (see the
  // tests above, which also target one user); the panel keeps that page admin-only.
  it("marketing may not send an uncategorized push (sendToUser's system notices)", async () => {
    const res = await push('jwt-marketing');
    expect(res.status).toBe(403);
    expect(db.inserts).toEqual([]);
  });

  it('an admin still sends any category', async () => {
    expect((await push('jwt-admin', 'system')).status).toBe(200);
    expect((await push('jwt-admin')).status).toBe(200);
  });

  it('a customer is still refused', async () => {
    expect((await push('jwt-customer', 'campaign')).status).toBe(403);
    expect(db.inserts).toEqual([]);
  });
});

// Internal calls (service key: database triggers, crons) carry no JWT and have no role.
// The category gate must never apply to them: ride offers depend on it.
const internalPush = (category?: string) =>
  handler(
    new Request('https://example.supabase.co/functions/v1/send-push', {
      method: 'POST',
      headers: { apikey: SERVICE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_ids: [TARGET], title: 'Hola', body: 'Cuerpo', ...(category ? { category } : {}) }),
    }),
  );

describe('send-push: internal calls', () => {
  it('a service-key call still sends a ride offer and saves it to the inbox', async () => {
    const res = await internalPush('ride_offer');
    expect(res.status).toBe(200);
    expect(db.inserts).toEqual([
      {
        table: 'notifications',
        rows: [{ user_id: TARGET, type: 'ride_offer', title: 'Hola', body: 'Cuerpo', data: { type: 'ride_offer' } }],
      },
    ]);
  });

  it('a service-key call still sends an uncategorized push, saved as system', async () => {
    const res = await internalPush();
    expect(res.status).toBe(200);
    expect(db.inserts).toEqual([
      { table: 'notifications', rows: [{ user_id: TARGET, type: 'system', title: 'Hola', body: 'Cuerpo', data: null }] },
    ]);
  });
});

// push_only (00739): the caller already wrote the inbox row, so a retry never adds another.
const pushOnly = (headers: Record<string, string>) =>
  handler(
    new Request('https://example.supabase.co/functions/v1/send-push', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: TARGET, title: 'Hola', body: 'Cuerpo', category: 'ride', push_only: true }),
    }),
  );

describe('send-push: push_only', () => {
  it('from the server: the push goes out and the inbox is left alone, with and without a phone', async () => {
    db.devices = [{ push_token: 'ExponentPushToken[a]', platform: 'ios' }];
    expect((await pushOnly({ apikey: SERVICE_KEY })).status).toBe(200);
    expect(fetchMock).toHaveBeenCalled();
    db.devices = [];
    expect((await pushOnly({ apikey: SERVICE_KEY })).status).toBe(200);
    expect(db.inserts).toEqual([]);
  });

  it('from anyone else it is ignored: the push is saved to the inbox as always', async () => {
    expect((await pushOnly({ Authorization: 'Bearer jwt-admin' })).status).toBe(200);
    expect(db.inserts.map((x) => x.table)).toEqual(['notifications']);
  });
});

// TG-40: a ride offer goes on its own Android channel, so a driver who mutes the other notices
// does not mute the offers too. Only when the driver's app has that channel (2.0.0 on): in an older
// one, with the app in the background or closed, the offer would stop popping up.
describe('send-push: Android channel', () => {
  const ANDROID = 'ExponentPushToken[android-1]';
  const IPHONE = 'ExponentPushToken[ios-1]';
  const sentBodies = () => fetchMock.mock.calls.map((call) => JSON.parse(String(call[1]?.body)));
  /** token -> channel of the visible pushes. */
  const channels = () =>
    Object.fromEntries(sentBodies().filter((b) => typeof b.title === 'string').map((b) => [b.to, b.channelId]));
  const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const opened = (app_version: string | null, over: Record<string, string | null> = {}) => ({
    user_id: TARGET, app: 'driver', platform: 'android', app_version, last_opened_at: daysAgo(1), ...over,
  });

  beforeEach(() => {
    db.devices = [{ push_token: ANDROID, platform: 'android' }];
    db.reports.push_registration_status = [{ user_id: TARGET, app: 'driver', outcome: 'registered' }];
    fetchMock.mockImplementation(async () => new Response('{"data":{"status":"ok"}}', { status: 200 }));
  });
  afterEach(() => {
    vi.useRealTimers();
    fetchMock.mockImplementation(async () => new Response('{"data":[]}', { status: 200 }));
  });

  it.each([
    ['2.0.0', [opened('2.0.0')], 'ride_offers'],
    ['1.8.1', [opened('1.8.1')], 'rides'],
    ['unknown: the app never reported an open', [], 'rides'],
    ['unknown: the open has no version', [opened(null)], 'rides'],
    ['2.0.0, but not opened for a month', [opened('2.0.0', { last_opened_at: daysAgo(31) })], 'rides'],
    ['two phones, 2.0.0 and 1.8.1', [opened('2.0.0'), opened('1.8.1', { last_opened_at: daysAgo(9) })], 'rides'],
    ['an old 1.8.1 install left behind', [opened('2.0.0'), opened('1.8.1', { last_opened_at: daysAgo(31) })], 'ride_offers'],
    ['only the rider app is 2.0.0', [opened('2.0.0', { app: 'client' })], 'rides'],
    ['2.0.0 on the iPhone, 1.8.1 on Android', [opened('2.0.0', { platform: 'ios' }), opened('1.8.1')], 'rides'],
    ['1.8.1 on the iPhone, 2.0.0 on Android', [opened('1.8.1', { platform: 'ios' }), opened('2.0.0')], 'ride_offers'],
    ['2.0.0 on the iPhone, unknown on Android', [opened('2.0.0', { platform: 'ios' })], 'rides'],
    ['2.0.0 of another driver', [opened('2.0.0', { user_id: ADMIN })], 'rides'],
  ])('ride offer, driver app %s', async (_name, opens, channel) => {
    db.reports.app_opens = opens;
    const res = await internalPush('ride_offer');
    expect(res.status).toBe(200);
    expect(channels()).toEqual({ [ANDROID]: channel });
  });

  it('keeps an offer on rides when only the rider app registered for pushes', async () => {
    db.reports.app_opens = [opened('2.0.0')];
    db.reports.push_registration_status = [
      { user_id: TARGET, app: 'driver', outcome: 'denied' },
      { user_id: TARGET, app: 'client', outcome: 'registered' },
    ];
    await internalPush('ride_offer');
    expect(channels()).toEqual({ [ANDROID]: 'rides' });
  });

  it.each([
    ['app_opens', 'error'],
    ['app_opens', 'throw'],
    ['push_registration_status', 'error'],
    ['push_registration_status', 'throw'],
  ] as const)('still sends the offer, on rides, when reading %s fails (%s)', async (table, failure) => {
    db.reports.app_opens = [opened('2.0.0')];
    db.reportFailure = { [table]: failure };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await internalPush('ride_offer');
    expect(await res.json()).toMatchObject({ sent: 1, failed: 0 });
    expect(channels()).toEqual({ [ANDROID]: 'rides' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('using rides'), failure === 'error' ? 'statement timeout' : 'network down');
    warn.mockRestore();
  });

  it('waits for the version no longer than the limit, then sends the offer on rides', async () => {
    vi.useFakeTimers();
    db.reports.app_opens = [opened('2.0.0')];
    db.reportFailure = { app_opens: 'never' };
    const pending = internalPush('ride_offer');
    await vi.advanceTimersByTimeAsync(OFFERS_CHANNEL_READ_TIMEOUT_MS - 1);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect((await pending).status).toBe(200);
    expect(channels()).toEqual({ [ANDROID]: 'rides' });
    expect(OFFERS_CHANNEL_READ_TIMEOUT_MS).toBeLessThanOrEqual(1000);
  });

  it('leaves the iPhone as it was, next to an Android phone with the channel', async () => {
    db.devices = [{ push_token: ANDROID, platform: 'android' }, { push_token: IPHONE, platform: 'ios' }];
    db.reports.app_opens = [opened('2.0.0')];
    await internalPush('ride_offer');
    expect(channels()).toEqual({ [ANDROID]: 'ride_offers', [IPHONE]: 'rides' });
  });

  it('an iPhone does not wait for the version', async () => {
    db.devices = [{ push_token: IPHONE, platform: 'ios' }];
    db.reportFailure = { app_opens: 'never' };
    vi.useFakeTimers();
    const pending = internalPush('ride_offer');
    await vi.advanceTimersByTimeAsync(0);
    expect(channels()).toEqual({ [IPHONE]: 'rides' });
    await vi.advanceTimersByTimeAsync(OFFERS_CHANNEL_READ_TIMEOUT_MS);
    expect((await pending).status).toBe(200);
  });

  // The silent message that opens the app names no channel: with one, or with a title, Android would
  // show it.
  it.each(['1.8.1', '2.0.0'])('the silent message that opens the app is the same with %s', async (version) => {
    db.reports.app_opens = [opened(version)];
    await internalPush('ride_offer');
    expect(sentBodies().filter((b) => b.title === undefined)).toEqual([
      { to: ANDROID, priority: 'high', data: { type: 'ride_offer_launch' } },
    ]);
  });

  it.each(['ride', 'ride_matching', 'system', undefined])('sends a %s push on rides, without reading the version', async (category) => {
    db.reports.app_opens = [opened('2.0.0')];
    await internalPush(category);
    expect(channels()).toEqual({ [ANDROID]: 'rides' });
    expect(db.reportReads).toEqual([]);
  });
});

// driver_keepalive (00694): the silent nudge that wakes a driver app the phone stopped. Data only,
// high priority, Android only, no visible notification and no inbox row.
const keepalive = (headers: Record<string, string>) =>
  handler(
    new Request('https://example.supabase.co/functions/v1/send-push', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_ids: [TARGET], category: 'driver_keepalive' }),
    }),
  );

describe('send-push: driver_keepalive', () => {
  it('sends a data-only, high-priority message to each Android token, with no title and no inbox row', async () => {
    db.devices = [
      { push_token: 'ExponentPushToken[android-1]', platform: 'android' },
      { push_token: 'ExponentPushToken[ios-1]', platform: 'ios' },
    ];
    fetchMock.mockImplementation(async () => new Response('{"data":{"status":"ok"}}', { status: 200 }));
    const res = await keepalive({ apikey: SERVICE_KEY });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: 1, failed: 0, total_tokens: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(sent).toEqual({ to: 'ExponentPushToken[android-1]', priority: 'high', data: { type: 'driver_keepalive' } });
    expect(db.inserts).toEqual([]);
    fetchMock.mockImplementation(async () => new Response('{"data":[]}', { status: 200 }));
  });

  it('sends nothing to a driver with no Android device', async () => {
    db.devices = [{ push_token: 'ExponentPushToken[ios-1]', platform: 'ios' }];
    const res = await keepalive({ apikey: SERVICE_KEY });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: 0, failed: 0, total_tokens: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.inserts).toEqual([]);
  });

  it('is refused to anyone but the server, admins included', async () => {
    db.devices = [{ push_token: 'ExponentPushToken[android-1]', platform: 'android' }];
    const res = await keepalive({ Authorization: 'Bearer jwt-admin' });
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.inserts).toEqual([]);
  });
});

// A marketing push may carry only the data keys the panel's content pushes send. Other keys
// (event, ride_id…) reach the apps, which react to them on receipt and navigate on tap.
const contentPush = (headers: Record<string, string>) =>
  handler(
    new Request('https://example.supabase.co/functions/v1/send-push', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_ids: [TARGET],
        title: 'Hola',
        body: 'Cuerpo',
        category: 'campaign',
        data: { event: 'ride_assigned', ride_id: 'r1', deep_link: '/x' },
      }),
    }),
  );

const inboxRow = (data: Record<string, string>) => [
  { table: 'notifications', rows: [{ user_id: TARGET, type: 'campaign', title: 'Hola', body: 'Cuerpo', data }] },
];

const expoData = () => {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('https://exp.host/--/api/v2/push/send');
  return JSON.parse(String(init?.body)).data as Record<string, string>;
};

describe('send-push: data a push may carry', () => {
  const ALL_KEYS = { event: 'ride_assigned', ride_id: 'r1', deep_link: '/x', type: 'campaign' };

  it('marketing: the inbox row and the Expo payload carry only the content keys', async () => {
    db.devices = [{ push_token: 'ExponentPushToken[test]', platform: 'android' }];
    const res = await contentPush({ Authorization: 'Bearer jwt-marketing' });
    expect(res.status).toBe(200);
    expect(expoData()).toEqual({ deep_link: '/x', type: 'campaign' });
    expect(db.inserts).toEqual(inboxRow({ deep_link: '/x', type: 'campaign' }));
  });

  it('marketing: the inbox row is filtered too when the user has no device', async () => {
    const res = await contentPush({ Authorization: 'Bearer jwt-marketing' });
    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.inserts).toEqual(inboxRow({ deep_link: '/x', type: 'campaign' }));
  });

  it('an admin keeps every key, as before', async () => {
    db.devices = [{ push_token: 'ExponentPushToken[test]', platform: 'android' }];
    const res = await contentPush({ Authorization: 'Bearer jwt-admin' });
    expect(res.status).toBe(200);
    expect(expoData()).toEqual(ALL_KEYS);
    expect(db.inserts).toEqual(inboxRow(ALL_KEYS));
  });

  it('an internal call keeps every key, as before', async () => {
    db.devices = [{ push_token: 'ExponentPushToken[test]', platform: 'android' }];
    const res = await contentPush({ apikey: SERVICE_KEY });
    expect(res.status).toBe(200);
    expect(expoData()).toEqual(ALL_KEYS);
    expect(db.inserts).toEqual(inboxRow(ALL_KEYS));
  });
});

// 00673: the operator pushes one person from Notificaciones: only 'announcement', exactly one
// recipient, no data. send-push writes the history row (the panel cannot: notification_log is
// admin-only to write) and answers logged: true so the panel does not write it again.
const operatorPush = (userIds: string[], category: string | undefined, data?: Record<string, string>) =>
  handler(
    new Request('https://example.supabase.co/functions/v1/send-push', {
      method: 'POST',
      headers: { Authorization: 'Bearer jwt-operator', 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_ids: userIds, title: 'Hola', body: 'Cuerpo', ...(category ? { category } : {}), ...(data ? { data } : {}) }),
    }),
  );

const logRow = (sentCount: number) => ({
  table: 'notification_log',
  rows: { title: 'Hola', body: 'Cuerpo', target_type: 'user', target_user_id: TARGET, sent_by: OPERATOR, sent_count: sentCount },
});

describe('send-push: the operator', () => {
  it('sends one announcement to one person, with no data, and writes the history row', async () => {
    db.devices = [{ push_token: 'ExponentPushToken[test]', platform: 'android' }];
    fetchMock.mockResolvedValueOnce(new Response('{"data":{"status":"ok"}}', { status: 200 }));
    const res = await operatorPush([TARGET], 'announcement', { event: 'ride_assigned', ride_id: 'r1', deep_link: '/x' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 1, logged: true });
    expect(expoData()).toEqual({ type: 'announcement' });
    expect(db.inserts).toEqual([
      { table: 'notifications', rows: [{ user_id: TARGET, type: 'announcement', title: 'Hola', body: 'Cuerpo', data: { type: 'announcement' } }] },
      logRow(1),
    ]);
  });

  it('writes the history row when the person has no device', async () => {
    const res = await operatorPush([TARGET], 'announcement');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 0, logged: true });
    expect(db.inserts.map((i) => i.table)).toEqual(['notifications', 'notification_log']);
    expect(db.inserts[1]).toEqual(logRow(0));
  });

  it('may not push two people, or one person twice', async () => {
    expect((await operatorPush([TARGET, ADMIN], 'announcement')).status).toBe(403);
    expect((await operatorPush([TARGET, TARGET], 'announcement')).status).toBe(403);
    expect(db.inserts).toEqual([]);
  });

  it.each(['campaign', 'promo', 'system', 'ride', undefined])('may not send a %s push', async (category) => {
    expect((await operatorPush([TARGET], category)).status).toBe(403);
    expect(db.inserts).toEqual([]);
  });

  it('an admin push writes no history row: the panel writes it', async () => {
    const res = await push('jwt-admin', 'announcement');
    expect(res.status).toBe(200);
    expect((await res.json()).logged).toBeUndefined();
    expect(db.inserts.map((i) => i.table)).toEqual(['notifications']);
  });
});

// TG-18: the browsers that asked for notices on tricigo.com. What one message looks like is tested in
// _shared/web-push.test.ts; here, who gets it and that the phones never notice.
describe('send-push: browsers', () => {
  const PHONE = 'ExponentPushToken[a]';
  const EXPO = 'https://exp.host/--/api/v2/push/send';
  const DESK = 'https://fcm.googleapis.com/fcm/send/desk';
  let background: Promise<unknown>[];

  async function aBrowserOf(user_id: string, endpoint: string) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    db.browsers.push({
      id: endpoint,
      user_id,
      endpoint,
      p256dh: Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url'),
      auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url'),
    });
  }
  const sentTo = () => fetchMock.mock.calls.map(([url]) => url);

  beforeEach(async () => {
    Object.assign(env, newVapidKeys());
    background = [];
    vi.stubGlobal('EdgeRuntime', { waitUntil: (work: Promise<unknown>) => { background.push(work); } });
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await aBrowserOf(TARGET, DESK);
    fetchMock.mockImplementation(async (url) => (url === EXPO
      ? new Response('{"data":{"status":"ok"}}', { status: 200 })
      : new Response(null, { status: 201 })));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    // Only these: the handler and fetch are stubbed once for the whole file.
    delete (globalThis as { EdgeRuntime?: unknown }).EdgeRuntime;
    fetchMock.mockImplementation(async () => new Response('{"data":[]}', { status: 200 }));
  });

  it('someone with no phone gets it in the browser, and once in the inbox', async () => {
    const res = await internalPush('ride');
    await Promise.all(background);
    expect(sentTo()).toEqual([DESK]);
    // The answer counts phones, as before: the crons and the panel read it.
    expect(await res.json()).toMatchObject({ sent: 0, failed: 0, message: 'No devices found' });
    expect(db.inserts.map((i) => i.table)).toEqual(['notifications']);
  });

  it('someone with both gets both, and the count is the one of the phones', async () => {
    db.devices = [{ push_token: PHONE, platform: 'ios' }];
    const res = await internalPush('ride');
    await Promise.all(background);
    expect(sentTo().sort()).toEqual([EXPO, DESK].sort());
    expect(await res.json()).toMatchObject({ sent: 1, failed: 0, total_tokens: 1 });
  });

  it('nobody else gets it', async () => {
    await aBrowserOf(ADMIN, 'https://fcm.googleapis.com/fcm/send/somebody-else');
    await internalPush('ride');
    await Promise.all(background);
    expect(sentTo()).toEqual([DESK]);
  });

  it('who turned the category off gets nothing, in the browser either', async () => {
    db.preferences = [{ user_id: TARGET, ride_updates: false }];
    await internalPush('ride');
    await Promise.all(background);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a push that only the server may write to the inbox goes to the browser too', async () => {
    await pushOnly({ apikey: SERVICE_KEY });
    await Promise.all(background);
    expect(sentTo()).toEqual([DESK]);
  });

  it('a call that is refused writes to no browser', async () => {
    expect((await push('jwt-customer', 'campaign')).status).toBe(403);
    expect((await push('jwt-marketing', 'ride')).status).toBe(403);
    expect(background).toEqual([]);
    expect(db.browserReads).toBe(0);
  });

  it.each(['error', 'never'] as const)('the phones and the answer do not wait for the browsers nor fail with them (%s)', async (failure) => {
    db.devices = [{ push_token: PHONE, platform: 'ios' }];
    db.browserFailure = failure;
    const res = await internalPush('ride');
    expect(await res.json()).toMatchObject({ sent: 1, failed: 0 });
    await vi.waitFor(() => expect(db.browserReads).toBe(1));
    expect(sentTo()).toEqual([EXPO]);
    expect(db.inserts.map((i) => i.table)).toEqual(['notifications']);
  });

  it('without the keys it is as if there were no browsers', async () => {
    delete env.VAPID_PRIVATE_KEY;
    db.devices = [{ push_token: PHONE, platform: 'ios' }];
    const res = await internalPush('ride');
    await Promise.all(background);
    expect(res.status).toBe(200);
    expect(db.browserReads).toBe(0);
    expect(sentTo()).toEqual([EXPO]);
  });

  describe('the key the site subscribes with', () => {
    const ask = async () => (await handler(new Request('https://example.supabase.co/functions/v1/send-push'))).json();

    it('is the public one, for anybody', async () => {
      const said = await ask();
      expect(said).toEqual({ vapid_public_key: env.VAPID_PUBLIC_KEY });
      expect(JSON.stringify(said)).not.toContain(env.VAPID_PRIVATE_KEY);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('is null while there is none: the site does not offer the notices', async () => {
      delete env.VAPID_PRIVATE_KEY;
      expect(await ask()).toEqual({ vapid_public_key: null });
    });
  });
});
