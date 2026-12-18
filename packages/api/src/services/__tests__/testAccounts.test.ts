// TG-143: the panel lists mark test accounts and can hide them; the receipt sums leave them out;
// and every reader tolerates the schema before 00777 (no view column yet).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';

type Answer = { status: number; body: unknown; headers?: Record<string, string> };
const requests: URL[] = [];
let answer: (url: URL) => Answer = () => ({ status: 200, body: [] });

const fakeFetch = async (input: RequestInfo | URL): Promise<Response> => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  requests.push(url);
  const a = answer(url);
  return new Response(JSON.stringify(a.body), {
    status: a.status,
    headers: { 'Content-Type': 'application/json', ...(a.headers ?? {}) },
  });
};

const client = createClient('https://example.supabase.co', 'anon-key', {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: fakeFetch as typeof fetch },
});
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));

import { panelReadService } from '../panel-read.service';
import { adminService } from '../admin.service';
import { missingTestAccountColumn, resetTestAccountsProbe } from '../_test-accounts';

/** What PostgREST sends when a select or filter names a column the view does not have. */
const missingColumn = (column: string): Answer => ({
  status: 400,
  body: { code: '42703', message: `column panel_rides.${column} does not exist`, details: null, hint: null },
});

beforeEach(() => {
  requests.length = 0;
  answer = () => ({ status: 200, body: [], headers: { 'Content-Range': '0-0/0' } });
  resetTestAccountsProbe();
});

describe('missingTestAccountColumn', () => {
  it('is true for a missing test-account column and false otherwise', () => {
    expect(missingTestAccountColumn({ code: '42703', message: 'column panel_rides.customer_is_test does not exist' })).toBe(true);
    expect(missingTestAccountColumn({ code: 'PGRST204', message: "Could not find the 'is_test' column" })).toBe(true);
    expect(missingTestAccountColumn({ code: '42703', message: 'column panel_rides.foo does not exist' })).toBe(false);
    expect(missingTestAccountColumn({ code: '500', message: 'is_test' })).toBe(false);
    expect(missingTestAccountColumn(null)).toBe(false);
  });
});

describe('rides and drivers lists', () => {
  it('tests=hide sends customer_is_test=eq.false on panel_rides', async () => {
    await panelReadService.getRidesPage({ filters: { tests: 'hide' }, page: 0, pageSize: 20 });
    const url = requests.find((u) => u.pathname.endsWith('/panel_rides'))!;
    expect(url.searchParams.get('customer_is_test')).toBe('eq.false');
  });

  it('without the filter there is no test-account filter', async () => {
    await panelReadService.getRidesPage({ filters: {}, page: 0, pageSize: 20 });
    const url = requests.find((u) => u.pathname.endsWith('/panel_rides'))!;
    expect(url.searchParams.has('customer_is_test')).toBe(false);
  });

  it('tests=hide sends is_test=eq.false on panel_driver_profiles', async () => {
    await panelReadService.getDriversPage({ filters: { tests: 'hide' }, page: 0, pageSize: 20 });
    const url = requests.find((u) => u.pathname.endsWith('/panel_driver_profiles'))!;
    expect(url.searchParams.get('is_test')).toBe('eq.false');
  });

  it('the rides total filters too', async () => {
    await panelReadService.getRidesTotal({ tests: 'hide' });
    const url = requests.find((u) => u.pathname.endsWith('/panel_rides'))!;
    expect(url.searchParams.get('customer_is_test')).toBe('eq.false');
  });

  it('on the old schema tests=hide rejects with TEST_FILTER_UNAVAILABLE (rides and drivers)', async () => {
    answer = () => missingColumn('customer_is_test');
    await expect(panelReadService.getRidesPage({ filters: { tests: 'hide' }, page: 0, pageSize: 20 }))
      .rejects.toMatchObject({ code: 'TEST_FILTER_UNAVAILABLE' });
    answer = () => missingColumn('is_test');
    await expect(panelReadService.getDriversPage({ filters: { tests: 'hide' }, page: 0, pageSize: 20 }))
      .rejects.toMatchObject({ code: 'TEST_FILTER_UNAVAILABLE' });
  });
});

describe('testAccountsExcluded (is 00777 applied?)', () => {
  it('true when panel_rides has customer_is_test, asked once per session', async () => {
    expect(await panelReadService.testAccountsExcluded()).toBe(true);
    expect(await panelReadService.testAccountsExcluded()).toBe(true);
    const probes = requests.filter((u) => u.pathname.endsWith('/panel_rides'));
    expect(probes).toHaveLength(1);
    expect(probes[0]!.searchParams.get('select')).toBe('customer_is_test');
  });

  it('false on the old schema, asked once', async () => {
    answer = () => missingColumn('customer_is_test');
    expect(await panelReadService.testAccountsExcluded()).toBe(false);
    expect(await panelReadService.testAccountsExcluded()).toBe(false);
    expect(requests.filter((u) => u.pathname.endsWith('/panel_rides'))).toHaveLength(1);
  });

  it('null (unknown) on any other error, and asks again next time', async () => {
    answer = () => ({ status: 500, body: { code: 'XX000', message: 'boom' } });
    expect(await panelReadService.testAccountsExcluded()).toBeNull();
    answer = () => ({ status: 200, body: [] });
    expect(await panelReadService.testAccountsExcluded()).toBe(true);
  });
});

describe('wallet receipts', () => {
  it('the sums join users!inner and leave out test accounts', async () => {
    answer = () => ({ status: 200, body: [{ usd_charged: '10.00', tc_credited: '100.00' }], headers: { 'Content-Range': '0-0/1' } });
    const sums = await adminService.getReceiptSums({});
    expect(sums).toEqual({ usd: 10, tc: 100 });
    const url = requests.find((u) => u.pathname.endsWith('/wallet_receipts'))!;
    expect(url.searchParams.get('select')).toContain('users!wallet_receipts_user_id_fkey!inner(is_test)');
    expect(url.searchParams.get('user.is_test')).toBe('eq.false');
  });

  it('the rows select is_test and keep test receipts', async () => {
    await adminService.getReceiptsPage({ filters: {}, page: 0, pageSize: 20 });
    const url = requests.find((u) => u.pathname.endsWith('/wallet_receipts'))!;
    expect(url.searchParams.get('select')).toMatch(/user:users!wallet_receipts_user_id_fkey\([^)]*is_test/);
    expect([...url.searchParams.keys()].some((k) => k.includes('is_test'))).toBe(false);
  });
});
