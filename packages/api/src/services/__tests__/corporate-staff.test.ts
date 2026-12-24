// Who works in a company, a part at a time (TG-444). getEmployees asked the
// server for everybody, former staff included, and cut the answer in the
// browser: PostgREST sends 1000 rows at most (max_rows, supabase/config.toml),
// so in a large company the rest was missing and nothing said so.
//
// The real supabase-js client against a small PostgREST with the same cap.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient;
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));

import { corporateService } from '../corporate.service';

const MAX_ROWS = 1000;
const COMPANY = 'c-1';
type Row = Record<string, unknown> & { id: string; is_active: boolean; created_at: string };

let rows: Row[];
let requests: { method: string; path: string; query: URLSearchParams; body: unknown; prefer: string }[];
/** What a request answers instead of its rows. */
let instead: (path: string, method: string) => Response | undefined;

const error = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function postgrest(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input instanceof Request ? input.url : input));
  const method = (init?.method ?? 'GET').toUpperCase();
  const path = url.pathname.replace('/rest/v1/', '');
  const query = url.searchParams;
  const prefer = new Headers(init?.headers).get('prefer') ?? '';
  requests.push({ method, path, query, prefer, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
  const other = instead(path, method);
  if (other) return other;
  // user_id and added_by both point to users: an embed that does not name one is refused.
  if (path === 'corporate_employees' && /\busers\(/.test(query.get('select') ?? '')) {
    return error(300, { code: 'PGRST201', message: "Could not embed because more than one relationship was found for 'corporate_employees' and 'users'" });
  }
  const all = rows
    .filter((r) => query.get('is_active') !== 'eq.true' || r.is_active)
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id));
  const offset = Number(query.get('offset') ?? 0);
  // Only when it was asked to count: without the total there is no end to go past.
  if (prefer.includes('count=exact') && offset > all.length) return error(416, { code: 'PGRST103', message: 'Requested range not satisfiable' });
  const page = all.slice(offset, offset + Math.min(MAX_ROWS, Number(query.get('limit') ?? MAX_ROWS)));
  return new Response(method === 'HEAD' ? null : JSON.stringify(page), {
    headers: { 'Content-Type': 'application/json', 'Content-Range': `*/${prefer.includes('count=exact') ? all.length : '*'}` },
  });
}

const person = (i: number, active = true): Row => ({
  id: `e-${String(i).padStart(5, '0')}`, corporate_account_id: COMPANY, user_id: `u-${i}`, role: 'employee', is_active: active, added_by: 'u-0',
  // Ten people share each instant: the id decides between them.
  created_at: new Date(Date.UTC(2026, 10, 30) - Math.floor(i / 10) * 1000).toISOString(),
  full_name: i % 7 ? `Persona ${i}` : null, phone: `+5355${String(i).padStart(6, '0')}`,
});

beforeEach(() => {
  rows = [];
  requests = [];
  instead = () => undefined;
  client = createClient('http://fake.supabase.local', 'anon-key', {
    global: { fetch: postgrest as typeof fetch },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
});

describe('readEmployees', () => {
  it.each([[19, 19], [20, 20], [21, 20]])('of %i people brings the newest %i and says how many there are', async (count, shown) => {
    rows = [...Array.from({ length: count }, (_, i) => person(i)), person(90, false), person(91, false)];
    const read = await corporateService.readEmployees(COMPANY, 20, 'admin');
    expect(read.total).toBe(count);
    expect(read.rows.map((r) => r.id)).toEqual(rows.slice(0, shown).map((r) => r.id));
    expect(read.rows[1]).toMatchObject({ user_id: 'u-1', role: 'employee', users: { full_name: 'Persona 1', phone: '+5355000001' } });
    expect(read.rows[0]!.users.full_name).toBe('');
    // One question: the rows and the count cannot disagree.
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: 'POST', path: 'rpc/get_corporate_employees', body: { p_account_id: COMPANY } });
    expect(requests[0]!.query.get('order')).toBe('created_at.desc,id.asc');
  });

  it('goes past the 1000 rows the server sends at once, without repeating or missing anybody', async () => {
    rows = Array.from({ length: 1_015 }, (_, i) => person(i));
    const read = await corporateService.readEmployees(COMPANY, 1_020, 'admin');
    expect(read.total).toBe(1_015);
    expect(new Set(read.rows.map((r) => r.id)).size).toBe(1_015);
    expect(read.rows).toHaveLength(1_015);
    expect(requests).toHaveLength(2);
  });

  it('gives an employee what RLS lets them read, without asking the function that refuses them', async () => {
    // What the server has left after RLS: their own row, with their own name.
    rows = [{ ...person(3), users: { full_name: 'Persona 3', phone: '+5355000003' } }];
    const read = await corporateService.readEmployees(COMPANY, 20, 'employee');
    expect(read).toMatchObject({ total: 1, rows: [{ user_id: 'u-3', users: { full_name: 'Persona 3', phone: '+5355000003' } }] });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.path).toBe('corporate_employees');
    expect(requests[0]!.query.get('corporate_account_id')).toBe(`eq.${COMPANY}`);
    expect(requests[0]!.query.get('is_active')).toBe('eq.true');
  });

  it('does not take the own row of somebody who no longer manages the company for its staff', async () => {
    instead = (path) => (path.startsWith('rpc/') ? error(403, { code: '42501', message: 'not_corporate_admin' }) : undefined);
    rows = [person(3)];
    await expect(corporateService.readEmployees(COMPANY, 20, 'admin')).rejects.toMatchObject({ code: '42501' });
  });

  it('the list of the app reads an employee too, whom the function refuses', async () => {
    instead = (path) => (path.startsWith('rpc/') ? error(403, { code: '42501', message: 'not_corporate_admin' }) : undefined);
    rows = [{ ...person(3), users: { full_name: 'Persona 3', phone: '+5355000003' } }];
    expect((await corporateService.getEmployees(COMPANY)).map((e) => e.users.full_name)).toEqual(['Persona 3']);
  });

  it('throws when it could not be read: that is not an empty company', async () => {
    instead = () => error(500, { code: 'XX000', message: 'failed' });
    await expect(corporateService.readEmployees(COMPANY, 20, 'admin')).rejects.toMatchObject({ code: 'XX000' });
  });
});

describe('a page of the panel', () => {
  it.each([[49, 49, false], [50, 50, false], [51, 50, true]])('of %i people the first has %i, another one after it: %s', async (count, shown, hasMore) => {
    rows = [...Array.from({ length: count }, (_, i) => person(i)), person(90, false)];
    const first = await corporateService.getEmployeesPage(COMPANY, { page: 0, pageSize: 50 });
    expect(first.rows).toHaveLength(shown);
    expect(first.hasMore).toBe(hasMore);
    const second = await corporateService.getEmployeesPage(COMPANY, { page: 1, pageSize: 50 });
    expect([...first.rows, ...second.rows].map((r) => r.id)).toEqual(rows.slice(0, count).map((r) => r.id));
    expect(second.hasMore).toBe(false);
    expect(await corporateService.getAccountEmployeeCount(COMPANY)).toBe(count);
  });

  it('a count that could not be read is unknown, never 0', async () => {
    instead = (_path, method) => (method === 'HEAD' ? new Response(null, { status: 500 }) : undefined);
    expect(await corporateService.getAccountEmployeeCount(COMPANY)).toBeNull();
  });
});

describe('adding somebody', () => {
  // Each request goes with the session of its moment, and another person can sign in between two of them.
  const FOUND = JSON.stringify([{ id: 'u-9', full_name: 'Nora Gil', phone: '+5355512345' }]);
  const writes = () => requests.filter((r) => r.path === 'corporate_employees').map((r) => r.method);
  let signedIn: string;
  beforeEach(() => {
    signedIn = 'u-0';
    vi.spyOn(client.auth, 'getSession').mockImplementation(async () => ({ data: { session: { user: { id: signedIn } } }, error: null }) as never);
  });

  it('writes nothing when somebody else signed in while the phone was looked up', async () => {
    instead = (path) => {
      if (path !== 'rpc/find_user_by_phone') return undefined;
      signedIn = 'u-other';
      return new Response(FOUND);
    };
    await expect(corporateService.addEmployee(COMPANY, '55512345', 'employee', 'u-0')).rejects.toMatchObject({ code: 'CORPORATE_REQUEST_SESSION_CHANGED' });
    expect(writes()).toEqual([]);
  });

  it('nor gives a former employee their row back when it was after the first write', async () => {
    instead = (path, method) => {
      if (path === 'rpc/find_user_by_phone') return new Response(FOUND);
      if (method !== 'POST') return undefined;
      signedIn = 'u-other';
      return error(409, { code: '23505', message: 'duplicate key' });
    };
    await expect(corporateService.addEmployee(COMPANY, '55512345', 'employee', 'u-0')).rejects.toMatchObject({ code: 'CORPORATE_REQUEST_SESSION_CHANGED' });
    expect(writes()).toEqual(['POST']);
  });

  it('answers with the name of the person, so the list does not have to be read again', async () => {
    instead = (path, method) => {
      if (path === 'rpc/find_user_by_phone') return new Response(JSON.stringify([{ id: 'u-9', full_name: 'Nora Gil', phone: '+5355512345' }]));
      return method === 'POST' ? new Response(JSON.stringify(person(9)), { status: 201 }) : undefined;
    };
    await expect(corporateService.addEmployee(COMPANY, '55512345', 'employee', 'u-0'))
      .resolves.toMatchObject({ user_id: 'u-9', users: { full_name: 'Nora Gil', phone: '+5355512345' } });
  });
});
