import { createClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The money of a company's month (#2063, R4 and R5). The server gives 1,000
// rows at most and keeps microseconds: an invoice of 1,001 rides had 1,000,
// with a total that looked right, and a ride of the last millisecond of a month
// was in no invoice at all. The client is the real one; what answers it below
// does what PostgREST does with the filters, the order, the limit and the count.

const COMPANY = '00000000-0000-4000-8000-0000000000a1';
const LUIS = '00000000-0000-4000-8000-000000000013';

interface Ride { id: string; ride_id: string; corporate_account_id: string; employee_user_id: string; fare_trc: number; created_at: string }
let rides: Ride[];
let maxRows: number;
let asked: URL[];
/** Runs before the answer number n (from 1) to the rides. */
let between: (n: number) => void;
/** How the server says how many there are. */
let countAs: (page: Ride[], found: Ride[]) => Record<string, string>;

const id = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const ride = (n: number, createdAt: string, fare = 50): Ride => ({
  id: id(n), ride_id: `r-${n}`, corporate_account_id: COMPANY, employee_user_id: LUIS, fare_trc: fare, created_at: createdAt,
});
/** Microseconds since 1970, as a timestamptz compares them. */
function micros(at: string): bigint {
  const [, seconds, fraction = ''] = /^(.*?:\d\d:\d\d)(?:\.(\d+))?(?:Z|\+00:00)$/.exec(at)!;
  return BigInt(Date.parse(`${seconds}Z`)) * 1000n + BigInt(fraction.padEnd(6, '0').slice(0, 6));
}

function matches(one: Ride, column: string, filter: string): boolean {
  const [, op, raw] = /^(\w+)\.(.*)$/.exec(filter)!;
  const value = raw!.replace(/^"|"$/g, '');
  const mine = one[column as keyof Ride] as string;
  if (op === 'eq') return column === 'created_at' ? micros(mine) === micros(value) : mine === value;
  const [a, b] = column === 'created_at' ? [micros(mine), micros(value)] : [mine, value];
  return op === 'gt' ? a > b : op === 'gte' ? a >= b : op === 'lt' ? a < b : op === 'lte' ? a <= b : false;
}

function corporateRides(url: URL): Response {
  asked.push(url);
  between(asked.length);
  let found = rides.filter((one) => ['corporate_account_id', 'created_at', 'id'].every((column) =>
    url.searchParams.getAll(column).every((filter) => matches(one, column, filter))));
  const or = url.searchParams.get('or');
  if (or) {
    // (created_at.gt."X",and(created_at.eq."X",id.gt."Y"))
    const [, after, same, beyond] = /^\(created_at\.(gt\."[^"]+"),and\(created_at\.(eq\."[^"]+"),id\.(gt\."[^"]+")\)\)$/.exec(or)!;
    found = found.filter((one) => matches(one, 'created_at', after!) || (matches(one, 'created_at', same!) && matches(one, 'id', beyond!)));
  }
  if (url.searchParams.get('order') === 'created_at.asc,id.asc') {
    found = [...found].sort((a, b) => Number(micros(a.created_at) - micros(b.created_at)) || a.id.localeCompare(b.id));
  }
  const page = found.slice(0, Math.min(Number(url.searchParams.get('limit') ?? Infinity), maxRows));
  return new Response(JSON.stringify(page), {
    status: 200,
    headers: { 'content-type': 'application/json', ...countAs(page, found) },
  });
}

interface Person { id: string; user_id: string; full_name: string; phone: string; created_at: string; is_active: boolean }
let people: Person[];
/** Runs before the answer number n (from 1) to the employees. An answer of its own goes out instead. */
let betweenPeople: (n: number) => Response | void;
let peopleAsked: number;

/** get_corporate_employees as PostgREST answers a function that returns rows: newest first, and it takes the same filters. */
function employees(url: URL): Response {
  const instead = betweenPeople(++peopleAsked);
  if (instead) return instead;
  let found = [...people].sort((a, b) => Number(micros(b.created_at) - micros(a.created_at)) || a.id.localeCompare(b.id));
  const or = url.searchParams.get('or');
  if (or) {
    const [, at, beyond] = /^\(created_at\.lt\."([^"]+)",and\(created_at\.eq\."[^"]+",id\.gt\."([^"]+)"\)\)$/.exec(or)!;
    found = found.filter((one) => micros(one.created_at) < micros(at!) || (micros(one.created_at) === micros(at!) && one.id > beyond!));
  }
  const page = found.slice(0, Math.min(Number(url.searchParams.get('limit') ?? Infinity), maxRows));
  return Response.json(page, { headers: { 'content-range': page.length ? `0-${page.length - 1}/${found.length}` : `*/${found.length}` } });
}

const client = createClient('https://api.test', 'sb_publishable_test', {
  auth: { persistSession: false, autoRefreshToken: false },
  global: {
    fetch: async (input: RequestInfo | URL) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (url.pathname === '/rest/v1/corporate_rides') return corporateRides(url);
      if (url.pathname === '/rest/v1/rpc/get_corporate_employees') {
        return employees(url);
      }
      return Response.json({ id: COMPANY, name: 'Clínica Sol', monthly_budget_trc: 200_000, contact_phone: '+5350000001' });
    },
  },
});
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));

import { corporateService, readMonthRides } from '../corporate.service';
import { invoiceService } from '../invoice.service';

beforeEach(() => {
  maxRows = 1000;
  asked = [];
  between = () => {};
  betweenPeople = () => {};
  peopleAsked = 0;
  people = [{ id: 'e-luis', user_id: LUIS, full_name: 'Luis Díaz', phone: '+5350000003', created_at: '2025-01-01T00:00:00+00:00', is_active: true }];
  countAs = (page, found) => ({ 'content-range': page.length ? `0-${page.length - 1}/${found.length}` : `*/${found.length}` });
  // Several at the same instant: the order needs more than the time.
  rides = Array.from({ length: 2501 }, (_, i) => ride(i, new Date(Date.UTC(2026, 11, 2) + Math.floor(i / 7) * 60_000).toISOString()));
});

describe('every ride of the month', () => {
  it('is in the invoice and in the report, however many there are', async () => {
    const invoice = await invoiceService.generateMonthlyInvoice(COMPANY, 2026, 12);
    expect([invoice.total_rides, invoice.total_trc]).toEqual([2501, 125_050]);
    expect(new Set(invoice.items.map((item) => item.ride_id)).size).toBe(2501);
    expect(invoice.items.map((item) => item.date)).toEqual(invoice.items.map((item) => item.date).sort());
    expect(asked).toHaveLength(3);

    const report = await corporateService.getEmployeeReport(COMPANY, 2026, 12);
    expect(report).toMatchObject([{ name: 'Luis Díaz', total_rides: 2501, total_spent_trc: 125_050 }]);
  });

  it('also when the server gives fewer at once than it was asked for', async () => {
    maxRows = 700;
    expect(await readMonthRides(COMPANY, 2026, 12)).toHaveLength(2501);
  });

  it('is there once when another one is charged between two parts', async () => {
    // Its time is before what was already read: by position, one of the others came twice.
    between = (n) => { if (n === 2) rides.push(ride(9999, '2026-12-02T00:00:00.000001+00:00')); };
    const read = await readMonthRides(COMPANY, 2026, 12);
    expect(read).toHaveLength(2501);
    expect(new Set(read.map((one) => one.id)).size).toBe(2501);
  });

  it.each([
    ['the server stops answering rows', () => { between = (n) => { if (n === 2) maxRows = 0; }; }],
    ['the server does not say how many there are', () => { countAs = () => ({}); }],
    // As PostgREST answers without a count: it asked again from the first ride, for ever.
    ['the server says that it did not count them', () => { countAs = (page) => ({ 'content-range': page.length ? `0-${page.length - 1}/*` : '*/*' }); }],
    // RLS answers another account, or none, with no rows and a count of 0.
    ['the session changes between two parts', () => { between = (n) => { if (n === 2) rides = []; }; }],
  ])('or there is no invoice: %s', async (_when, breaks) => {
    const all = rides;
    breaks();
    await expect(invoiceService.generateMonthlyInvoice(COMPANY, 2026, 12)).rejects.toMatchObject({ code: 'CORPORATE_MONTH_INCOMPLETE' });
    expect(asked.length).toBeLessThanOrEqual(4);
    asked = [];
    maxRows = 1000;
    rides = all;
    await expect(corporateService.getEmployeeReport(COMPANY, 2026, 12)).rejects.toMatchObject({ code: 'CORPORATE_MONTH_INCOMPLETE' });
  });

  it('is what the app says this month has spent, and it says nothing when it cannot be read', async () => {
    // Still December in Cuba (23:30), January everywhere else.
    vi.useFakeTimers({ now: new Date('2027-01-01T03:30:00Z'), toFake: ['Date'] });
    try {
      rides.push(ride(9000, '2027-01-01T04:00:00+00:00', 999));
      expect(await corporateService.getBillingSummary(COMPANY)).toEqual({ total_rides: 2501, total_spent_trc: 125_050, budget_remaining_trc: 74_950 });
      expect(await corporateService.getEmployeeReport(COMPANY)).toMatchObject([{ total_rides: 2501 }]);
      countAs = () => ({});
      await expect(corporateService.getBillingSummary(COMPANY)).rejects.toMatchObject({ code: 'CORPORATE_MONTH_INCOMPLETE' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('a month without rides is one question and nothing to add up', async () => {
    rides = [];
    expect(await invoiceService.generateMonthlyInvoice(COMPANY, 2026, 12)).toMatchObject({ total_rides: 0, total_trc: 0 });
    expect(asked).toHaveLength(1);
  });
});

describe('the end of the month', () => {
  // Midnight in Cuba is 04:00Z this winter.
  const LAST = '2027-01-01T03:59:59.999500+00:00';
  const FIRST = '2027-01-01T04:00:00+00:00';

  it('a ride of its last millisecond is in that month and in no other', async () => {
    rides = [ride(1, LAST, 70), ride(2, FIRST, 30)];
    const totals = async (year: number, month: number) => (await invoiceService.generateMonthlyInvoice(COMPANY, year, month)).total_trc;
    expect([await totals(2026, 12), await totals(2027, 1)]).toEqual([70, 30]);
    const report = async (year: number, month: number) => (await corporateService.getEmployeeReport(COMPANY, year, month))[0]?.total_spent_trc;
    expect([await report(2026, 12), await report(2027, 1)]).toEqual([70, 30]);
  });
});

// Cross-review of #2063: whoever came after the first 1,000 was "Sin nombre" in the invoice, with no phone.
describe('the employees behind those rides, in a company with more than 1,000', () => {
  beforeEach(() => {
    rides = [ride(1, '2026-12-02T00:00:00+00:00')];
    // Luis is the oldest one, so the last to be read. Many came at the same instant.
    people.push(...Array.from({ length: 1000 }, (_, i) => ({
      id: id(i), user_id: `u-${i}`, full_name: `Persona ${i}`, phone: `+53500${i}`, created_at: '2025-06-01T00:00:00+00:00', is_active: true,
    })));
  });

  it('all have their name', async () => {
    const invoice = await invoiceService.generateMonthlyInvoice(COMPANY, 2026, 12);
    expect(invoice.items).toMatchObject([{ employee_name: 'Luis Díaz', employee_phone: '+5350000003' }]);
    expect(peopleAsked).toBe(2);
  });

  it('are listed once each, newest first, also when the server gives fewer at once', async () => {
    maxRows = 300;
    const listed = await corporateService.getEmployees(COMPANY, 0, 2000);
    expect(new Set(listed.map((one) => one.id)).size).toBe(1001);
    expect(listed).toHaveLength(1001);
    expect([listed[0]!.users.full_name, listed.at(-1)!.users.full_name]).toEqual(['Persona 0', 'Luis Díaz']);
  });

  it.each([
    ['the server stops answering rows', () => { maxRows = 0; }],
    // Another account signed in: the function refuses it.
    ['the session changes between two parts', () => Response.json({ code: '42501', message: 'not_corporate_admin' }, { status: 403 })],
  ])('or there is no invoice: %s', async (_when, breaks) => {
    betweenPeople = (n) => (n === 2 ? breaks() : undefined);
    await expect(invoiceService.generateMonthlyInvoice(COMPANY, 2026, 12)).rejects.toMatchObject({ code: expect.any(String) });
  });
});
