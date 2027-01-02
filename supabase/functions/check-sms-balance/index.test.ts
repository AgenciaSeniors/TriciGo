import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real check-sms-balance handler (TG-29, 00710). Replaced: supabase-js (esm.sh) with a
// fake client that keeps platform_config and sms_balance_samples in memory, fetch (D7's balance
// and send-email), and Deno.
const db = vi.hoisted(() => ({
  config: new Map<string, unknown>(),
  samples: [] as Array<{ taken_at: string; balance_usd: number }>,
  samplesMissing: false,
  // platform_config keys whose write fails (to test that a lost write is not a silent 200).
  failKeys: new Set<string>(),
  // The platform_config read answers with an error (PostgREST timeout, network).
  failRead: false,
}));

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table === 'platform_config') {
        return {
          select: () => ({
            in: async (_col: string, keys: string[]) =>
              db.failRead
                ? { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }
                : {
                  data: keys.filter((k) => db.config.has(k)).map((k) => ({ key: k, value: db.config.get(k) })),
                  error: null,
                },
          }),
          upsert: async (rows: Array<{ key: string; value: unknown }>) => {
            if (rows.some((r) => db.failKeys.has(r.key))) return { error: { code: '57014', message: 'timeout' } };
            for (const r of rows) db.config.set(r.key, r.value);
            return { error: null };
          },
        };
      }
      if (table === 'sms_balance_samples') {
        const missing = { code: '42P01', message: 'relation "sms_balance_samples" does not exist' };
        return {
          select: () => ({
            gte: (_col: string, since: string) => ({
              order: async () =>
                db.samplesMissing
                  ? { data: null, error: missing }
                  : {
                    data: db.samples.filter((s) => s.taken_at >= since).sort((a, b) => a.taken_at.localeCompare(b.taken_at)),
                    error: null,
                  },
            }),
          }),
          insert: async (row: { taken_at: string; balance_usd: number }) => {
            if (db.samplesMissing) return { error: missing };
            db.samples.push(row);
            return { error: null };
          },
          delete: () => ({
            lt: async (_col: string, before: string) => {
              db.samples = db.samples.filter((s) => s.taken_at >= before);
              return { error: null };
            },
          }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  }),
}));

const KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: KEY }),
  D7_API_TOKEN: 'd7-token',
};

let handler: (req: Request) => Promise<Response>;
let balance = 0;
let balanceCalls = 0;
let emails: Array<{ recipient_email: string; subject: string; template: string }> = [];
let sendEmailOk = true;

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (h: typeof handler) => {
      handler = h;
    },
  });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (String(url).startsWith('https://api.d7networks.com/messages/v1/balance')) {
      balanceCalls += 1;
      return new Response(JSON.stringify({ balance }), { status: 200 });
    }
    if (String(url).endsWith('/functions/v1/send-email')) {
      emails.push(JSON.parse(String(init?.body)));
      return new Response(sendEmailOk ? '{"success":true}' : 'boom', { status: sendEmailOk ? 200 : 500 });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  await import('./index.ts');
});

const NOW = Date.parse('2026-11-25T21:00:00Z');
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  db.config = new Map<string, unknown>([
    ['sms_balance_alert_usd', 20],
    ['business_notification_email', 'ops@example.com, dueño@example.com'],
  ]);
  db.samples = [];
  db.samplesMissing = false;
  db.failKeys = new Set();
  db.failRead = false;
  balanceCalls = 0;
  emails = [];
  sendEmailOk = true;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const run = async () => {
  const res = await handler(
    new Request('https://example.supabase.co/functions/v1/check-sms-balance', {
      method: 'POST',
      headers: { apikey: KEY },
    }),
  );
  return { status: res.status, body: await res.json() };
};

describe('check-sms-balance (TG-29)', () => {
  it('keeps one sample per run and prunes the ones older than 8 days', async () => {
    balance = 80;
    db.samples = [{ taken_at: at(9 * 24 * 60), balance_usd: 99 }, { taken_at: at(30), balance_usd: 80 }];
    await run();
    expect(db.samples.map((s) => s.taken_at)).toEqual([at(30), at(0)]);
    expect(db.samples[1].balance_usd).toBe(80);
  });

  it('a fast spend with money left is short, emails both recipients and records what it told', async () => {
    // $5 per hour, $12 left: 2.4 h.
    balance = 12;
    db.samples = [{ taken_at: at(60), balance_usd: 17 }, { taken_at: at(30), balance_usd: 14.5 }];
    db.config.set('sms_balance_status', 'ok');
    const { status, body } = await run();
    expect(status).toBe(200);
    expect(body.status).toBe('short');
    expect(body.burn_per_hour).toBeCloseTo(5);
    expect(emails.map((e) => e.recipient_email)).toEqual(['ops@example.com', 'dueño@example.com']);
    expect(emails[0].subject).toContain('se acaba en ~2.4 h');
    expect(db.config.get('sms_balance_status')).toBe('short');
    expect(db.config.get('sms_balance_alerted_status')).toBe('short');
    expect(db.config.get('sms_balance_alerted_at')).toBe(at(0));
    expect(String(db.config.get('sms_balance_detail'))).toContain('5.00 USD/h');
  });

  it('the 25-11 case: already low and alerted, the drop to zero emails at once', async () => {
    balance = 0.03;
    db.config.set('sms_balance_status', 'low');
    db.config.set('sms_balance_alerted_at', at(3 * 60));
    const { body } = await run();
    expect(body.status).toBe('empty');
    expect(body.alert).toBe('escalation');
    expect(emails[0].subject).toContain('D7 se quedó sin saldo');
  });

  // Digits goes first since 2026-12-25: nobody is told that people cannot sign in when only the reserve is empty.
  for (const [what, usd, samples, subject] of [
    ['empty', 0.03, [], '[TriciGo] D7, la reserva de los SMS, se quedó sin saldo ($0.03)'],
    ['short', 12, [{ taken_at: at(60), balance_usd: 17 }], '[TriciGo] El saldo de D7, la reserva de los SMS, se acaba en ~2.4 h'],
    ['low', 12, [], '[TriciGo] Saldo de D7 bajo ($12.00): es la reserva de los SMS'],
  ] as Array<[string, number, Array<{ taken_at: string; balance_usd: number }>, string]>) {
    it(`D7 as the reserve, ${what}: the email says that people still get in`, async () => {
      balance = usd;
      db.samples = samples;
      db.config.set('sms_balance_status', 'ok');
      db.config.set('sms_routes', { '+536': ['digits', 'd7'], default: ['digits', 'd7'] });
      const { body } = await run();
      expect(body.status).toBe(what);
      expect(emails[0].subject).toBe(subject);
      expect(emails[0].template).toContain('Los SMS salen primero por <b>Digits Cloud</b> y D7 es la reserva');
      expect(emails[0].template).toContain('app.d7networks.com');
      expect(emails[0].template).not.toMatch(/nadie puede iniciar|nadie podrá iniciar|recarga automática/);
    });
  }

  // The review of 00879 (R1): a prefix can go another way.
  it.each([
    [0.03, 'D7 se quedó sin saldo ($0.03): sin SMS para los +535'],
    [12, 'Saldo de D7 bajo ($12.00): sin SMS para los +535'],
  ])('a prefix that only has D7, at %s: the email says who is left without SMS', async (usd, subject) => {
    balance = usd;
    db.config.set('sms_balance_status', 'ok');
    db.config.set('sms_routes', { default: ['digits', 'd7'], '+535': ['d7'] });
    await run();
    expect(emails[0].subject).toBe(`[TriciGo] ${subject}`);
    expect(emails[0].template).toContain('Sin su saldo, <b>los +535</b> no reciben <b>ningún SMS</b>');
    expect(emails[0].template).toContain('Los demás siguen entrando por <b>Digits Cloud</b>');
    expect(emails[0].template).not.toContain('la gente sigue entrando');
  });

  it('a prefix with both, or one written wrong: the same email as with the table of today', async () => {
    const sent: unknown[] = [];
    for (const routes of [
      { default: ['digits', 'd7'], '+536': ['digits', 'd7'] },
      { default: ['digits', 'd7'], '+535': ['digits', 'd7'] },
      { default: ['digits', 'd7'], '535': ['d7'], '+5355512': ['d7'] },
    ]) {
      emails = [];
      db.config.clear();
      db.config.set('business_notification_email', 'ops@example.com');
      db.config.set('sms_balance_status', 'ok');
      db.config.set('sms_routes', routes);
      balance = 0.03;
      await run();
      sent.push([emails[0].subject, emails[0].template]);
    }
    expect(String(sent[0])).toContain('sin su saldo la gente sigue entrando');
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[2]).toEqual(sent[0]);
  });

  it('D7 first with Digits behind: people still get in, and it is not called the reserve', async () => {
    db.config.set('sms_balance_status', 'ok');
    db.config.set('sms_routes', { default: ['d7', 'digits'] });
    balance = 0.03;
    await run();
    expect(emails[0].subject).toBe('[TriciGo] D7 se quedó sin saldo ($0.03)');
    expect(emails[0].template).toContain('D7 manda primero todos los SMS y <b>Digits Cloud</b> es la reserva: sin su saldo la gente sigue entrando');
  });

  it('D7 alone, or a table that cannot be read: the email of before', async () => {
    for (const routes of [{ default: ['d7'] }, '{broken', undefined]) {
      emails = [];
      db.config.clear();
      db.config.set('business_notification_email', 'ops@example.com');
      db.config.set('sms_balance_status', 'ok');
      if (routes) db.config.set('sms_routes', routes);
      balance = 0.03;
      await run();
      expect(emails[0].subject).toBe('[TriciGo] D7 se quedó sin saldo ($0.03): los códigos de entrada no llegan');
    }
  });

  it('stays quiet while short again within 2 h of the last email', async () => {
    balance = 12;
    db.samples = [{ taken_at: at(60), balance_usd: 17 }];
    db.config.set('sms_balance_status', 'short');
    db.config.set('sms_balance_alerted_status', 'short');
    db.config.set('sms_balance_alerted_at', at(90));
    const { body } = await run();
    expect(body.alert).toBeNull();
    expect(emails).toEqual([]);
  });

  it('does not record the alert when no email went out', async () => {
    balance = 0;
    sendEmailOk = false;
    db.config.set('sms_balance_status', 'low');
    await run();
    expect(emails.length).toBe(2);
    expect(db.config.has('sms_balance_alerted_status')).toBe(false);
    expect(db.config.has('sms_balance_alerted_at')).toBe(false);
  });

  it('emails the recovery once', async () => {
    balance = 90;
    db.config.set('sms_balance_status', 'empty');
    db.config.set('sms_balance_alerted_status', 'empty');
    const first = await run();
    expect(first.body.alert).toBe('recovery');
    expect(emails[0].subject).toBe('[TriciGo] Saldo de SMS recuperado');
    emails = [];
    const second = await run();
    expect(second.body.alert).toBeNull();
    expect(emails).toEqual([]);
  });

  it('without the samples table it still classifies and alerts, and answers 502', async () => {
    db.samplesMissing = true;
    balance = 0.1;
    db.config.set('sms_balance_status', 'ok');
    const { status, body } = await run();
    expect(status).toBe(502);
    expect(body.error).toBe('persist_failed');
    expect(body.status).toBe('empty');
    expect(emails.length).toBe(2);
  });

  it('a lost alert stamp is a 502, not a silent 200', async () => {
    balance = 0;
    db.config.set('sms_balance_status', 'low');
    db.failKeys = new Set(['sms_balance_alerted_at']);
    const { status, body } = await run();
    expect(emails.length).toBe(2);
    expect(status).toBe(502);
    expect(body.detail.join(' ')).toContain('stamp');
  });

  it('a partial top-up after empty moves the baseline, so running short again emails', async () => {
    balance = 15;
    db.samples = [{ taken_at: at(30), balance_usd: 0.1 }];
    db.config.set('sms_balance_status', 'empty');
    db.config.set('sms_balance_alerted_status', 'empty');
    db.config.set('sms_balance_alerted_at', at(30));
    const first = await run();
    expect(first.body.status).toBe('low');
    expect(first.body.alert).toBeNull();
    expect(emails).toEqual([]);
    expect(db.config.get('sms_balance_alerted_status')).toBe('low');

    // An hour later the $15 is going at $10 an hour.
    vi.setSystemTime(NOW + 60 * 60_000);
    db.samples.push({ taken_at: new Date(NOW + 30 * 60_000).toISOString(), balance_usd: 10 });
    balance = 5;
    const second = await run();
    expect(second.body.status).toBe('short');
    expect(second.body.alert).toBe('escalation');
    expect(emails.length).toBe(2);
  });

  // Codex bot review of #1305: after a partial top-up the next email is the next time it gets worse,
  // not a reminder counted from an old email.
  it('a partial top-up restarts the reminders: none on that run nor on the next one', async () => {
    balance = 15;
    db.samples = [{ taken_at: at(30), balance_usd: 0.1 }];
    db.config.set('sms_balance_status', 'empty');
    db.config.set('sms_balance_alerted_status', 'empty');
    db.config.set('sms_balance_alerted_at', at(25 * 60));
    const first = await run();
    expect(first.body.status).toBe('low');
    expect(first.body.alert).toBeNull();
    expect(db.config.get('sms_balance_alerted_status')).toBe('low');
    expect(db.config.get('sms_balance_alerted_at')).toBe(at(0));

    vi.setSystemTime(NOW + 30 * 60_000);
    balance = 14.9;
    const second = await run();
    expect(second.body.status).toBe('low');
    expect(second.body.alert).toBeNull();
    expect(emails).toEqual([]);

    // 24 h after the top-up, still low: the reminder of 'low'.
    vi.setSystemTime(NOW + 24 * 60 * 60_000);
    db.samples = [];
    balance = 14;
    const third = await run();
    expect(third.body.alert).toBe('reminder');
    expect(emails.length).toBe(2);
  });

  it('a lost baseline stamp is a 502, not a silent 200', async () => {
    balance = 15;
    db.samples = [{ taken_at: at(30), balance_usd: 0.1 }];
    db.config.set('sms_balance_status', 'empty');
    db.config.set('sms_balance_alerted_status', 'empty');
    db.config.set('sms_balance_alerted_at', at(30));
    db.failKeys = new Set(['sms_balance_alerted_at']);
    const { status, body } = await run();
    expect(status).toBe(502);
    expect(body.detail.join(' ')).toContain('baseline');
  });

  it('the recovery email does not claim more than is true', async () => {
    balance = 100;
    db.config.set('sms_balance_status', 'short');
    db.config.set('sms_balance_alerted_status', 'short');
    await run();
    expect(emails[0].template).toContain('por encima del umbral y sin un gasto que lo agote pronto');
  });

  it('rejects a caller without the service key', async () => {
    const res = await handler(new Request('https://example.supabase.co/functions/v1/check-sms-balance', { method: 'POST' }));
    expect(res.status).toBe(401);
  });

  // Found reviewing check-digits-balance (TG-37): with the read failed, the defaults decided and
  // the run wrote a false status and alert baseline.
  it('a platform_config read that fails is a 502 before the balance is read, and nothing is written', async () => {
    db.config.set('sms_balance_status', 'empty');
    db.config.set('sms_balance_alerted_status', 'empty');
    db.failRead = true;
    balance = 80;
    const before = new Map(db.config);
    const { status, body } = await run();
    expect(status).toBe(502);
    expect(body.error).toBe('config_unavailable');
    expect(balanceCalls).toBe(0);
    expect(emails).toEqual([]);
    expect(db.samples).toEqual([]);
    expect(db.config).toEqual(before);
  });
});
