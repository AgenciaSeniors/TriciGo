import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { COLORS, WEB_ORIGIN } from '../_shared/email-templates/_layout.ts';
import { marketingToken, unsubscribeLinks } from '../_shared/marketing-unsubscribe.ts';

// Runs the real send-bulk-email handler (admin campaigns). supabase-js (esm.sh) is
// replaced with a fake client over an in-memory users table, and fetch is stubbed so
// the calls to Resend are observed instead of sent.
//
// A campaign goes to users who opted in to marketing (00618), but opting in an address
// says nothing about owning it: anyone could opt in someone else's inbox. Only the
// addresses mailable_user_emails (00635) calls proven may get one.

interface UserRow { id: string; email: string | null; full_name: string | null; marketing_opt_in: boolean }

const db = vi.hoisted(() => ({
  users: [] as UserRow[],
  proven: {} as Record<string, string>,
  rpcError: null as { message: string } | null,
  sessions: {} as Record<string, string>,
  roles: {} as Record<string, string>,
  promotions: {} as Record<string, string>,
}));

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => {
  function query(table: string) {
    let ids: string[] | null = null;
    let optIn: boolean | null = null;
    let idEq: string | null = null;
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.not = () => q;
    q.in = (_col: string, val: string[]) => { ids = val; return q; };
    q.eq = (col: string, val: unknown) => {
      if (col === 'marketing_opt_in') optIn = val as boolean;
      if (col === 'id') idEq = val as string;
      return q;
    };
    q.single = () => Promise.resolve(
      table === 'users' && idEq && db.roles[idEq]
        ? { data: { role: db.roles[idEq] }, error: null }
        : table === 'promotions' && idEq && db.promotions[idEq]
          ? { data: { code: db.promotions[idEq] }, error: null }
          : { data: null, error: { message: 'no rows' } },
    );
    q.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => {
      const rows = table !== 'users' ? [] : db.users.filter((u) =>
        (!ids || ids.includes(u.id)) && u.email !== null && (optIn === null || u.marketing_opt_in === optIn));
      return Promise.resolve({ data: rows, error: null }).then(ok, ko);
    };
    return q;
  }
  return {
    createClient: () => ({
      auth: {
        getUser: (token: string) => Promise.resolve(
          db.sessions[token]
            ? { data: { user: { id: db.sessions[token] } }, error: null }
            : { data: { user: null }, error: { message: 'invalid JWT' } },
        ),
      },
      from: (table: string) => query(table),
      rpc: (fn: string, args: { p_user_ids: string[] }) => {
        if (fn !== 'mailable_user_emails') return Promise.resolve({ data: null, error: { message: `unknown ${fn}` } });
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
  RESEND_API_KEY: 're_test',
};

let handler: (req: Request) => Promise<Response>;
const sent: Array<{ to: string; html: string; headers?: Record<string, string> }> = [];

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (k: string) => env[k] },
    serve: (h: (req: Request) => Promise<Response>) => {
      handler = h;
    },
  });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    sent.push({ to: body.to, html: body.html, headers: body.headers });
    return new Response('{}', { status: 200 });
  }));
  await import('./index.ts');
});

const VICTIM = '00000000-0000-4000-8000-000000000001';   // opted in an address it typed
const PROVEN = '00000000-0000-4000-8000-000000000002';   // opted in, proven address
const NO_OPT = '00000000-0000-4000-8000-000000000003';   // proven, but no consent

beforeEach(() => {
  sent.length = 0;
  db.rpcError = null;
  db.users = [
    { id: VICTIM, email: 'victim@x.test', full_name: 'Visita la web de spam', marketing_opt_in: true },
    { id: PROVEN, email: ' Proven@x.test ', full_name: 'Flor', marketing_opt_in: true },
    { id: NO_OPT, email: 'noopt@x.test', full_name: 'Nora', marketing_opt_in: false },
  ];
  db.proven = { [PROVEN]: 'Proven@x.test', [NO_OPT]: 'noopt@x.test' };
  db.sessions = { 'jwt-marketing': 'u-marketing', 'jwt-customer': 'u-customer' };
  db.roles = { 'u-marketing': 'marketing', 'u-customer': 'customer' };
  db.promotions = {};
});

const campaign = () => handler(new Request('https://example.supabase.co/functions/v1/send-bulk-email', {
  method: 'POST',
  headers: { apikey: SERVICE_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ user_ids: [VICTIM, PROVEN, NO_OPT], subject: 'Promo', body_html: '<p>Hola</p>' }),
}));

describe('send-bulk-email', () => {
  it('mails only users who opted in AND whose address is proven, at the proven address', async () => {
    const res = await campaign();
    expect(res.status).toBe(200);
    expect(sent.map((s) => s.to)).toEqual(['Proven@x.test']);
    expect(await res.json()).toEqual({ ok: true, sent: 1, failed: 0, total_targets: 1 });
  });

  it('fails closed: with the check unavailable (00635 not applied) the campaign mails nobody', async () => {
    db.rpcError = { message: 'Could not find the function public.mailable_user_emails' };
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await campaign();
    err.mockRestore();
    expect(sent).toEqual([]);
    expect((await res.json()).total_targets).toBe(0);
  });
});

const campaignAs = (token: string) => handler(new Request('https://example.supabase.co/functions/v1/send-bulk-email', {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ user_ids: [VICTIM, PROVEN, NO_OPT], subject: 'Promo', body_html: '<p>Hola</p>' }),
}));

describe('send-bulk-email: who may send a campaign (00642)', () => {
  it('marketing may, and it still reaches only consenting, proven addresses', async () => {
    const res = await campaignAs('jwt-marketing');
    expect(res.status).toBe(200);
    expect(sent.map((s) => s.to)).toEqual(['Proven@x.test']);
  });

  it('a customer may not', async () => {
    expect((await campaignAs('jwt-customer')).status).toBe(403);
    expect(sent).toEqual([]);
  });
});

const campaignTo = (extra: Record<string, unknown> = {}) => handler(new Request('https://example.supabase.co/functions/v1/send-bulk-email', {
  method: 'POST',
  headers: { apikey: SERVICE_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ user_ids: [PROVEN], subject: 'Promo', body_html: '<p>Hola</p>', ...extra }),
}));

const provenUser = () => db.users.find((u) => u.id === PROVEN)!;

// Campaign emails reach drivers and riders, so they get the same header as every other
// email (#1290): the all-white logo on the brand orange, which Gmail's dark mode leaves
// alone. The old hand-written page had no logo at all.
describe('send-bulk-email: the campaign email uses the brand layout', () => {
  it('has the shared header: one all-white logo on the brand orange, no dark-mode swap', async () => {
    await campaignTo();
    const { html } = sent[0];
    const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toContain(`src="${WEB_ORIGIN}/logo-email-on-orange.png"`);
    const img = html.indexOf('<img');
    expect(html.slice(html.lastIndexOf('<td', img), img)).toContain(`bgcolor="${COLORS.primary}"`);
    expect(html).not.toMatch(/prefers-color-scheme/);
  });

  it('greets the recipient by name, escaped, and keeps the campaign body', async () => {
    provenUser().full_name = 'Flor <b>';
    await campaignTo({ body_html: '<p>Viaja el sábado</p>' });
    expect(sent[0].html).toContain('Hola Flor &lt;b&gt;,');
    // The layout turns every non-ASCII character into an entity (asciiSafeHtml).
    expect(sent[0].html).toContain('<p>Viaja el s&#225;bado</p>');
  });

  it('without a name, the greeting is just "Hola,"', async () => {
    provenUser().full_name = null;
    await campaignTo();
    expect(sent[0].html).toContain('Hola,');
    expect(sent[0].html).not.toContain('Hola ,');
  });

  it('shows the promo code when the campaign has one', async () => {
    db.promotions = { 'promo-1': 'VERANO<26>' };
    await campaignTo({ promo_code_id: 'promo-1' });
    expect(sent[0].html).toContain('VERANO&lt;26&gt;');
  });

  it('tells the reader how to stop getting these emails', async () => {
    await campaignTo();
    // The reader's own link (_shared/marketing-unsubscribe.ts), in the footer and in the header that
    // Gmail and Yahoo turn into their own "Unsubscribe".
    const token = await marketingToken(SERVICE_KEY, PROVEN);
    const { page, oneClick } = await unsubscribeLinks({ secret: SERVICE_KEY, webOrigin: WEB_ORIGIN, supabaseUrl: env.SUPABASE_URL!, userId: PROVEN });
    expect(new URL(oneClick).searchParams.get('t')).toBe(token);
    expect(sent[0].html).toContain(`href="${page.replace(/&/g, '&amp;')}"`);
    expect(sent[0].headers).toEqual({ 'List-Unsubscribe': `<${oneClick}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  });
});
