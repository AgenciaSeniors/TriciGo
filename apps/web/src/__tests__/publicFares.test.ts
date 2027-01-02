// ============================================================
// TG-129 part 1: the "desde" prices on the four service pages.
//
// Synthetic active rows (plan 2026-12-18-TG-129-public-fares.md, "Acceptance
// with fixed inputs"). Numbers only change through the input rows.
// ============================================================

import { describe, expect, it } from 'vitest';
import {
  BANDS,
  bandIndexAt,
  buildFareTable,
  publicWaitCharge,
  vehiclesForService,
  waitNotice,
  type FareConfigRow,
  type FareRuleRow,
} from '../lib/public-fares';

const MINIMA: Record<string, [number, number, number, number]> = {
  moto_standard: [1663, 580, 580, 1056],
  triciclo_basico: [3591, 1250, 1250, 2336],
  auto_standard: [2818, 1450, 1450, 2277],
  auto_confort: [3390, 1880, 1880, 2640],
};
const WINDOWS: [string, string][] = [
  ['00:00:00', '06:00:00'],
  ['06:00:00', '12:00:00'],
  ['12:00:00', '18:00:00'],
  ['18:00:00', '00:00:00'],
];

function configs(): FareConfigRow[] {
  return Object.keys(MINIMA).map((slug) => ({
    slug,
    min_fare_cup: 100,
    free_wait_minutes: 5,
    per_wait_minute_rate_cup: 79,
  }));
}

function rules(): FareRuleRow[] {
  return Object.entries(MINIMA).flatMap(([slug, mins]) =>
    WINDOWS.map(([start, end], i) => ({
      service_type: slug,
      time_window_start: start,
      time_window_end: end,
      day_of_week: null,
      base_fare_cup: 100,
      per_km_rate_cup: 200,
      per_minute_rate_cup: 10,
      min_fare_cup: mins[i],
      per_wait_minute_rate_cup: null,
    })),
  );
}

const amounts = (table: ReturnType<typeof buildFareTable>) =>
  table.vehicles.flatMap((v) => v.bands.map((b) => b.fromCup));

describe('buildFareTable: the band lower bound per vehicle', () => {
  it.each([
    ['moto', 4],
    ['triciclo', 4],
    ['auto', 8],
    ['mensajeria', 16],
  ])('/%s shows %i amounts, equal adjacent bands included', (service, count) => {
    const table = buildFareTable(vehiclesForService(service), configs(), rules());
    expect(amounts(table)).toHaveLength(count);
    expect(table.vehicles.every((v) => v.bands.length === 4)).toBe(true);
  });

  it('shows each band minimum in Cuban band order', () => {
    const table = buildFareTable(vehiclesForService('auto'), configs(), rules());
    expect(table.vehicles.map((v) => v.slug)).toEqual(['auto_standard', 'auto_confort']);
    expect(table.vehicles[0].bands.map((b) => b.fromCup)).toEqual([2818, 1450, 1450, 2277]);
    expect(table.vehicles[0].bands.map((b) => `${b.start}-${b.end}`)).toEqual([
      '00:00-06:00',
      '06:00-12:00',
      '12:00-18:00',
      '18:00-00:00',
    ]);
  });

  it('accepts minute precision windows as well as seconds', () => {
    const minute = rules().map((r) => ({
      ...r,
      time_window_start: r.time_window_start!.slice(0, 5),
      time_window_end: r.time_window_end!.slice(0, 5),
    }));
    expect(amounts(buildFareTable(vehiclesForService('moto'), configs(), minute))).toEqual([1663, 580, 580, 1056]);
  });

  it('follows a changed minimum and a base above it, never a route quote', () => {
    const changed = rules().map((r) =>
      r.service_type === 'moto_standard' && r.time_window_start === '06:00:00' ? { ...r, min_fare_cup: 625 } : r,
    );
    expect(amounts(buildFareTable(vehiclesForService('moto'), configs(), changed))).toEqual([1663, 625, 580, 1056]);
    const delivery = buildFareTable(vehiclesForService('mensajeria'), configs(), changed);
    expect(delivery.vehicles.find((v) => v.slug === 'moto_standard')!.bands.map((b) => b.fromCup)).toEqual([
      1663, 625, 580, 1056,
    ]);

    const base = changed.map((r) =>
      r.service_type === 'moto_standard' && r.time_window_start === '06:00:00' ? { ...r, base_fare_cup: 700 } : r,
    );
    expect(amounts(buildFareTable(vehiclesForService('moto'), configs(), base))[1]).toBe(700);
  });

  it('hides a vehicle whose configuration floor is above a band minimum', () => {
    const cfg = configs().map((c) => (c.slug === 'moto_standard' ? { ...c, min_fare_cup: 600 } : c));
    const table = buildFareTable(vehiclesForService('mensajeria'), cfg, rules());
    expect(table.vehicles.map((v) => v.slug)).toEqual(['triciclo_basico', 'auto_standard', 'auto_confort']);
  });
});

describe('buildFareTable: bad inputs show no guessed number', () => {
  const moto = (mutate: (rs: FareRuleRow[]) => FareRuleRow[]) =>
    buildFareTable(vehiclesForService('mensajeria'), configs(), mutate(rules()));
  const isMoto = (r: FareRuleRow) => r.service_type === 'moto_standard';

  it.each<[string, (rs: FareRuleRow[]) => FareRuleRow[]]>([
    ['a missing band', (rs) => rs.filter((r) => !(isMoto(r) && r.time_window_start === '12:00:00'))],
    ['two overlapping bands', (rs) => [...rs, { ...rs.find(isMoto)!, time_window_start: '05:00:00', time_window_end: '07:00:00' }]],
    ['a duplicated band', (rs) => [...rs, { ...rs.find(isMoto)! }]],
    ['a band restricted to Sunday', (rs) => rs.map((r) => (isMoto(r) && r.time_window_start === '00:00:00' ? { ...r, day_of_week: [0] } : r))],
    ['a null minimum', (rs) => rs.map((r) => (isMoto(r) && r.time_window_start === '00:00:00' ? { ...r, min_fare_cup: null } : r))],
    ['a negative base', (rs) => rs.map((r) => (isMoto(r) && r.time_window_start === '00:00:00' ? { ...r, base_fare_cup: -5 } : r))],
    ['an unsupported boundary', (rs) => rs.map((r) => (isMoto(r) && r.time_window_start === '00:00:00' ? { ...r, time_window_start: '00:00:30' } : r))],
  ])('%s hides only that vehicle', (_name, mutate) => {
    const table = moto(mutate);
    expect(table.vehicles.map((v) => v.slug)).toEqual(['triciclo_basico', 'auto_standard', 'auto_confort']);
    expect(amounts(table)).toHaveLength(12);
  });

  it('every day listed explicitly still counts as all days', () => {
    const all = rules().map((r) => ({ ...r, day_of_week: [0, 1, 2, 3, 4, 5, 6] }));
    expect(amounts(buildFareTable(vehiclesForService('moto'), configs(), all))).toHaveLength(4);
  });

  it('omits an inactive vehicle (no configuration row)', () => {
    const cfg = configs().filter((c) => c.slug !== 'auto_confort');
    const table = buildFareTable(vehiclesForService('auto'), cfg, rules());
    expect(table.vehicles.map((v) => v.slug)).toEqual(['auto_standard']);
  });
});

describe('bandIndexAt: the schedule boundaries', () => {
  const cases: [string, number][] = [
    ['05:59', 0],
    ['06:00', 1],
    ['11:59', 1],
    ['12:00', 2],
    ['17:59', 2],
    ['18:00', 3],
    ['23:59', 3],
    ['00:00', 0],
  ];
  it.each(cases)('%s is in column %i (minute precision)', (t, i) => expect(bandIndexAt(t)).toBe(i));
  it.each(cases)('%s:00 is in column %i (second precision)', (t, i) => expect(bandIndexAt(`${t}:00`)).toBe(i));
  it('has four bands that cover the day', () => {
    expect(BANDS.map((b) => b.start)).toEqual(['00:00', '06:00', '12:00', '18:00']);
  });
});

describe('waiting: the rule, never an amount', () => {
  it('charges full minutes after the free ones, up to the cap', () => {
    expect(publicWaitCharge(5 * 60, 5, 79, 20)).toBe(0);
    expect(publicWaitCharge(5 * 60 + 59, 5, 79, 20)).toBe(0);
    expect(publicWaitCharge(6 * 60, 5, 79, 20)).toBe(79);
    expect(publicWaitCharge(60 * 60, 5, 79, 20)).toBe(20 * 79);
  });

  it('names the free minutes and the cap', () => {
    expect(waitNotice([5], 20)).toBe(
      'Si tu conductor te espera más de 5 minutos, se cobra cada minuto completo adicional, hasta un máximo de 20 minutos.',
    );
  });

  it('handles one and zero free minutes', () => {
    expect(waitNotice([1], 20)).toContain('más de 1 minuto,');
    expect(waitNotice([0], 20)).toBe(
      'Si tu conductor te espera, se cobra cada minuto completo de espera, hasta un máximo de 20 minutos.',
    );
  });

  it('gives no minute count it could not read', () => {
    const noCap = waitNotice([5], null);
    expect(noCap).toBe('Si tu conductor te espera más de 5 minutos, se cobra cada minuto completo adicional, con un máximo de minutos cobrados.');
    const mixed = waitNotice([5, 3], null);
    expect(mixed).not.toMatch(/\d/);
    expect(waitNotice([], null)).not.toMatch(/\d/);
  });
});
