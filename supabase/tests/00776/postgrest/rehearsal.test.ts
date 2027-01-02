// PostgREST rehearsal of the panel lists (TG-145 C, review reservation R1). The real services
// (adminService.getUsersPage/getUsersTotal, panelReadService.getRidesPage/getRidesTotal) build the
// requests; a supabase-js client points them at the local PostgREST that run.sh started, with a
// locally minted HS256 JWT per caller. Every request and response is recorded and written to
// results.md and results.json next to this file.
import { createHmac } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { setSupabaseClient } from '../../../../packages/api/src/client';
import { adminService } from '../../../../packages/api/src/services/admin.service';
import { panelReadService } from '../../../../packages/api/src/services/panel-read.service';

const URL_BASE = process.env.REHEARSAL_URL ?? 'http://127.0.0.1:3901';
const SECRET = process.env.REHEARSAL_JWT_SECRET ?? `rehearsal-${'x'.repeat(40)}`;

const CALLERS = {
  admin: 'a0000000-0000-4000-8000-0000000000a1',
  super_admin: 'a0000000-0000-4000-8000-0000000000a2',
  marketing: 'a0000000-0000-4000-8000-0000000000a3',
  operator: 'a0000000-0000-4000-8000-0000000000a4',
  customerA: 'c0000000-0000-4000-8000-0000000000c1',
  customerB: 'c0000000-0000-4000-8000-0000000000c3',
} as const;
type Caller = keyof typeof CALLERS;
const PANEL: Caller[] = ['admin', 'super_admin', 'marketing', 'operator'];

const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
function jwt(sub: string): string {
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64({ sub, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 });
  const sig = createHmac('sha256', SECRET).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

interface Exchange { method: string; url: string; rawUrl: string; prefer: string | null; status: number; contentRange: string | null; body?: string }
let log: Exchange[] = [];

function clientFor(caller: Caller) {
  const token = jwt(CALLERS[caller]);
  const recording: typeof fetch = async (input, init) => {
    // Supabase's API gateway strips /rest/v1 before PostgREST; this rehearsal has no gateway.
    const orig = new Request(input as RequestInfo, init);
    const req = new Request(orig.url.replace(`${URL_BASE}/rest/v1`, URL_BASE), orig);
    const res = await fetch(req);
    const ex: Exchange = {
      method: req.method,
      url: decodeURIComponent(req.url.replace(URL_BASE, '')),
      rawUrl: req.url.replace(URL_BASE, ''),
      prefer: req.headers.get('prefer'),
      status: res.status,
      contentRange: res.headers.get('content-range'),
    };
    if (res.status >= 400) ex.body = await res.clone().text();
    log.push(ex);
    return res;
  };
  return createClient(URL_BASE, 'rehearsal-anon-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: recording, headers: { Authorization: `Bearer ${token}` } },
  });
}

interface Row {
  case: string; list: 'users' | 'rides'; caller: Caller; input: string;
  expectedIds?: string[]; expectedTotal: number | null;
  ids: string[]; total: number | null; hasMore: boolean; limited?: boolean;
  exchanges: Exchange[]; ok: boolean; note?: string;
}
const results: Row[] = [];

type Opts = { page?: number; pageSize?: number; sort?: { columnId: string; direction: 'asc' | 'desc' } | null };

async function run(
  kase: string, list: 'users' | 'rides', caller: Caller, filters: Record<string, unknown>,
  expected: { ids?: string[]; total: number | null; hasMore?: boolean }, opts: Opts = {}, note?: string,
) {
  setSupabaseClient(clientFor(caller));
  log = [];
  const options = { page: opts.page ?? 0, pageSize: opts.pageSize ?? 20, sort: opts.sort ?? null, filters };
  let ids: string[] = [];
  let total: number | null = null;
  let hasMore = false;
  let limited: boolean | undefined;
  let error: string | undefined;
  try {
    if (list === 'users') {
      const page = await adminService.getUsersPage(options as never);
      ids = page.rows.map(r => (r as { id: string }).id);
      hasMore = page.hasMore;
      total = await adminService.getUsersTotal(filters as never);
    } else {
      const page = await panelReadService.getRidesPage(options as never);
      ids = page.rows.map(r => r.id);
      hasMore = page.hasMore;
      limited = page.limitedSearch;
      total = await panelReadService.getRidesTotal(filters as never);
    }
  } catch (e) {
    error = JSON.stringify(e);
  }
  // A HEAD whose count passes db-max-rows (1,000, as on Supabase) answers 206 with 0-999/<total>:
  // PostgREST's partial-content status for a result larger than one response. It is a success
  // for supabase-js (count parsed from Content-Range) and is recorded, not failed.
  const statusesOk = log.every(x => x.status === 200 || (x.method === 'HEAD' && x.status === 206));
  const idsOk = expected.ids ? JSON.stringify(ids) === JSON.stringify(expected.ids) : true;
  const totalOk = total === expected.total;
  const moreOk = expected.hasMore === undefined || expected.hasMore === hasMore;
  const uniqueOk = new Set(ids).size === ids.length;
  const ok = !error && statusesOk && idsOk && totalOk && moreOk && uniqueOk && !limited;
  results.push({
    case: kase, list, caller, input: JSON.stringify(filters) + (opts.page || opts.pageSize !== undefined || opts.sort ? ' ' + JSON.stringify(opts) : ''),
    expectedIds: expected.ids, expectedTotal: expected.total, ids, total, hasMore, limited,
    exchanges: [...log], ok, note: error ? `error ${error}` : note,
  });
  return { ids, total, hasMore };
}

const u = (s: string) => s; // ids are written in full below
const RIDE = {
  A: '10000000-0000-4000-8000-00000000000a', B: '10000000-0000-4000-8000-00000000000b',
  C: '10000000-0000-4000-8000-00000000000c', D: '10000000-0000-4000-8000-00000000000d',
  code: '55550100-0000-4000-8000-000000000001',
  lo: 'f1a2b3c4-0000-0000-0000-000000000000', hi: 'f1a2b3c4-ffff-ffff-ffff-ffffffffffff',
};
const hex12 = (n: number) => n.toString(16).padStart(12, '0');
const r4u = (g: number) => `b4000000-0000-4000-8000-${hex12(g)}`;
const r4r = (g: number) => `74000000-0000-4000-8000-${hex12(g)}`;
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const ALL_USERS = 1190; // 1,191 seeded minus the fixture customer hidden from every other caller
const ALL_RIDES = 1194; // 17 scaffold + 13 T1 + 64 R4 + 1,100 broad

describe('PostgREST rehearsal of the panel lists (TG-145 C)', () => {
  it('runs every case and writes the results', async () => {
    // U2: an address search, for each panel caller, then the ordinary accounts.
    for (const caller of PANEL) {
      await run('U2', 'users', caller, { search: '  N15+QA@EXAMPLE.INVALID  ', role: 'all' }, { ids: [CALLERS.customerA], total: 1 });
      await run('U2', 'users', caller, { search: '+qa@exam', role: 'all' }, { ids: [CALLERS.customerA], total: 1 });
      await run('U2', 'users', caller, { search: ' MKT@EXAMPLE.INVALID ', role: 'team' }, { ids: [CALLERS.marketing], total: 1 }, {}, 'Team tab, a marketing row by email');
    }
    await run('U2', 'users', 'customerB', { search: 'n15+qa@example.invalid', role: 'all' }, { ids: [], total: 0 }, {}, 'non-panel subject, another user\'s address');
    await run('U2', 'users', 'customerA', { search: 'n15+qa@example.invalid', role: 'all' }, { ids: [CALLERS.customerA], total: 1 }, {}, 'own row only (users_select_own)');

    // U3: placeholder addresses.
    await run('U3', 'users', 'admin', { search: '@tricigo.app', role: 'all' }, { ids: [], total: 0 });
    await run('U3', 'users', 'admin', { search: ' PHONE_55550100@TRICIGO.APP ', role: 'all' }, { ids: [], total: 0 });
    await run('U3', 'users', 'admin', { search: 'phone_', role: 'all' }, { ids: ['b3000000-0000-4000-8000-000000000004'], total: 1 });
    setSupabaseClient(clientFor('admin'));
    const relleno = await adminService.getUsersPage({ page: 0, pageSize: 20, filters: { search: 'Relleno Uno', role: 'all' } } as never);
    const rellenoEmail = (relleno.rows[0] as { email?: unknown } | undefined)?.email;
    await run('U3', 'users', 'admin', { search: 'Relleno Uno', role: 'all' }, { ids: ['b3000000-0000-4000-8000-000000000001'], total: 1 }, {},
      `row email after panelUserRow: ${JSON.stringify(rellenoEmail)}`);
    if (rellenoEmail !== null) results[results.length - 1]!.ok = false;

    // T1: literals on both lists.
    const t1: [string, string, string][] = [
      ['Pérez, Ana', 'b1000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000001'],
      ['el "Flaco"', 'b1000000-0000-4000-8000-000000000003', '71000000-0000-4000-8000-000000000003'],
      ['A%_,(")', 'b1000000-0000-4000-8000-000000000005', '71000000-0000-4000-8000-000000000005'],
      ['C:\\Uno', 'b1000000-0000-4000-8000-000000000007', '71000000-0000-4000-8000-000000000007'],
      ['Hotel (Nacional)', 'b1000000-0000-4000-8000-000000000009', '71000000-0000-4000-8000-000000000009'],
      ['a.b', 'b1000000-0000-4000-8000-00000000000b', '71000000-0000-4000-8000-00000000000a'],
      ['*', 'b1000000-0000-4000-8000-00000000000d', '71000000-0000-4000-8000-00000000000c'],
    ];
    for (const [term, userId, rideId] of t1) {
      await run('T1', 'users', 'admin', { search: term, role: 'all' }, { ids: [userId], total: 1 });
      await run('T1', 'rides', 'admin', { search: term }, { ids: [rideId], total: 1 });
    }
    await run('T1', 'users', 'admin', { search: '   ', role: 'all' }, { total: ALL_USERS, hasMore: true }, {}, 'whitespace: no text predicate');
    await run('T1', 'rides', 'admin', { search: '   ' }, { total: ALL_RIDES, hasMore: true }, {}, 'whitespace: no text predicate');

    // R1: both parties.
    const byCode = { sort: { columnId: 'created_at', direction: 'desc' as const } };
    await run('R1', 'rides', 'admin', { search: 'Luz' }, { ids: [RIDE.A, RIDE.C], total: 2 }, byCode);
    await run('R1', 'rides', 'admin', { search: 'Sol' }, { ids: [RIDE.A], total: 1 });
    await run('R1', 'rides', 'admin', { search: '+53 5555-0200' }, { ids: [RIDE.A], total: 1 });
    await run('R1', 'rides', 'admin', { search: 'Hotel, Nacional' }, { ids: [RIDE.B], total: 1 });
    await run('R1', 'rides', 'admin', { search: 'Plaza Vieja' }, { ids: [RIDE.D], total: 1 }, {}, 'dropoff-only match');
    await run('R1', 'rides', 'admin', { search: 'sol@example.invalid' }, { ids: [], total: 0 }, {}, 'driver email is not searched');
    for (const caller of ['marketing', 'operator'] as Caller[]) {
      await run('R1', 'rides', caller, { search: 'Luz' }, { ids: [RIDE.A, RIDE.C], total: 2 });
    }
    await run('R1', 'rides', 'customerB', { search: 'Luz' }, { ids: [], total: 0 }, {}, 'non-panel subject');
    await run('R1', 'rides', 'customerA', { search: 'Luz' }, { ids: [], total: 0 }, {}, 'non-panel subject, own ride');

    // R2: codes.
    await run('R2', 'rides', 'admin', { search: '55550100' }, { ids: [RIDE.A, RIDE.code], total: 2 });
    await run('R2', 'rides', 'admin', { search: '#55550100' }, { ids: [RIDE.code], total: 1 });
    await run('R2', 'rides', 'admin', { search: ' #F1A2B3C4 ' }, { ids: [RIDE.lo, RIDE.hi], total: 2 });

    // R3: independent filters and repeated OR groups.
    await run('R3', 'rides', 'admin', { paymentMethod: 'mixed' }, { total: 2 });
    await run('R3', 'rides', 'admin', { serviceType: 'mensajeria' }, { total: 3 });
    await run('R3', 'rides', 'admin', { serviceType: 'mensajeria', paymentMethod: 'mixed' }, { ids: ['30000000-0000-4000-8000-000000000001'], total: 1 });
    await run('R3', 'rides', 'admin', { serviceType: 'moto_standard', rideMode: 'cargo' }, { ids: ['30000000-0000-4000-8000-000000000001'], total: 1 });
    await run('R3', 'rides', 'admin', { serviceType: 'mensajeria', paymentMethod: 'mixed', search: 'Zeta Unica' }, { ids: [], total: 0 }, {}, 'two OR groups ANDed');
    await run('R3', 'rides', 'admin', { paymentMethod: 'mixed', search: 'Zeta Unica' }, { ids: ['30000000-0000-4000-8000-000000000002'], total: 1 });
    await run('R3', 'rides', 'admin', { paymentMethods: ['tropipay', 'stripe'] }, { total: 2 }, {}, 'Tarjeta');

    // R4: paging a filtered search over tied sort values.
    const ru = { search: 'Ronda', role: 'all' };
    await run('R4', 'users', 'admin', { role: 'all' }, { ids: range(0, 19).map(r4u), total: ALL_USERS, hasMore: true }, {}, 'unfiltered page 1: no match');
    await run('R4', 'users', 'admin', ru, { ids: range(40, 59).map(r4u), total: 21, hasMore: true });
    await run('R4', 'users', 'admin', ru, { ids: [r4u(60)], total: 21, hasMore: false }, { page: 1 });
    await run('R4', 'users', 'admin', ru, { ids: range(40, 60).map(r4u), total: 21, hasMore: false }, { pageSize: 50 });
    await run('R4', 'users', 'admin', ru, { ids: range(40, 60).map(r4u), total: 21, hasMore: false }, { pageSize: 100 });
    await run('R4', 'users', 'admin', ru, { ids: range(40, 59).map(r4u), total: 21, hasMore: true },
      { sort: { columnId: 'full_name', direction: 'asc' } });
    await run('R4', 'users', 'admin', ru, { ids: range(41, 60).reverse().map(r4u), total: 21, hasMore: true },
      { sort: { columnId: 'full_name', direction: 'desc' } });

    const rr = { search: 'Ronda', status: 'completed', cityId: '99999999-0000-4000-8000-000000000001', dateFrom: '2026-01-10', dateTo: '2026-01-10' };
    const { search: _s, ...rrNoSearch } = rr;
    await run('R4', 'rides', 'admin', rrNoSearch, { ids: range(0, 19).map(r4r), total: 61, hasMore: true }, {}, 'unfiltered page 1: no match');
    await run('R4', 'rides', 'admin', rr, { ids: range(40, 59).map(r4r), total: 21, hasMore: true });
    await run('R4', 'rides', 'admin', rr, { ids: [r4r(60)], total: 21, hasMore: false }, { page: 1 });
    await run('R4', 'rides', 'admin', rr, { ids: range(40, 60).map(r4r), total: 21, hasMore: false }, { pageSize: 50 });
    await run('R4', 'rides', 'admin', rr, { ids: range(40, 60).map(r4r), total: 21, hasMore: false }, { pageSize: 100 });
    // Fare = 1000 + (g % 3) * 500; ties broken by id.
    const fareOrder = range(40, 60).sort((a, b) => (b % 3) - (a % 3) || a - b);
    await run('R4', 'rides', 'admin', rr, { ids: fareOrder.slice(0, 20).map(r4r), total: 21, hasMore: true },
      { sort: { columnId: 'estimated_fare_cup', direction: 'desc' } });
    await run('R4', 'rides', 'admin', rr, { ids: fareOrder.slice(20).map(r4r), total: 21, hasMore: false },
      { page: 1, sort: { columnId: 'estimated_fare_cup', direction: 'desc' } });

    // A broad term matching 1,100 people (and their 1,100 rides by passenger name).
    await run('BROAD', 'users', 'admin', { search: 'masa', role: 'all' }, { total: 1100, hasMore: true });
    await run('BROAD', 'users', 'admin', { search: 'masa', role: 'all' }, { total: 1100, hasMore: true }, { page: 50 }, 'offset 1,000');
    await run('BROAD', 'users', 'admin', { search: 'masa', role: 'all' }, { total: 1100, hasMore: false }, { page: 10, pageSize: 100 }, 'offset 1,000, size 100');
    await run('BROAD', 'rides', 'admin', { search: 'Masa Persona' }, { total: 1100, hasMore: true });
    await run('BROAD', 'rides', 'admin', { search: 'Masa Persona' }, { total: 1100, hasMore: false }, { page: 10, pageSize: 100 }, 'offset 1,000, size 100');
    await run('BROAD', 'users', 'customerB', { search: 'masa', role: 'all' }, { ids: [], total: 0 }, {}, 'non-panel subject');

    const here = fileURLToPath(new URL('.', import.meta.url));
    writeFileSync(`${here}results.json`, JSON.stringify(results, null, 2) + '\n');
    const esc = (s: string) => s.replace(/\|/g, '\\|');
    const lines = [
      '| # | Case | List | Caller | Input | Expected | Observed | Requests (status, Content-Range) | Result |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...results.map((r, i) => {
        const exp = `total ${r.expectedTotal}` + (r.expectedIds ? `, ids ${r.expectedIds.length}` : '');
        const obs = `total ${r.total}, ids ${r.ids.length}, more ${r.hasMore}` + (r.limited ? ', LIMITED' : '');
        const reqs = r.exchanges.map(x => `${x.method} ${x.status} ${x.contentRange ?? '-'}`).join('; ');
        return `| ${i + 1} | ${r.case} | ${r.list} | ${r.caller} | \`${esc(r.input)}\` | ${exp} | ${obs} | ${reqs} | ${r.ok ? 'pass' : '**FAIL**'}${r.note ? ` (${esc(r.note)})` : ''} |`;
      }),
    ];
    writeFileSync(`${here}results.md`, lines.join('\n') + '\n');
    const failed = results.filter(r => !r.ok);
    expect(failed.map(f => `${f.case} ${f.list} ${f.caller} ${f.input}: ids ${JSON.stringify(f.ids)} total ${f.total} ${f.note ?? ''} ${JSON.stringify(f.exchanges)}`)).toEqual([]);
  });
});
void u;
