// TG-97, cross-review R1: PostgREST returns at most max_rows rows per request (1000, supabase/config.toml),
// so a driver's cancellations must be counted by the server, never by counting the rows a select returned.
// These tests drive getDriverStats through the real supabase-js client against a small in-memory
// PostgREST that applies the same cap.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const MAX_ROWS = 1000;

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const requests: { method: string; table: string; params: URLSearchParams }[] = [];

let client: SupabaseClient;
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));

import { driverService } from '../driver.service';

function unquote(v: string): string {
  return v.length >= 2 && v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1) : v;
}

/** Split "a,b(c,d),e" on the commas that are not inside parentheses. */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

/** SQL semantics: a comparison with NULL is never true. */
function test(row: Row, column: string, expr: string): boolean {
  const value = row[column];
  if (expr === 'is.null') return value == null;
  if (expr === 'not.is.null') return value != null;
  if (value == null) return false;
  const [op, ...rest] = expr.split('.');
  const arg = rest.join('.');
  const text = String(value);
  switch (op) {
    case 'eq': return text === unquote(arg);
    case 'neq': return text !== unquote(arg);
    case 'in': return splitTop(arg.replace(/^\(|\)$/g, '')).map(unquote).includes(text);
    case 'gte': return text >= unquote(arg);
    case 'lte': return text <= unquote(arg);
    default: throw new Error(`fake PostgREST: unsupported operator ${expr}`);
  }
}

function matches(row: Row, params: URLSearchParams): boolean {
  for (const [key, expr] of params) {
    if (['select', 'order', 'limit', 'offset'].includes(key)) continue;
    if (key === 'or') {
      const parts = splitTop(expr.replace(/^\(|\)$/g, ''));
      const any = parts.some((p) => {
        const dot = p.indexOf('.');
        return test(row, p.slice(0, dot), p.slice(dot + 1));
      });
      if (!any) return false;
      continue;
    }
    if (!test(row, key, expr)) return false;
  }
  return true;
}

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const method = (init?.method ?? 'GET').toUpperCase();
  const headers = new Headers(init?.headers);
  const table = url.pathname.replace('/rest/v1/', '');
  requests.push({ method, table, params: url.searchParams });

  const matched = (tables[table] ?? []).filter((r) => matches(r, url.searchParams));
  const limit = Number(url.searchParams.get('limit') ?? Infinity);
  const page = matched.slice(0, Math.min(MAX_ROWS, limit));
  const out = new Headers({ 'Content-Type': 'application/json' });
  if ((headers.get('Prefer') ?? '').includes('count=exact')) {
    out.set('Content-Range', page.length ? `0-${page.length - 1}/${matched.length}` : `*/${matched.length}`);
  }
  if (method === 'HEAD') return new Response(null, { status: 200, headers: out });
  if ((headers.get('Accept') ?? '').includes('vnd.pgrst.object')) {
    if (page.length !== 1) {
      return new Response(JSON.stringify({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }), { status: 406, headers: out });
    }
    return new Response(JSON.stringify(page[0]), { status: 200, headers: out });
  }
  return new Response(JSON.stringify(page), { status: 200, headers: out });
}

function canceled(n: number, code: string | null, reason: string | null = code): Row[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `c-${code ?? reason ?? 'none'}-${i}`,
    driver_id: 'd-1',
    status: 'canceled',
    canceled_by: 'u-1',
    cancellation_reason_code: code,
    cancellation_reason: reason,
    completed_at: null,
  }));
}

function seed(cancellations: Row[]) {
  tables.driver_profiles = [{
    id: 'd-1', user_id: 'u-1', acceptance_rate: 90, total_rides_offered: 2000, total_rides: 4,
    total_rides_completed: 4, rating_avg: 4.8, match_score: 60,
  }];
  tables.rides = [
    ...Array.from({ length: 4 }, (_, i) => ({
      id: `done-${i}`, driver_id: 'd-1', status: 'completed', canceled_by: null,
      cancellation_reason_code: null, cancellation_reason: null, completed_at: '2026-12-01T12:00:00Z',
    })),
    ...cancellations,
  ];
  tables.platform_config = [];
  tables.ride_offers = [];
}

describe('getDriverStats above max_rows (TG-97, cross-review R1)', () => {
  beforeEach(() => {
    requests.length = 0;
    client = createClient('http://fake.supabase.local', 'anon-key', {
      global: { fetch: fakeFetch as typeof fetch },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  });

  it('counts a penalizable cancellation that comes after 1,000 exempt ones', async () => {
    seed([...canceled(1000, 'no_show'), ...canceled(1, 'driver_delay')]);

    const stats = await driverService.getDriverStats('d-1');

    expect(stats.totalRidesCanceled).toBe(1);
    expect(stats.cancellationRate).toBeCloseTo(0.2, 6);
    expect(stats.completionRate).toBeCloseTo(0.8, 6);
  });

  it('counts all of 1,001 penalizable cancellations', async () => {
    seed(canceled(1001, 'driver_delay'));

    const stats = await driverService.getDriverStats('d-1');

    expect(stats.totalRidesCanceled).toBe(1001);
    expect(stats.cancellationRate).toBeCloseTo(1001 / 1005, 6);
  });

  it('treats the reasons like cancel_ride: codes, the old free text, and nothing on NULL', async () => {
    seed([
      ...canceled(2, 'breakdown'),
      ...canceled(3, null, 'passenger_no_show'), // the old app's free text, no code
      ...canceled(1, null, 'safety'), // an exempt code written in the free-text column
      ...canceled(2, null, null), // no reason at all: his cancellation
      ...canceled(1, null, 'Se me hizo tarde'),
      ...canceled(1, 'changed_plans'),
    ]);

    const stats = await driverService.getDriverStats('d-1');

    expect(stats.totalRidesCanceled).toBe(4);
    expect(stats.cancellationRate).toBeCloseTo(4 / 8, 6);
  });

  it('never reads the cancelled rows themselves, only counts', async () => {
    seed(canceled(3, 'driver_delay'));

    await driverService.getDriverStats('d-1');

    const canceledReads = requests.filter((r) => r.table === 'rides' && r.params.get('status') === 'eq.canceled');
    expect(canceledReads.length).toBeGreaterThan(0);
    for (const r of canceledReads) expect(r.method).toBe('HEAD');
  });
});
