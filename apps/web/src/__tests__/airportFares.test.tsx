// ============================================================
// The airport pages: measured distances and real prices (TG-129, D10 and D13).
//
// The pages said 16-18 km to El Vedado, 20-22 to Miramar and 30-35 to the beaches.
// The road is 18, 17 and 43 to 49 km. And they had no price at all.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({ result: null as unknown }));
vi.mock('@/lib/public-fares-server', () => ({ getPublicFaresServer: async () => server.result }));
vi.mock('@/lib/blog-server', () => ({ getPublishedSlugsServer: async () => [] }));

import AirportHubPage, { revalidate as hubRevalidate } from '../app/transporte/aeropuerto-la-habana/page';
import AirportRoutePage, { revalidate as routeRevalidate } from '../app/transporte/aeropuerto-la-habana/[destino]/page';
import { AIRPORT, AIRPORT_ROUTES, getRouteBySlug } from '../lib/airport-routes';
import { buildRouteFares, tripKey, type FareRuleRow, type ZoneMinimumRow } from '../lib/public-fares';

// The rules of 2026-12-23, as anyone can read them: base, per km, per minute, minimum.
const RATES: Record<string, [number, number, number, number][]> = {
  auto_standard: [[650, 1193, 97, 4142], [232, 1038, 38, 1953], [754, 801, 0, 1953], [437, 1067, 59, 3347]],
  auto_confort: [[849, 1549, 121, 4567], [296, 1347, 54, 2533], [983, 1037, 0, 2533], [566, 1388, 81, 3557]],
};
const STARTS = ['00:00:00', '06:00:00', '12:00:00', '18:00:00'];
const MINIMUMS: ZoneMinimumRow[] = [
  { service_type: 'auto_standard', min_fare_cup: 24250, zone_name: 'Aeropuerto José Martí' },
  { service_type: 'auto_confort', min_fare_cup: 29100, zone_name: 'Aeropuerto José Martí' },
];

function data(over: { zoneMinimums?: ZoneMinimumRow[]; read?: boolean; rules?: (r: FareRuleRow) => FareRuleRow | null } = {}) {
  const rules = Object.entries(RATES).flatMap(([slug, bands]) => bands.map(([base, km, min, floor], i): FareRuleRow => ({
    service_type: slug, time_window_start: STARTS[i]!, time_window_end: STARTS[(i + 1) % 4]!, day_of_week: null,
    base_fare_cup: base, per_km_rate_cup: km, per_minute_rate_cup: min, min_fare_cup: floor, per_wait_minute_rate_cup: null,
  })));
  return {
    configs: Object.keys(RATES).map((slug) => ({ slug, min_fare_cup: 100, free_wait_minutes: 5, per_wait_minute_rate_cup: 79 })),
    rules: over.rules ? rules.flatMap((r) => over.rules!(r) ?? []) : rules,
    maxBillableWaitMinutes: 20,
    zoneMinimums: [] as ZoneMinimumRow[],
    tripMinimums: Object.fromEntries(AIRPORT_ROUTES.map((r) => [tripKey(r.trip.stop), { rows: over.zoneMinimums ?? MINIMUMS, read: over.read ?? true }])),
  };
}

const trip = (slug: string) => getRouteBySlug(slug)!.trip;
function draw(element: ReactElement) {
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(element);
  return container.querySelector('main')!;
}
const route = async (slug: string) => draw(await AirportRoutePage({ params: Promise.resolve({ destino: slug }) }));
const table = (page: HTMLElement) => [...page.querySelectorAll('table[data-route-fares] tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent));

beforeEach(() => { server.result = { ok: true, data: data() }; });

describe('the price of a measured trip', () => {
  it('is the one the app gives, to the nearest 50: base, km and minutes, never under the airport minimum', () => {
    // El Vedado, 18.215 km and 23.6 min. At night 650 + 1193 × 18.215 + 97 × 23.6 = 24,670; the rest is under the minimum.
    expect(buildRouteFares(data(), trip('vedado'))).toEqual({
      vehicles: ['auto_standard', 'auto_confort'],
      rows: [{ start: '00:00', end: '06:00', amounts: [24650, 31900] }, { start: '06:00', end: '00:00', amounts: [24250, 29100] }],
    });
    // Santa María del Mar, 42.669 km and 41.53 min: every hour has its own price (55,583, 46,101, 34,932 and 48,415).
    expect(buildRouteFares(data(), trip('playas-del-este'))!.rows.map((r) => r.amounts[0])).toEqual([55600, 46100, 34950, 48400]);
  });

  it('the minimum is a price known to the peso: it is not rounded, and nothing goes under it', () => {
    const minimum = (min_fare_cup: number) => data({ zoneMinimums: [{ ...MINIMUMS[0]!, min_fare_cup }], rules: (r) => (r.service_type === 'auto_standard' ? r : null) });
    // It follows the exchange rate, so it can be any number. The night is still 24,670.
    expect(buildRouteFares(minimum(24325), trip('vedado'))!.rows.map((r) => r.amounts)).toEqual([[24650], [24325]]);
    // To the nearest 50 the night would be 24,650, under a minimum of 24,660.
    expect(buildRouteFares(minimum(24660), trip('vedado'))!.rows).toEqual([{ start: '00:00', end: '00:00', amounts: [24660] }]);
  });

  it('with the zone turned off there is no minimum to add', () => {
    expect(buildRouteFares(data({ zoneMinimums: [] }), trip('vedado'))!.rows.map((r) => r.amounts[0])).toEqual([24650, 20050, 15350, 21250]);
  });

  it('without knowing the minimum there is no price: it could be lower than the real one', () => {
    expect(buildRouteFares(data({ zoneMinimums: [], read: false }), trip('vedado'))).toBeNull();
  });

  it('each trip has the minimum of its own two ends', () => {
    // The day the zone of Playas del Este is on, its trips have a higher minimum than the rest.
    const beach = { service_type: 'auto_standard', min_fare_cup: 50000, zone_name: 'Playas del Este' };
    const both = data();
    both.tripMinimums[tripKey(trip('playas-del-este').stop)] = { rows: [...MINIMUMS, beach], read: true };
    expect(buildRouteFares(both, trip('playas-del-este'))!.rows.map((r) => r.amounts[0])).toEqual([55600, 50000, 50000, 50000]);
    expect(buildRouteFares(both, trip('vedado'))).toEqual(buildRouteFares(data(), trip('vedado')));
    // One that could not be read takes only its own prices away.
    both.tripMinimums[tripKey(trip('playas-del-este').stop)] = { rows: [], read: false };
    expect(buildRouteFares(both, trip('playas-del-este'))).toBeNull();
    expect(buildRouteFares(both, trip('vedado'))).not.toBeNull();
  });

  it('a vehicle with a wrong schedule is left out, and the other stays', () => {
    const fares = buildRouteFares(data({ rules: (r) => (r.service_type === 'auto_confort' && r.time_window_start === '06:00:00' ? null : r) }), trip('vedado'));
    expect(fares!.vehicles).toEqual(['auto_standard']);
    expect(buildRouteFares(data({ rules: () => null }), trip('vedado'))).toBeNull();
  });
});

describe('the pages', () => {
  it('El Vedado: the price by hour, from Terminal 3 to a named place, before the booking link', async () => {
    const page = await route('vedado');
    expect(table(page)).toEqual([['00:00 a 06:00', '24,650 CUP', '31,900 CUP'], ['06:00 a 00:00', '24,250 CUP', '29,100 CUP']]);
    expect([...page.querySelectorAll('table[data-route-fares] thead th')].map((th) => th.textContent)).toEqual(['Horario (hora de Cuba)', 'Auto', 'Confort']);
    const section = page.querySelector('section[aria-labelledby="route-fares-title"]')!;
    expect(section.textContent).toContain('desde la Terminal 3 hasta el Hotel Habana Libre');
    expect(section.textContent).toContain('aproximado');
    expect(section.textContent).toContain('Con mal tiempo el precio puede subir.');
    expect(section.compareDocumentPosition(page.querySelector('a[href="/book"]')!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('with a large browser font each row stacks, and every amount says its car', async () => {
    // Measured in Chromium at 320, 360 and 390 px with text at 200 %: the page does not move sideways.
    const page = await route('vedado');
    const cells = [...page.querySelectorAll('.route-fares td')];
    expect(cells.map((td) => td.getAttribute('data-vehicle'))).toEqual(['Auto', 'Confort', 'Auto', 'Confort']);
    const css = readFileSync(join(__dirname, '../app/globals.css'), 'utf8');
    expect(css).toMatch(/\.route-fares \{[^}]*container: route-fares \/ inline-size;[^}]*overflow-x: auto;/);
    const stacked = css.slice(css.indexOf('@container route-fares (max-width: 20rem)'));
    expect(stacked).toMatch(/\.route-fares td \{\s*display: block;/);
    expect(stacked).toContain("content: attr(data-vehicle) ': ';");
    // display: block takes the table away from a screen reader; the roles give it back.
    expect([...page.querySelectorAll('.route-fares [role]')].map((el) => el.getAttribute('role'))).toEqual([
      'table', 'rowgroup', 'row', 'columnheader', 'columnheader', 'columnheader', 'rowgroup',
      'row', 'rowheader', 'cell', 'cell', 'row', 'rowheader', 'cell', 'cell',
    ]);
  });

  it('Miramar costs the same at any hour, in one row', async () => {
    expect(table(await route('miramar'))).toEqual([['A cualquier hora', '24,250 CUP', '29,100 CUP']]);
  });

  it('the hub gives the range of each destination', async () => {
    const page = draw(await AirportHubPage());
    const card = (slug: string) => page.querySelector(`a[href="${AIRPORT.hubPath}/${slug}"] [data-route-price]`)?.textContent;
    expect(AIRPORT_ROUTES.map((r) => card(r.slug))).toEqual([
      'Auto: 24,250 a 24,650 CUP, según la hora',
      'Auto: 24,250 a 26,850 CUP, según la hora',
      'Auto: 24,250 CUP',
      'Auto: 34,950 a 55,600 CUP, según la hora',
    ]);
    expect(page.textContent).toContain('desde la Terminal 3');
  });

  it.each([
    ['the read failed', { ok: false, reason: 'timeout' }],
    ['the airport minimum is not known', { ok: true, data: data({ zoneMinimums: [], read: false }) }],
  ])('when %s, no number is made up', async (_why, result) => {
    server.result = result;
    const page = await route('vedado');
    expect(page.querySelector('table')).toBeNull();
    expect(page.querySelector('section[aria-labelledby="route-fares-title"]')!.textContent).toContain('Ahora no podemos mostrarte los precios.');
    const hub = draw(await AirportHubPage());
    expect(hub.querySelector('[data-route-price]')).toBeNull();
    for (const drawn of [page, hub]) expect(drawn.textContent).not.toMatch(/\d,\d{3} CUP/);
    expect(hub.querySelectorAll('h2 + div a')).toHaveLength(AIRPORT_ROUTES.length);
  });

  it('they are read again every 10 minutes, like the prices', () => {
    expect([hubRevalidate, routeRevalidate]).toEqual([600, 600]);
  });
});

describe('the distances of the texts are the measured ones', () => {
  it.each(AIRPORT_ROUTES)('$slug', (r) => {
    const trips = [r.trip, ...(r.otherTrips ?? [])];
    const km = trips.map((t) => String(Math.round(t.metres / 1000)));
    const minutes = trips.map((t) => String(Math.round(t.seconds / 60)));
    const texts = [r.distancia, r.metaDescription, r.intro, ...r.bodyParagraphs, ...r.faqs.flatMap((f) => [f.q, f.a])].join(' ');
    const said = (unit: string) => [...texts.matchAll(new RegExp(`([\\d.,-]+(?: a \\d+)?) ${unit}`, 'g'))].map((m) => m[1]!);
    expect(said('km').length).toBeGreaterThan(1);
    expect(said('km').filter((n) => !km.includes(n))).toEqual([]);
    expect(said('minutos').filter((n) => !minutes.includes(n))).toEqual([]);
    // The time is without traffic, and says so.
    expect(r.distancia).toContain('sin tránsito');
  });
});
