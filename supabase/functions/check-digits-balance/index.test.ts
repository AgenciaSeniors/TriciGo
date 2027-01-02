import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveSmsChain } from '../_shared/sms.ts';

// Runs the real check-digits-balance handler (TG-37). Replaced: supabase-js (esm.sh) with a fake
// client that keeps platform_config in memory, fetch (Digits' balance and send-email), and Deno.
const db = vi.hoisted(() => ({
  config: new Map<string, unknown>(),
  // platform_config keys whose write fails (to test that a lost write is not a silent 200).
  failKeys: new Set<string>(),
  // The platform_config read answers with an error (PostgREST timeout, network).
  failRead: false,
}));

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table !== 'platform_config') throw new Error(`unexpected table ${table}`);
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
    },
  }),
}));

const KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: KEY }),
  DIGITS_PUBLIC_KEY: 'pk_test',
  DIGITS_SECRET_KEY: 'sk_test',
};

let handler: (req: Request) => Promise<Response>;
let balance: unknown = 0;
let balanceStatus = 200;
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
    if (String(url) === 'https://api.totp.digits-cloud.com/api/Account/Balance') {
      balanceCalls += 1;
      return new Response(JSON.stringify({ success: balanceStatus === 200, data: { spendableCredit: balance } }), { status: balanceStatus });
    }
    if (String(url).endsWith('/functions/v1/send-email')) {
      emails.push(JSON.parse(String(init?.body)));
      return new Response(sendEmailOk ? '{"success":true}' : 'boom', { status: sendEmailOk ? 200 : 500 });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  await import('./index.ts');
});

const NOW = Date.parse('2026-12-09T12:20:00Z');
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  db.config = new Map<string, unknown>([
    ['business_notification_email', 'ops@example.com, dueño@example.com'],
  ]);
  db.failKeys = new Set();
  db.failRead = false;
  emails = [];
  sendEmailOk = true;
  balance = 10.39;
  balanceStatus = 200;
  balanceCalls = 0;
  env.DIGITS_PUBLIC_KEY = 'pk_test';
  env.DIGITS_SECRET_KEY = 'sk_test';
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const run = async () => {
  const res = await handler(
    new Request('https://example.supabase.co/functions/v1/check-digits-balance', {
      method: 'POST',
      headers: { apikey: KEY },
    }),
  );
  return { status: res.status, body: await res.json() };
};

describe('check-digits-balance (TG-37)', () => {
  it('rejects a caller without the service key, before reading anything', async () => {
    const res = await handler(new Request('https://example.supabase.co/functions/v1/check-digits-balance', { method: 'POST' }));
    expect(res.status).toBe(401);
    expect(balanceCalls).toBe(0);
  });

  it('without the Digits keys answers 503 and writes nothing', async () => {
    delete env.DIGITS_SECRET_KEY;
    const { status, body } = await run();
    expect(status).toBe(503);
    expect(body.error).toBe('digits_not_configured');
    expect(balanceCalls).toBe(0);
    expect([...db.config.keys()]).toEqual(['business_notification_email']);
  });

  it('a balance it cannot read is a 502 with the error, and the status stays', async () => {
    balanceStatus = 401;
    db.config.set('sms_digits_balance_status', 'low');
    const { status, body } = await run();
    expect(status).toBe(502);
    expect(body.error).toBe('balance_unavailable');
    expect(db.config.get('sms_digits_balance_error')).toBe('2026-12-09T12:20:00.000Z · http_401');
    expect(String(db.config.get('sms_digits_balance_error'))).not.toContain('sk_test');
    expect(db.config.get('sms_digits_balance_status')).toBe('low');
    expect(emails).toEqual([]);
  });

  it('a healthy balance is ok, records the reading and sends nothing', async () => {
    const { status, body } = await run();
    expect(status).toBe(200);
    expect(body.status).toBe('ok');
    expect(body.alert).toBeNull();
    expect(emails).toEqual([]);
    expect(db.config.get('sms_digits_balance_usd')).toBe(10.39);
    expect(db.config.get('sms_digits_balance_at')).toBe(at(0));
    expect(db.config.get('sms_digits_balance_status')).toBe('ok');
    expect(db.config.get('sms_digits_balance_detail')).toBe('saldo 10.39 USD · aviso por debajo de 3 USD');
    expect(db.config.get('sms_digits_balance_error')).toBe('');
  });

  it('a balance given as a numeric string is read', async () => {
    balance = '2.50';
    const { body } = await run();
    expect(body.balance).toBe(2.5);
    expect(body.status).toBe('low');
  });

  it('dropping below the threshold emails every recipient and records what it told', async () => {
    db.config.set('sms_digits_balance_status', 'ok');
    db.config.set('sms_digits_balance_usd', 3.4);
    db.config.set('sms_digits_balance_at', at(30));
    balance = 2.9;
    const { status, body } = await run();
    expect(status).toBe(200);
    expect(body.status).toBe('low');
    expect(body.alert).toBe('escalation');
    expect(emails.map((e) => e.recipient_email)).toEqual(['ops@example.com', 'dueño@example.com']);
    expect(emails[0].subject).toBe('[TriciGo] Saldo de Digits bajo: recarga antes de que los +536 dejen de recibir el código');
    expect(emails[0].template).toContain('$2.90');
    expect(emails[0].template).toContain('portal.totp.digits-cloud.com');
    expect(db.config.get('sms_digits_balance_alerted_status')).toBe('low');
    expect(db.config.get('sms_digits_balance_alerted_at')).toBe(at(0));
  });

  it('the thresholds come from platform_config', async () => {
    db.config.set('sms_digits_balance_alert_usd', 15);
    db.config.set('sms_digits_balance_empty_usd', '11');
    const { body } = await run();
    expect(body.threshold_usd).toBe(15);
    expect(body.status).toBe('empty');
  });

  it('empty emails at once, and the subject says the +536 get no code', async () => {
    db.config.set('sms_digits_balance_status', 'low');
    db.config.set('sms_digits_balance_alerted_status', 'low');
    db.config.set('sms_digits_balance_alerted_at', at(3 * 60));
    balance = 0.05;
    const { body } = await run();
    expect(body.status).toBe('empty');
    expect(body.alert).toBe('escalation');
    expect(emails[0].subject).toBe('[TriciGo] Digits se quedó sin saldo ($0.05): los +536 no reciben el código');
  });

  // Digits goes first for every number since 2026-12-25.
  it('Digits first, with D7 behind: who is left without SMS', async () => {
    db.config.set('sms_digits_balance_status', 'ok');
    db.config.set('sms_routes', '{"default": ["digits", "d7"]}');
    balance = 0.05;
    const { body } = await run();
    expect(body.status).toBe('empty');
    expect(emails[0].subject).toBe('[TriciGo] Digits, el proveedor principal de los SMS, se quedó sin saldo ($0.05)');
    expect(emails[0].template).toContain('Digits manda <b>todos</b> los SMS.');
    expect(emails[0].template).toContain('nadie con un +536 puede entrar por teléfono');
    expect(emails[0].template).toContain('los demás dependen del saldo de D7');
  });

  // The review of 00879 (R1): a prefix can go another way.
  it.each([
    // It does not go by Digits: they lose nothing, and Digits does not send everything.
    [{ default: ['digits', 'd7'], '+535': ['d7'] }, 'Digits manda primero los SMS de <b>todos los números, salvo los +535</b>.', 'nadie con un +536 puede entrar'],
    [{ default: ['digits', 'd7'], '+535': ['digits'] }, 'Digits manda <b>todos</b> los SMS.', '<b>los +535 y +536</b> no tienen otro proveedor que les llegue'],
    [{ default: ['digits'], '+535': ['digits', 'd7'] }, 'Digits manda <b>todos</b> los SMS.', '<b>todos los números, salvo los +535</b> no tienen otro proveedor'],
    [{ default: ['digits', 'd7'], '+535': ['digits', 'd7'], '535': ['digits'] }, 'Digits manda <b>todos</b> los SMS.', 'nadie con un +536 puede entrar'],
    // Without D7, the +536 have nobody: they do not wait for Digits, and only the +5363 do.
    [{ default: ['digits', 'd7'], '+536': ['d7'], '+5363': ['digits'] }, 'Digits manda primero los SMS de <b>todos los números, salvo los +536, salvo los +5363</b>.', '<b>los +5363</b> no tienen otro proveedor que les llegue'],
  ])('a prefix that goes another way: %j', async (routes, sends, left) => {
    db.config.set('sms_digits_balance_status', 'ok');
    db.config.set('sms_routes', routes);
    balance = 0.05;
    await run();
    expect(emails[0].subject).toBe('[TriciGo] Digits, el proveedor principal de los SMS, se quedó sin saldo ($0.05)');
    expect(emails[0].template).toContain(sends);
    expect(emails[0].template).toContain(left);
  });

  // The review of 00879 found one table after another where the email was wrong, so here are all of them: every chain
  // for the rest, for a prefix, and for the +536, which D7 does not reach, with one of theirs apart.
  it('with any table of routes, says that somebody is left without SMS only when it is so', async () => {
    const chains = [['d7'], ['digits'], ['d7', 'digits'], ['digits', 'd7']];
    const wrong: string[] = [];
    let tables = 0;
    for (const rest of chains) for (const a of [null, ...chains]) for (const b of [null, ...chains]) for (const c of [null, ...chains]) {
      const routes = { default: rest, ...(a && { '+535': a }), ...(b && { '+536': b }), ...(c && { '+5363': c }) };
      const left = ['+12025550140', '+5351234567', '+5361234567', '+5363123456'].some((phone) => {
        const ways = resolveSmsChain(routes, phone).filter((p) => p !== 'd7' || !phone.startsWith('+536'));
        return ways.length > 0 && ways.every((p) => p === 'digits');
      });
      for (const usd of [0.05, 2.9]) {
        tables += 1;
        emails.length = 0;
        db.config.clear();
        db.config.set('business_notification_email', 'equipo@example.invalid');
        db.config.set('sms_digits_balance_status', 'ok');
        db.config.set('sms_routes', routes);
        balance = usd;
        await run();
        const { subject, template } = emails[0];
        const says = /no tienen otro proveedor que les llegue|nadie con un \+536 (puede|podrá)|nadie puede entrar/.test(template);
        const named = /sin SMS para|\+536 (no|dejen)/.test(subject);
        if (says !== left || (named && !left) || /<b><\/b>|para $|undefined/.test(subject + template)) wrong.push(`${JSON.stringify(routes)} ${usd}: ${subject}`);
      }
    }
    expect(tables).toBe(1000);
    expect(wrong).toEqual([]);
  });

  it('D7 first, and a prefix that only has Digits: the subject says who', async () => {
    db.config.set('sms_digits_balance_status', 'ok');
    db.config.set('sms_routes', { default: ['d7', 'digits'], '+535': ['digits'] });
    balance = 0.05;
    await run();
    expect(emails[0].subject).toBe('[TriciGo] Digits se quedó sin saldo ($0.05): sin SMS para los +535 y +536');
    expect(emails[0].template).toContain('Digits manda primero los SMS de <b>los +535</b>.');
  });

  it('Digits alone: nobody can get in', async () => {
    db.config.set('sms_digits_balance_status', 'ok');
    db.config.set('sms_routes', { default: ['digits'] });
    balance = 2.9;
    const { body } = await run();
    expect(body.status).toBe('low');
    expect(emails[0].subject).toBe('[TriciGo] Saldo de Digits bajo ($2.90): es el proveedor principal de los SMS');
    expect(emails[0].template).toContain('no hay otro proveedor: <b>nadie puede entrar por teléfono</b>');
    expect(emails[0].template).not.toContain('D7');
  });

  it('stays quiet while low within the reminder interval, and reminds after it', async () => {
    db.config.set('sms_digits_balance_status', 'low');
    db.config.set('sms_digits_balance_alerted_status', 'low');
    db.config.set('sms_digits_balance_alerted_at', at(23 * 60));
    db.config.set('sms_digits_balance_usd', 2.5);
    db.config.set('sms_digits_balance_at', at(30));
    balance = 2.4;
    const quiet = await run();
    expect(quiet.body.alert).toBeNull();
    expect(emails).toEqual([]);

    vi.setSystemTime(NOW + 61 * 60_000);
    const reminder = await run();
    expect(reminder.body.alert).toBe('reminder');
    expect(emails[0].subject).toBe('[TriciGo] Saldo de Digits SIGUE bajo ($2.40): recarga');
  });

  it('does not record the alert when no email went out', async () => {
    db.config.set('sms_digits_balance_status', 'ok');
    sendEmailOk = false;
    balance = 1;
    await run();
    expect(emails.length).toBe(2);
    expect(db.config.has('sms_digits_balance_alerted_status')).toBe(false);
    expect(db.config.has('sms_digits_balance_alerted_at')).toBe(false);
  });

  // Edge Functions review P2-1: with the read failed, the defaults would decide, and the run
  // would write a false status and alert baseline (a recovery email lost, a low alert sent twice).
  it('a platform_config read that fails is a 502 before the balance is read, and nothing is written', async () => {
    db.config.set('sms_digits_balance_status', 'empty');
    db.config.set('sms_digits_balance_alerted_status', 'empty');
    db.config.set('sms_digits_balance_alerted_at', at(30));
    db.failRead = true;
    balance = 20;
    const before = new Map(db.config);
    const { status, body } = await run();
    expect(status).toBe(502);
    expect(body.error).toBe('config_unavailable');
    expect(balanceCalls).toBe(0);
    expect(emails).toEqual([]);
    expect(db.config).toEqual(before);
  });

  it('a lost state write is a 502, not a silent 200', async () => {
    db.failKeys = new Set(['sms_digits_balance_status']);
    const { status, body } = await run();
    expect(status).toBe(502);
    expect(body.detail.join(' ')).toContain('state');
  });

  it('a lost baseline write is a 502, not a silent 200', async () => {
    db.config.set('sms_digits_balance_status', 'empty');
    db.config.set('sms_digits_balance_alerted_status', 'empty');
    db.config.set('sms_digits_balance_alerted_at', at(30));
    db.config.set('sms_digits_balance_usd', 0.1);
    db.config.set('sms_digits_balance_at', at(30));
    balance = 2;
    db.failKeys = new Set(['sms_digits_balance_alerted_status']);
    const { status, body } = await run();
    expect(status).toBe(502);
    expect(body.alert).toBeNull();
    expect(emails).toEqual([]);
    expect(body.detail.join(' ')).toContain('baseline');
  });

  it('a lost alert stamp is a 502, not a silent 200', async () => {
    db.config.set('sms_digits_balance_status', 'ok');
    balance = 1;
    db.failKeys = new Set(['sms_digits_balance_alerted_at']);
    const { status, body } = await run();
    expect(emails.length).toBe(2);
    expect(status).toBe(502);
    expect(body.detail.join(' ')).toContain('stamp');
  });

  // Cross-review attempt 2 (R1-01): the first alert never went out, so the previous status is
  // not what the team was told. While still low the alert goes out again, as an alert.
  it('after a first alert that never went out, the next run sends the alert, not a reminder', async () => {
    db.config.set('sms_digits_balance_status', 'ok');
    sendEmailOk = false;
    balance = 2.9;
    await run();
    expect(db.config.has('sms_digits_balance_alerted_status')).toBe(false);
    expect(db.config.get('sms_digits_balance_status')).toBe('low');

    sendEmailOk = true;
    emails = [];
    vi.setSystemTime(NOW + 30 * 60_000);
    const again = await run();
    expect(again.body.alert).toBe('escalation');
    expect(emails[0].subject).toBe('[TriciGo] Saldo de Digits bajo: recarga antes de que los +536 dejen de recibir el código');
    expect(db.config.get('sms_digits_balance_alerted_status')).toBe('low');
  });

  it('no recovery is sent for an alert that never went out', async () => {
    db.config.set('sms_digits_balance_status', 'ok');
    sendEmailOk = false;
    balance = 2.9;
    await run();

    sendEmailOk = true;
    emails = [];
    vi.setSystemTime(NOW + 30 * 60_000);
    balance = 20;
    const back = await run();
    expect(back.body.alert).toBeNull();
    expect(emails).toEqual([]);
    expect(db.config.get('sms_digits_balance_alerted_status')).toBe('ok');
  });

  it('emails the recovery once', async () => {
    db.config.set('sms_digits_balance_status', 'empty');
    db.config.set('sms_digits_balance_alerted_status', 'empty');
    db.config.set('sms_digits_balance_usd', 0.1);
    db.config.set('sms_digits_balance_at', at(30));
    balance = 20;
    const first = await run();
    expect(first.body.alert).toBe('recovery');
    expect(emails[0].subject).toBe('[TriciGo] Saldo de Digits recuperado');
    emails = [];
    vi.setSystemTime(NOW + 30 * 60_000);
    const second = await run();
    expect(second.body.alert).toBeNull();
    expect(emails).toEqual([]);
  });

  // Plan review P2-01: without samples, a partial top-up used to keep 'empty' as the baseline, so a
  // new drop to empty was only a reminder. The previous reading now counts as the earlier sample.
  it('a partial top-up after empty moves the baseline without an email, and a new drop to empty emails', async () => {
    db.config.set('sms_digits_balance_status', 'empty');
    db.config.set('sms_digits_balance_alerted_status', 'empty');
    db.config.set('sms_digits_balance_alerted_at', at(30));
    db.config.set('sms_digits_balance_usd', 0.1);
    db.config.set('sms_digits_balance_at', at(30));
    balance = 2;
    const topUp = await run();
    expect(topUp.body.status).toBe('low');
    expect(topUp.body.alert).toBeNull();
    expect(emails).toEqual([]);
    expect(db.config.get('sms_digits_balance_alerted_status')).toBe('low');
    expect(db.config.get('sms_digits_balance_alerted_at')).toBe(at(0));

    vi.setSystemTime(NOW + 30 * 60_000);
    balance = 0.1;
    const drop = await run();
    expect(drop.body.status).toBe('empty');
    expect(drop.body.alert).toBe('escalation');
    expect(emails.length).toBe(2);
  });

  it('without a previous reading a low balance is not taken for a top-up', async () => {
    db.config.set('sms_digits_balance_status', 'empty');
    db.config.set('sms_digits_balance_alerted_status', 'empty');
    db.config.set('sms_digits_balance_alerted_at', at(30));
    balance = 2;
    const { body } = await run();
    expect(body.status).toBe('low');
    expect(body.alert).toBeNull();
    expect(db.config.get('sms_digits_balance_alerted_status')).toBe('empty');
  });
});
