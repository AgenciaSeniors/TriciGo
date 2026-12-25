import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WEB_ORIGIN } from '../_shared/email-templates/_layout.ts';
import { unsubscribeLinks } from '../_shared/marketing-unsubscribe.ts';

// Runs the real behavioral-emails handler (the daily welcome and win-back cron).
// supabase-js (esm.sh, which vitest cannot load) is replaced with a fake client over a
// small in-memory database, and fetch is stubbed so the calls to send-email are
// observed instead of sent.
//
// The case it pins down: anyone can sign up, type someone else's address into the
// profile and wait for this cron to mail it. Only addresses mailable_user_emails
// (migration 00635) calls proven may get a welcome or a win-back.
//
// The welcome is the rider's ("Pedir mi primer viaje"). Someone who signed up to drive (a
// driver profile, or only the driver app opened) does not get it, unless they also opened
// the rider app.

interface UserRow { id: string; email: string | null; full_name: string | null; marketing_opt_in?: boolean | null }

const db = vi.hoisted(() => ({
  users: [] as UserRow[],
  proven: {} as Record<string, string>,
  rpcError: null as { message: string } | null,
  rides: [] as Array<{ customer_id: string; completed_at: string; status: string }>,
  rpcCalls: [] as Array<{ fn: string; args: unknown }>,
  inserts: [] as Array<{ table: string; row: unknown }>,
  driverProfiles: [] as Array<{ user_id: string }>,
  appOpens: [] as Array<{ user_id: string; app: 'client' | 'driver' }>,
  /** The table whose reads fail. */
  signalError: null as 'driver_profiles' | 'app_opens' | 'rides' | 'users' | 'email_sends' | null,
  signalMessage: 'timeout',
  /** A send cannot be saved. */
  insertError: null as { message: string } | null,
}));

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => {
  function query(table: string) {
    const filters: Array<{ op: string; col: string; val: unknown }> = [];
    const q: Record<string, unknown> = {};
    for (const op of ['order', 'not']) q[op] = () => q;
    let columns: string[] = [];
    q.select = (list: string) => { columns = list.split(',').map((c) => c.trim()); return q; };
    for (const op of ['eq', 'gte', 'lt', 'in']) {
      q[op] = (col: string, val: unknown) => {
        filters.push({ op, col, val });
        return q;
      };
    }
    q.insert = (row: unknown) => {
      db.inserts.push({ table, row });
      return Promise.resolve({ error: db.insertError });
    };
    const byUser = <T extends { user_id: string }>(list: T[]): T[] => {
      const ids = filters.find((f) => f.op === 'in' && f.col === 'user_id')?.val as string[] | undefined;
      return ids ? list.filter((r) => ids.includes(r.user_id)) : list;
    };
    const rows = (): unknown[] => {
      if (table === 'email_sends') return [];
      if (table === 'driver_profiles') return byUser(db.driverProfiles);
      if (table === 'app_opens') return byUser(db.appOpens);
      if (table === 'users') {
        const ids = filters.find((f) => f.op === 'in')?.val as string[] | undefined;
        // Only the columns that were asked for, as PostgREST answers.
        return (ids ? db.users.filter((u) => ids.includes(u.id)) : db.users)
          .map((u) => Object.fromEntries(Object.entries(u).filter(([column]) => columns.includes(column))));
      }
      if (table === 'rides') {
        const recent = filters.some((f) => f.op === 'gte');
        const cutoff = Date.now() - 7 * 86400000;
        return db.rides.filter((r) => (new Date(r.completed_at).getTime() >= cutoff) === recent);
      }
      return [];
    };
    q.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => {
      // PostgREST cuts an answer at max_rows (supabase/config.toml) and reports no error.
      const answer = table === db.signalError
        ? { data: null, error: { message: db.signalMessage } }
        : { data: rows().slice(0, 1000), error: null };
      return Promise.resolve(answer).then(ok, ko);
    };
    return q;
  }
  return {
    createClient: () => ({
      from: (table: string) => query(table),
      rpc: (fn: string, args: { p_user_ids: string[] }) => {
        db.rpcCalls.push({ fn, args });
        if (db.rpcError) return Promise.resolve({ data: null, error: db.rpcError });
        const data = args.p_user_ids.filter((id) => id in db.proven).map((id) => ({ user_id: id, email: db.proven[id] }));
        return Promise.resolve({ data, error: null });
      },
    }),
  };
});

// Fake key material: same shape as a real secret key, not a credential.
const SERVICE_KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SERVICE_KEY }),
};

let handler: (req: Request) => Promise<Response>;
const sent: Array<{ template: string; recipient_email: string }> = [];
const payloads: Array<{ template: string; data: { unsubscribe_url?: string }; list_unsubscribe?: string }> = [];

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (k: string) => env[k] },
    serve: (h: (req: Request) => Promise<Response>) => {
      handler = h;
    },
  });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    sent.push({ template: body.template, recipient_email: body.recipient_email });
    payloads.push(body);
    return new Response('{}', { status: 200 });
  }));
  await import('./index.ts');
});

const VICTIM = '00000000-0000-4000-8000-000000000001';  // typed someone else's address
const PROVEN = '00000000-0000-4000-8000-000000000002';  // confirmed (or Google/Apple-proven)
const PHONE = '00000000-0000-4000-8000-000000000003';   // phone-OTP placeholder only

beforeEach(() => {
  sent.length = 0;
  payloads.length = 0;
  db.rpcCalls.length = 0;
  db.inserts.length = 0;
  db.rpcError = null;
  db.driverProfiles = [];
  db.appOpens = [];
  db.signalError = null;
  db.signalMessage = 'timeout';
  db.insertError = null;
  db.users = [
    { id: VICTIM, email: 'victim@x.test', full_name: 'Visita la web de spam' },
    { id: PROVEN, email: 'proven@x.test', full_name: 'Flor' },
    { id: PHONE, email: 'phone_5355555555@tricigo.app', full_name: 'Pepe' },
  ];
  db.proven = { [PROVEN]: 'proven@x.test' };
  const old = new Date(Date.now() - 10 * 86400000).toISOString();
  db.rides = [VICTIM, PROVEN, PHONE].map((id) => ({ customer_id: id, completed_at: old, status: 'completed' }));
});

const run = () => handler(new Request('https://example.supabase.co/functions/v1/behavioral-emails', {
  method: 'POST',
  headers: { apikey: SERVICE_KEY },
}));

describe('behavioral-emails', () => {
  it('sends the welcome and the win-back only to a proven address', async () => {
    const res = await run();
    expect(res.status).toBe(200);
    expect(sent).toEqual([
      { template: 'welcome', recipient_email: 'proven@x.test' },
      { template: 'win_back', recipient_email: 'proven@x.test' },
    ]);
    expect((await res.json()).results).toEqual({ welcome_sent: 1, win_back_sent: 1 });
  });

  it('asks mailable_user_emails about the candidates, not the addresses they typed', async () => {
    await run();
    expect(db.rpcCalls.map((c) => c.fn)).toEqual(['mailable_user_emails', 'mailable_user_emails']);
    for (const c of db.rpcCalls) {
      expect((c.args as { p_user_ids: string[] }).p_user_ids.sort()).toEqual([VICTIM, PROVEN, PHONE].sort());
    }
  });

  // The win-back is marketing: until TG-3 it reached people who had said no, and the way out it
  // offered ("reply to this") had nothing to turn off.
  it.each([[true, 1], [null, 1], [false, 0]])('win-back with marketing_opt_in %j: %i sent', async (choice, count) => {
    db.users.find((u) => u.id === PROVEN)!.marketing_opt_in = choice;
    await run();
    expect(sent.filter((s) => s.template === 'win_back')).toHaveLength(count);
    // The welcome is not marketing.
    expect(sent.filter((s) => s.template === 'welcome')).toHaveLength(1);
  });

  // An empty answer would look like "rode yesterday: nobody" and "already written to: nobody".
  it.each(['rides', 'users', 'email_sends'] as const)('sends no win-back, and fails the run, when %s cannot be read', async (table) => {
    db.signalError = table;
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await run();
    err.mockRestore();
    expect(sent.filter((s) => s.template === 'win_back')).toEqual([]);
    expect([res.status, await res.json()]).toEqual([500, { error: expect.stringContaining('win-back: could not read') }]);
  });

  it('sends no win-back, and fails the run, when the recent rides come back cut', async () => {
    const now = new Date().toISOString();
    // PROVEN rode today, past the 1000 rows that one answer holds.
    db.rides.push(...Array.from({ length: 1000 }, () => ({ customer_id: 'another', completed_at: now, status: 'completed' })),
      { customer_id: PROVEN, completed_at: now, status: 'completed' });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await run();
    err.mockRestore();
    expect(sent.filter((s) => s.template === 'win_back')).toEqual([]);
    expect([res.status, await res.json()]).toEqual([500, { error: 'win-back: the recent rides came back cut at 1000 rows' }]);
  });

  // Without its row, the same person gets it again tomorrow: one repeated e-mail, not all of them.
  it('stops at the first win-back it cannot save, and fails the run', async () => {
    db.users.push({ id: 'second', email: 'second@x.test', full_name: 'Rosa' });
    db.proven.second = 'second@x.test';
    db.rides.push({ ...db.rides[0]!, customer_id: 'second' });
    db.insertError = { message: 'timeout' };
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await run();
    err.mockRestore();
    expect(sent.filter((s) => s.template === 'win_back')).toHaveLength(1);
    expect([res.status, await res.json()]).toEqual([500, { error: 'win-back: a send could not be saved' }]);
  });

  it('gives the win-back the reader\'s own unsubscribe link, and the welcome none', async () => {
    await run();
    const links = await unsubscribeLinks({ secret: SERVICE_KEY, webOrigin: WEB_ORIGIN, supabaseUrl: env.SUPABASE_URL!, userId: PROVEN });
    const of = (template: string) => payloads.find((p) => p.template === template)!;
    expect([of('win_back').data.unsubscribe_url, of('win_back').list_unsubscribe]).toEqual([links.page, links.oneClick]);
    expect(of('welcome').list_unsubscribe).toBeUndefined();
  });

  it('records only the sends that went out', async () => {
    await run();
    expect(db.inserts).toEqual([
      { table: 'email_sends', row: { user_id: PROVEN, template: 'welcome' } },
      { table: 'email_sends', row: { user_id: PROVEN, template: 'win_back' } },
    ]);
  });

  it('does not send the rider welcome to someone with a driver profile', async () => {
    db.driverProfiles = [{ user_id: PROVEN }];
    await run();
    expect(sent.filter((s) => s.template === 'welcome')).toEqual([]);
    expect(db.inserts.filter((i) => (i.row as { template: string }).template === 'welcome')).toEqual([]);
  });

  it('does not send the rider welcome to someone who opened only the driver app', async () => {
    db.appOpens = [{ user_id: PROVEN, app: 'driver' }];
    await run();
    expect(sent.filter((s) => s.template === 'welcome')).toEqual([]);
  });

  it('still welcomes a driver who also opened the rider app', async () => {
    db.driverProfiles = [{ user_id: PROVEN }];
    db.appOpens = [
      { user_id: PROVEN, app: 'driver' },
      { user_id: PROVEN, app: 'client' },
    ];
    await run();
    expect(sent.filter((s) => s.template === 'welcome')).toEqual([{ template: 'welcome', recipient_email: 'proven@x.test' }]);
  });

  it('a driver signal of another account does not count', async () => {
    db.driverProfiles = [{ user_id: VICTIM }];
    db.appOpens = [{ user_id: PHONE, app: 'driver' }];
    await run();
    expect(sent.filter((s) => s.template === 'welcome')).toEqual([{ template: 'welcome', recipient_email: 'proven@x.test' }]);
  });

  // supabase-js gives an empty message for a gateway error without a body.
  it.each([
    ['driver_profiles', 'timeout'],
    ['app_opens', 'timeout'],
    ['driver_profiles', ''],
    ['app_opens', ''],
  ] as const)('welcomes as before, and logs it, when %s cannot be read (message "%s")', async (table, message) => {
    db.driverProfiles = [{ user_id: PROVEN }];
    db.appOpens = [{ user_id: PROVEN, app: 'driver' }];
    db.signalError = table;
    db.signalMessage = message;
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await run();
    const logged = err.mock.calls.filter((c) => String(c[0]).includes('driver signals'));
    err.mockRestore();
    expect(sent.filter((s) => s.template === 'welcome')).toEqual([{ template: 'welcome', recipient_email: 'proven@x.test' }]);
    expect(logged).toEqual([[expect.any(String), message]]);
  });

  // report_app_open counts the installs without a lock: calls at the same time can pass its cap of 20.
  it('does not trust an answer of app_opens that came back full', async () => {
    db.appOpens = Array.from({ length: 1001 }, () => ({ user_id: PHONE, app: 'driver' as const }));
    db.driverProfiles = [{ user_id: PROVEN }];
    db.appOpens.push({ user_id: PROVEN, app: 'client' });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await run();
    const logged = err.mock.calls.filter((c) => String(c[0]).includes('driver signals'));
    err.mockRestore();
    expect(sent.filter((s) => s.template === 'welcome')).toEqual([{ template: 'welcome', recipient_email: 'proven@x.test' }]);
    expect(logged).toHaveLength(1);
  });

  // app_opens keeps up to 20 installs per account and app, so 25 new accounts can fill a whole answer.
  describe('on a day with more app opens than one answer holds', () => {
    beforeEach(() => {
      const busy = Array.from({ length: 25 }, (_, i) => `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`);
      db.users = [...busy.map((id) => ({ id, email: null, full_name: null })), ...db.users];
      db.appOpens = busy.flatMap((id) =>
        Array.from({ length: 40 }, (_, i) => ({ user_id: id, app: i < 20 ? ('client' as const) : ('driver' as const) })),
      );
    });

    it('still sees that an account opened only the driver app', async () => {
      db.appOpens.push({ user_id: PROVEN, app: 'driver' });
      await run();
      expect(sent.filter((s) => s.template === 'welcome')).toEqual([]);
      expect(db.inserts.filter((i) => (i.row as { template: string }).template === 'welcome')).toEqual([]);
    });

    it('still sees that a driver also opened the rider app', async () => {
      db.driverProfiles = [{ user_id: PROVEN }];
      db.appOpens.push({ user_id: PROVEN, app: 'client' });
      await run();
      expect(sent.filter((s) => s.template === 'welcome')).toEqual([{ template: 'welcome', recipient_email: 'proven@x.test' }]);
    });
  });

  it('fails closed: with the check unavailable (00635 not applied) nobody is mailed', async () => {
    db.rpcError = { message: 'Could not find the function public.mailable_user_emails' };
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await run();
    err.mockRestore();
    expect(res.status).toBe(200);
    expect(sent).toEqual([]);
  });
});
