import { describe, expect, it, vi } from 'vitest';
import { BANDS, type FareRuleRow } from '../lib/public-fares';
import { currentMinimum } from '../lib/useMinimum';
import { breaker } from '../components/journey/breakers';
import { seaPoint, wavePhase } from '../components/journey/sea';
import { GET } from '../app/api/fare-bands/route';
import { getPublicFaresServer } from '../lib/public-fares-server';

vi.mock('../lib/public-fares-server', () => ({ getPublicFaresServer: vi.fn() }));
const read = vi.mocked(getPublicFaresServer);
const slug = 'triciclo_basico';
const floors = [3030, 1210, 1310, 2110];
const bands = BANDS.map((band, i) => ({ ...band, fromCup: floors[i]! }));
const table = { vehicles: [{ slug, bands, freeWaitMinutes: 5 }] };

describe('public minimums in the journey', () => {
  it('publishes calculated bands without exposing rules or the location of a passenger', async () => {
    const rules: FareRuleRow[] = bands.map(b => ({
      service_type: slug, time_window_start: b.start, time_window_end: b.end, day_of_week: null,
      base_fare_cup: 320, per_km_rate_cup: 480, per_minute_rate_cup: 25, min_fare_cup: b.fromCup,
      per_wait_minute_rate_cup: 5,
    }));
    read.mockResolvedValueOnce({ ok: true, data: {
      configs: [{ slug, min_fare_cup: 1200, free_wait_minutes: 5, per_wait_minute_rate_cup: 5 }],
      rules, zoneMinimums: [], tripMinimums: {}, maxBillableWaitMinutes: null,
    } });
    const response = await GET();
    expect(await response.json()).toEqual(table);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
  it('publishes no amount on a failed read', async () => {
    read.mockResolvedValueOnce({ ok: false, reason: 'timeout' });
    expect(await (await GET()).json()).toEqual({ vehicles: [] });
  });
  it.each([
    ['2026-12-29T04:59:59Z', 3], ['2026-12-29T05:00:00Z', 0],
    ['2026-12-29T11:00:00Z', 1], ['2026-12-29T17:00:00Z', 2],
    ['2026-12-29T23:00:00Z', 3], ['2026-07-05T10:00:00Z', 1],
  ] as const)('uses the Cuba band at %s', (date, index) => {
    expect(currentMinimum(table, slug, new Date(date))?.fromCup).toBe(floors[index]);
  });
  it('never guesses a price when a row, vehicle or hour is missing', () => {
    expect(currentMinimum(table, 'auto_confort', new Date())).toBeNull();
    const vehicle = table.vehicles[0]!;
    for (const invalid of [bands.slice(1), [...bands].reverse(), bands.map(b => ({ ...b, fromCup: NaN }))]) {
      expect(currentMinimum({ vehicles: [{ ...vehicle, bands: invalid }] }, slug, new Date())).toBeNull();
    }
  });
});

it('advances a crest from the horizon towards the wall without scroll input', () => {
  const fixedPhase = wavePhase(.45, 0);
  const nextDepth = 20 / (fixedPhase - 1.62) - .27;
  expect(nextDepth).toBeGreaterThan(.45);
  expect(wavePhase(nextDepth, 1)).toBeCloseTo(fixedPhase);
  expect(wavePhase(.45, 1)).not.toBe(fixedPhase);
});

it('keeps the skyline steady while moving the painted water at a fixed scroll offset', () => {
  for (const x of [-300, 0, 300]) {
    expect(seaPoint(x, 0, 0, 220)).toEqual(seaPoint(x, 0, 1, 220));
    expect(seaPoint(x, .82, 0, 220)).not.toEqual(seaPoint(x, .82, 1, 220));
  }
});

it('alternates strong and small impacts with the same phase after each 19 second loop', () => {
  for (const time of [1.05, 7.3, 13.7]) {
    const hit = breaker(time);
    expect(hit.cycle % 2).toBe(0);
    expect(hit.age).toBeCloseTo(1, 0);
    expect(breaker(time + 19).age).toBeCloseTo(hit.age);
    expect(breaker(time + 19).left).toBe(hit.left);
    expect(breaker(time + 19 / 6).cycle % 2).toBe(1);
  }
});
