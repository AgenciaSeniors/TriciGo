import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The real proxy-health and the real mint-netopia-proxy-credential, which gives the apps their credential.
// Replaced: supabase-js (platform_config in memory), the rate limiter, fetch (np-proxy and the email) and Deno.connect.
type Row = { key: string; value: unknown };
const db = vi.hoisted(() => ({ config: {} as Record<string, unknown>, unreadable: false }));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }) },
    from: (table: string) => {
      if (table !== 'platform_config') throw new Error(`Unexpected table: ${table}`);
      return {
        select: () => ({
          in: async (_column: string, keys: string[]) => (db.unreadable
            ? { data: null, error: { message: 'timeout' } }
            : { data: keys.filter((key) => key in db.config).map((key) => ({ key, value: db.config[key] })), error: null }),
        }),
        upsert: async (rows: Row | Row[]) => {
          for (const { key, value } of [rows].flat()) db.config[key] = value;
          return { error: null };
        },
      };
    },
  }),
}));
vi.mock('../_shared/rate-limiter.ts', () => ({ rateLimit: async () => ({ allowed: true }) }));

const SERVICE_KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const START = Date.parse('2027-01-02T12:00:00Z');
const MINUTE = 60_000;
const env: Record<string, string | undefined> = {};
type Handler = (req: Request) => Promise<Response>;
let health: Handler;
let mint: Handler;
/** What answers at the port: a status line, or null when it is closed. */
let squid: string | null;
let npProxy: number | null;
let dialed: { address: unknown; request: string }[];
let mails: { to: string[]; subject: string; html: string }[];

beforeAll(async () => {
  let served: Handler;
  vi.stubGlobal('Deno', {
    env: { get: (key: string) => env[key] },
    serve: (handler: Handler) => { served = handler; },
    connect: async (address: unknown) => {
      const call = { address, request: '' };
      dialed.push(call);
      if (squid === null) throw new Error('Connection refused (os error 111)');
      const answer = new TextEncoder().encode(`${squid}\r\n\r\n`);
      return {
        write: async (bytes: Uint8Array) => { call.request += new TextDecoder().decode(bytes); return bytes.length; },
        read: async (into: Uint8Array) => { into.set(answer); return answer.length; },
        close: () => {},
      };
    },
  });
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://tricigo.com/np-proxy/') {
      if (npProxy === null) throw new Error('unreachable');
      return new Response('', { status: npProxy });
    }
    if (url === 'https://api.resend.com/emails') {
      mails.push(JSON.parse(String(init?.body)));
      return new Response('{}');
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });
  await import('./index.ts');
  health = served!;
  await import('../mint-netopia-proxy-credential/index.ts');
  mint = served!;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  for (const key of Object.keys(env)) delete env[key];
  Object.assign(env, {
    SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'test-anon',
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: SERVICE_KEY }), RESEND_API_KEY: 'test-resend',
    PROXY_HEALTH_SECRET: 'test-watchdog', NETOPIA_PROXY_HMAC_SECRET: 'test-only-tunnel-secret',
  });
  db.unreadable = false;
  db.config = { netopia_proxy_enabled: true, netopia_proxy_alert_after_s: '600', business_notification_email: 'ops@example.com' };
  squid = 'HTTP/1.1 200 Connection established';
  npProxy = 404;
  dialed = []; mails = [];
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const at = (minutes: number) => vi.setSystemTime(START + minutes * MINUTE);
async function probe() {
  const res = await health(new Request('https://example.supabase.co/functions/v1/proxy-health?probe=1', { method: 'POST', headers: { apikey: SERVICE_KEY }, body: '{}' }));
  expect(res.status).toBe(200);
  return res.json();
}
/** The report of the VPS, which tries the tunnel from inside. */
async function watchdog(squidState = 'ok') {
  await health(new Request('https://example.supabase.co/functions/v1/proxy-health', {
    method: 'POST', headers: { 'x-proxy-alert-secret': 'test-watchdog' },
    body: JSON.stringify({ source: 'vps-watchdog', status: squidState, squid_http: squidState === 'ok' ? '200' : '000', npproxy_http: '404', squid_state: squidState, npproxy_state: 'ok' }),
  }));
}
const layer = (suffix = '') => db.config[`netopia_proxy_health_tunnel_public${suffix}`];

describe('the payment tunnel, seen from the internet', () => {
  it('asks at the address the apps get, with the credential the apps get', async () => {
    for (const address of [{}, { NETOPIA_PROXY_HOST: 'tunnel.example.com', NETOPIA_PROXY_PORT: '14000' }]) {
      Object.assign(env, address);
      const app = await (await mint(new Request('https://example.supabase.co/functions/v1/mint-netopia-proxy-credential', { method: 'POST', headers: { Authorization: 'Bearer test' } }))).json();
      dialed = [];
      await probe();
      expect(dialed.map((d) => d.address)).toEqual([{ hostname: app.host, port: app.port }]);
      expect(dialed[0].request).toContain(`\r\nProxy-Authorization: Basic ${btoa(`${app.username}:${app.password}`)}\r\n`);
    }
  });

  it('an open tunnel is ok and sends nothing', async () => {
    expect((await probe()).layers).toEqual({ edge: 'ok', tunnel_public: 'ok' });
    expect([layer(), layer('_alerted')]).toEqual(['ok', 'false']);
    expect(mails).toEqual([]);
  });

  // What happened from August to January: the watchdog of the VPS said ok and no phone could get in.
  it('a closed port is one email after ten minutes, although the watchdog says ok, and another when it opens', async () => {
    squid = null;
    for (const minute of [0, 5, 10, 15, 20]) {
      at(minute);
      await watchdog('ok');
      await probe();
      expect(mails).toHaveLength(minute < 10 ? 0 : 1);
    }
    expect(mails[0].to).toEqual(['ops@example.com']);
    expect(mails[0].subject).toBe('🔴 [TriciGo] Pagos NETOPIA: el túnel no funciona desde internet');
    expect(mails[0].html).toContain('firewalld');
    expect(mails[0].html).toMatch(/Túnel desde internet<\/td><td[^>]*>000</);
    expect(db.config.netopia_proxy_health).toBe('down');

    squid = 'HTTP/1.1 200 Connection established';
    at(25);
    await probe();
    expect(mails).toHaveLength(2);
    expect(mails[1].subject).toBe('🟢 [TriciGo] Pagos NETOPIA: tunnel_public recuperado');
    expect(db.config.netopia_proxy_health).toBe('ok');
  });

  it.each([
    ['HTTP/1.1 407 Proxy Authentication Required', 'config', 'el túnel rechaza la credencial de las apps', 'NETOPIA_PROXY_HMAC_SECRET'],
    ['HTTP/1.1 503 Service Unavailable', 'upstream', 'el túnel no llega a NETOPIA', 'No reinicies nada'],
  ])('«%s» is %s, and the email says what to look at', async (line, state, subject, text) => {
    squid = line;
    await probe();
    at(10);
    await probe();
    expect(layer()).toBe(state);
    expect(mails.map((m) => m.subject)).toEqual([`🔴 [TriciGo] Pagos NETOPIA: ${subject}`]);
    expect(mails[0].html).toContain(text);
  });

  it('without the secret nothing is dialed, and that is a matter of settings', async () => {
    delete env.NETOPIA_PROXY_HMAC_SECRET;
    expect((await probe()).layers.tunnel_public).toBe('config');
    expect(dialed).toEqual([]);
  });

  it('never writes the secret nor the credential', async () => {
    squid = null;
    await probe();
    at(10);
    const answer = JSON.stringify(await probe());
    const token = /Basic (\S+)/.exec(dialed.map((d) => d.request).join('')) ?? [];
    expect(token).toEqual([]);
    for (const text of [answer, JSON.stringify(db.config), JSON.stringify(mails)]) expect(text).not.toMatch(/test-only-tunnel-secret|Basic /);
  });
});

describe('one incident, one email', () => {
  it('a squid that is not ok is told by the watchdog, not twice', async () => {
    squid = null;
    for (const minute of [0, 5, 10, 15]) { at(minute); await watchdog('down'); await probe(); }
    expect(mails.map((m) => m.subject)).toEqual(['🔴 [TriciGo] Pagos NETOPIA: squid caído en el VPS']);
    // squid is back and the port is still closed: now it is the tunnel.
    at(20);
    await watchdog('ok');
    await probe();
    expect(mails.map((m) => m.subject).slice(1)).toEqual(['🟢 [TriciGo] Pagos NETOPIA: squid recuperado', '🔴 [TriciGo] Pagos NETOPIA: el túnel no funciona desde internet']);
  });

  it('an old word of a watchdog that went silent does not hide it', async () => {
    await watchdog('down');
    squid = null;
    for (const minute of [20, 25, 30]) { at(minute); await probe(); }
    expect(mails.map((m) => m.subject)).toEqual(['🔴 [TriciGo] Pagos NETOPIA: el túnel no funciona desde internet']);
  });

  it('when Supabase does not reach the VPS at all, only the VPS is told', async () => {
    squid = null; npProxy = null;
    for (const minute of [0, 5, 10]) { at(minute); await probe(); }
    expect(mails.map((m) => m.subject)).toEqual(['🔴 [TriciGo] Pagos NETOPIA: VPS inaccesible desde internet']);
  });
});

describe('the switch of the tunnel', () => {
  it('turned off, a closed port is not a problem, and nobody gets a «recuperado»', async () => {
    squid = null;
    await probe();
    at(10);
    await probe();
    expect(mails).toHaveLength(1);
    db.config.netopia_proxy_enabled = false;
    for (const minute of [15, 20, 30]) {
      at(minute);
      expect(await probe()).toMatchObject({ layers: { edge: 'ok' }, rollup: 'ok' });
      expect([layer(), layer('_since'), layer('_alerted')]).toEqual(['off', '', 'false']);
    }
    expect(mails).toHaveLength(1);
  });

  it('turned on again, the ten minutes start over', async () => {
    db.config.netopia_proxy_enabled = false;
    squid = null;
    await probe();
    db.config.netopia_proxy_enabled = true;
    at(30);
    await probe();
    expect(layer('_since')).toBe(new Date(START + 30 * MINUTE).toISOString());
    expect(mails).toEqual([]);
  });

  it('when the settings cannot be read, the layer stays as it was', async () => {
    squid = null;
    await probe();
    at(10);
    await probe();
    db.unreadable = true;
    at(15);
    await probe();
    expect([layer(), layer('_alerted')]).toEqual(['down', 'true']);
    expect(mails).toHaveLength(1);
  });
});

it('the report of the VPS does not touch the layer of the internet', async () => {
  await watchdog('ok');
  expect(layer()).toBeUndefined();
  expect(dialed).toEqual([]);
});
