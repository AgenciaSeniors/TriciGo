import { beforeEach, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { setSupabaseClient } from '../../client';
import { resetServerClock } from '../../serverClock';
import { panelMetricPeriod, panelMetricsService, shiftHavanaDate } from '../panel-metrics.service';

interface Ride extends Record<string, unknown> { id: string; created_at: string; accepted_at: string | null; status: string }
let rows: Ride[];
let requests: { method: string; query: URLSearchParams }[];
let missingCount: boolean;
let failOffset: number | null;
let partial: boolean;
let drift: boolean;
const ride = (id: string, extra: Partial<Ride> = {}): Ride => ({
  id, created_at: '2026-12-10T12:00:00.000Z', accepted_at: null, status: 'searching',
  estimated_fare_cup: 0, dispatch_round: 0, service_type: 'triciclo', payment_method: 'cash', final_fare_cup: 100,
  customer_is_test: false, driver_is_test: false,
  ...extra,
});
beforeEach(() => {
  resetServerClock(); rows = []; requests = []; missingCount = false; failOffset = null; partial = false; drift = false;
  setSupabaseClient(createClient('https://fixture.invalid', 'fixture-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      const query = url.searchParams;
      const method = init?.method ?? 'GET';
      requests.push({ method, query });
      let matches = rows.slice();
      for (const [key, filter] of query) {
        if (filter.startsWith('gte.')) matches = matches.filter(row => row[key] != null && String(row[key]) >= filter.slice(4));
        if (filter.startsWith('lt.')) matches = matches.filter(row => row[key] != null && String(row[key]) < filter.slice(3));
        if (filter.startsWith('gt.')) matches = matches.filter(row => Number(row[key]) > Number(filter.slice(3)));
        if (filter.startsWith('eq.')) matches = matches.filter(row => String(row[key]) === filter.slice(3));
        if (filter.startsWith('in.')) matches = matches.filter(row => filter.slice(4, -1).split(',').includes(String(row[key])));
      }
      const offset = Number(query.get('offset') ?? 0);
      if (failOffset === offset) return new Response(JSON.stringify({ message: 'Read failed' }), { status: 500 });
      for (const ordering of (query.get('order')?.split(',') ?? []).reverse()) {
        const [key, dir] = ordering.split('.');
        matches.sort((a, b) => (String(a[key!]) < String(b[key!]) ? -1 : String(a[key!]) > String(b[key!]) ? 1 : 0) * (dir === 'asc' ? 1 : -1));
      }
      const count = matches.length + (drift && offset > 0 ? 1 : 0);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (!missingCount) headers['Content-Range'] = `*/${count}`;
      const page = matches.slice(offset, offset + Number(query.get('limit') ?? matches.length));
      return new Response(method === 'HEAD' ? null : JSON.stringify(partial ? page.slice(0, -1) : page), { headers });
    } },
  }));
});
const at = Date.parse('2026-12-15T04:00:00Z');

describe('Havana period contract', () => {
  it('has seven inclusive dates in the extension, independent of host timezone', () => {
    const p = panelMetricPeriod(7, at);
    expect(p).toMatchObject({ startDay: '2026-12-09', endDay: '2026-12-15', start: '2026-12-09T04:00:00.000Z', end: '2026-12-16T04:00:00.000Z', days: 7 });
    expect(panelMetricPeriod(7, at - 1).endDay).toBe('2026-12-14');
  });
  it('resolves both boundaries in winter, over year rollover, and around transitions', () => {
    expect(panelMetricPeriod(7, Date.parse('2026-01-02T05:00:00Z'))).toMatchObject({ start: '2025-12-27T05:00:00.000Z', end: '2026-01-03T05:00:00.000Z' });
    expect(panelMetricPeriod(1, Date.parse('2026-03-08T12:00:00Z'))).toMatchObject({ start: '2026-03-08T05:00:00.000Z', end: '2026-03-09T04:00:00.000Z' });
    expect(panelMetricPeriod(1, Date.parse('2027-11-07T04:30:00Z')).start).toBe('2027-11-07T04:00:00.000Z');
    expect(shiftHavanaDate('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('offers the last complete Monday week, not a rolling week', () => {
    expect(panelMetricPeriod('last-week', at)).toMatchObject({ startDay: '2026-12-07', endDay: '2026-12-13', days: 7 });
  });
});

describe('recorded acceptance cohort', () => {
  it('filters each count by its own timestamp and exact edges with no driver or offer inference', async () => {
    const p = panelMetricPeriod(7, at);
    rows = [
      ride('before', { created_at: '2026-12-09T03:59:59.999Z' }),
      ride('first', { created_at: p.start, estimated_fare_cup: 200 }),
      ride('last', { created_at: '2026-12-16T03:59:59.999Z', dispatch_round: 1 }),
      ride('end', { created_at: p.end }),
      ride('old-completed', { created_at: '2026-12-01T12:00:00.000Z', accepted_at: p.start, status: 'completed' }),
      ride('cancel-accepted', { accepted_at: '2026-12-10T10:00:00.000Z', status: 'canceled' }),
      ride('cancel-before', { status: 'canceled', driver_id: 'd1' }),
      ride('open', { accepted_at: '2026-12-16T03:59:59.999Z', status: 'in_progress' }),
      ride('accepted-outside', { accepted_at: p.end, status: 'completed' }),
      ride('accepted-before', { accepted_at: '2026-12-09T03:59:59.999Z' }),
    ];
    const result = await panelMetricsService.getFunnel(p);
    expect(result).toMatchObject({ requests: 7, quoted: 1, dispatched: 1, createdCompleted: 1, accepted: 3, completed: 1, canceled: 1, open: 1, comparison: 'unavailable' });
    expect(result.completionRate).toBeCloseTo(100 / 3);
    const acceptanceReads = requests.filter(r => r.query.has('accepted_at'));
    expect(acceptanceReads).toHaveLength(4);
    for (const request of requests) {
      expect(request.method).toBe('HEAD');
      expect(request.query.getAll(request.query.has('accepted_at') ? 'accepted_at' : 'created_at')).toEqual([`gte.${p.start}`, `lt.${p.end}`]);
    }
  });
  it('keeps acceptances visible when the creation cohort is zero and returns unavailable rates for zero denominators', async () => {
    rows = [ride('old', { created_at: '2026-11-01T12:00:00.000Z', accepted_at: '2026-12-10T12:00:00.000Z', status: 'completed' })];
    expect(await panelMetricsService.getFunnel(panelMetricPeriod(7, at))).toMatchObject({ requests: 0, accepted: 1, completed: 1, quotedRate: null, dispatchedRate: null, completionRate: 100 });
    rows = [];
    expect((await panelMetricsService.getFunnel(panelMetricPeriod(7, at))).completionRate).toBeNull();
  });
  it('does not count a completed ride in dispute as an open acceptance (R2)', async () => {
    rows = [ride('disputed', { accepted_at: '2026-12-10T12:00:00.000Z',
      completed_at: '2026-12-10T13:00:00.000Z', status: 'disputed' })];
    expect(await panelMetricsService.getFunnel(panelMetricPeriod(7, at)))
      .toMatchObject({ accepted: 1, completed: 0, canceled: 0, open: 0 });
  });

  it('counts only explicitly active acceptance states, excluding unknown statuses', async () => {
    const accepted_at = '2026-12-10T12:00:00.000Z';
    rows = [
      ...['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination']
        .map(status => ride(status, { accepted_at, status })),
      ride('disputed', { accepted_at, status: 'disputed', completed_at: '2026-12-10T13:00:00.000Z' }),
      ride('completed', { accepted_at, status: 'completed' }),
      ride('canceled', { accepted_at, status: 'canceled' }),
      ride('searching', { accepted_at, status: 'searching' }),
      ride('unknown', { accepted_at, status: 'future_terminal_status' }),
    ];
    expect(await panelMetricsService.getFunnel(panelMetricPeriod(7, at)))
      .toMatchObject({ accepted: 10, completed: 1, canceled: 1, open: 5 });
  });

  it('rejects missing or failed counts instead of inventing zero', async () => {
    missingCount = true;
    await expect(panelMetricsService.getFunnel(panelMetricPeriod(7, at))).rejects.toThrow('Metric count unavailable');
    missingCount = false; failOffset = 0;
    await expect(panelMetricsService.getFunnel(panelMetricPeriod(7, at))).rejects.toMatchObject({ message: 'Read failed' });
  });
});

describe('reports on one fully paged creation cohort', () => {
  it('reconciles final CUP, both dimensions, all requests by hour including zero dates, and seven future labels', async () => {
    rows = [
      ride('a', { created_at: '2026-12-09T04:00:00.000Z', status: 'completed', final_fare_cup: 300, completed_at: '2026-12-20T00:00:00Z' }),
      ride('b', { created_at: '2026-12-10T04:00:00.000Z', status: 'completed', final_fare_cup: 150, service_type: null, payment_method: null }),
      ride('c', { created_at: '2026-12-10T05:00:00.000Z', status: 'canceled' }),
      ride('outside', { created_at: '2026-12-09T03:59:59.999Z', status: 'completed', final_fare_cup: 999 }),
    ];
    const report = await panelMetricsService.getReports(panelMetricPeriod(7, at));
    expect(report.state).toBe('complete');
    if (report.state !== 'complete') throw new Error('Expected complete report');
    expect(report.rows.map(row => row.id)).toEqual(['c', 'b', 'a']);
    expect(report.daily).toHaveLength(7);
    expect(report.daily.reduce((sum, day) => sum + day.revenue, 0)).toBe(450);
    expect(report.services).toEqual([{ service_type: 'unknown', count: 1, revenue: 150 }, { service_type: 'triciclo', count: 1, revenue: 300 }]);
    expect(report.payments.reduce((sum, group) => sum + group.count, 0)).toBe(2);
    expect(report.hours).toHaveLength(24);
    expect(report.hours[0]!.avg_rides).toBeCloseTo(2 / 7);
    expect(report.hours[1]!.avg_rides).toBeCloseTo(1 / 7);
    expect(report.hours[2]!.avg_rides).toBe(0);
    expect(report.forecast.map(day => day.day)).toEqual(['2026-12-16','2026-12-17','2026-12-18','2026-12-19','2026-12-20','2026-12-21','2026-12-22']);
    expect(requests[0]!.query.get('select')).not.toContain('*');
    expect(requests[0]!.query.get('order')).toBe('created_at.desc,id.desc');
  });
  it('reads beyond a server row cap in stable pages and exports all 1001 records', async () => {
    rows = Array.from({ length: 1001 }, (_, i) => ride(String(i).padStart(5, '0')));
    const report = await panelMetricsService.getReports(panelMetricPeriod(7, at));
    expect(report.state === 'complete' && report.rows.length).toBe(1001);
    expect(requests.map(r => Number(r.query.get('offset')))).toEqual([0, 500, 1000]);
  });
  it('permits exactly 5000 but refuses any partial total above 5000', async () => {
    rows = Array.from({ length: 5000 }, (_, i) => ride(String(i)));
    expect((await panelMetricsService.getReports(panelMetricPeriod(7, at))).state).toBe('complete');
    rows.push(ride('5001'));
    expect(await panelMetricsService.getReports(panelMetricPeriod(7, at))).toMatchObject({ state: 'limited', total: 5001, cap: 5000 });
    // Reads 5000 and then 5001 fake rows in pages of 500; it took 6.2 s on a loaded CI runner (5 s default).
  }, 30_000);
  it('rejects a missing count, partial page, changing total or failed later page', async () => {
    rows = Array.from({ length: 501 }, (_, i) => ride(String(i)));
    missingCount = true;
    await expect(panelMetricsService.getReports(panelMetricPeriod(7, at))).rejects.toThrow('Report data unavailable');
    missingCount = false; partial = true;
    await expect(panelMetricsService.getReports(panelMetricPeriod(7, at))).rejects.toThrow('Incomplete report page');
    partial = false; drift = true;
    await expect(panelMetricsService.getReports(panelMetricPeriod(7, at))).rejects.toThrow('Report population changed');
    drift = false; failOffset = 500;
    await expect(panelMetricsService.getReports(panelMetricPeriod(7, at))).rejects.toMatchObject({ message: 'Read failed' });
  });
  it('distinguishes no population from measured zero and missing final fare', async () => {
    const empty = await panelMetricsService.getReports(panelMetricPeriod(7, at));
    expect(empty.state === 'complete' && empty.forecast).toEqual([]);
    rows = [ride('zero', { status: 'completed', final_fare_cup: 0 })];
    const zero = await panelMetricsService.getReports(panelMetricPeriod(7, at));
    expect(zero.state === 'complete' && zero.forecast.map(day => day.revenue)).toEqual([0,0,0,0,0,0,0]);
    rows = [ride('missing', { status: 'completed', final_fare_cup: null })];
    await expect(panelMetricsService.getReports(panelMetricPeriod(7, at))).rejects.toThrow('Completed fare unavailable');
  });
});
