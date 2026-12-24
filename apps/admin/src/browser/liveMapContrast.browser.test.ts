// The chips of the live map reach WCAG AA (4.5:1) in the light and the dark theme. The page is the
// real one, in the real shell: the colours are the ones Chromium computes, and each tint is blended
// over what it is drawn on (the page for the chips above the map, the panel and the row under the
// pointer for the list below it).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect } from 'vitest';
import type { Page } from '@playwright/test';
import { it } from './panelPage';

const AA = 4.5;
/** The page takes it from a CDN. Without it the tiles spill over the list. */
const LEAFLET_CSS = readFileSync(createRequire(import.meta.url).resolve('leaflet/dist/leaflet.css'), 'utf8');
const DRIVER_CHIPS = ['Disponible', 'En camino', 'En viaje', 'En pausa', 'Sin señal'];
const STATUSES = ['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'];

const ride = (status: string) => ({
  id: `ride-${status}`, status, service_type: 'triciclo_basico', estimated_fare_cup: 1250, pickup_location: 'POINT(-82.36 23.13)',
  pickup_address: 'El Capitolio', dropoff_address: 'Hotel Nacional',
});
const driver = {
  driver_id: 'd1', user_id: 'u1', full_name: 'Ana Prueba', phone: '+5350000000', status: 'approved', is_online: true, is_on_break: false,
  last_heartbeat_at: '2099-01-01T00:00:00Z', lat: 23.13, lng: -82.38, current_heading: null, current_ride_id: null, current_ride_status: null,
};

/** One driver available, so the other states count 0, and one ride in each status. */
async function liveMap(open: (options: { show: string; width: number; height: number; theme: 'light' | 'dark'; answers: Record<string, unknown> }) => Promise<Page>, theme: 'light' | 'dark') {
  const page = await open({ show: 'live-map', width: 1366, height: 900, theme, answers: { admin_get_online_fleet: [driver] } });
  // The page asks for the rides of one status at a time.
  await page.route('**/rest/v1/rides?*', (route) => {
    const status = new URL(route.request().url()).searchParams.get('status')?.replace('eq.', '');
    return route.fulfill({ json: status ? [ride(status)] : [] });
  });
  await page.route('**/leaflet.css', (route) => route.fulfill({ body: LEAFLET_CSS, contentType: 'text/css' }));
  await page.reload();
  await page.locator('tbody tr').nth(STATUSES.length - 1).waitFor();
  await page.getByRole('button', { name: 'Disponible: 1' }).waitFor();
  return page;
}

/** Name and contrast of the text of every match, as painted: tints, and the opacity of any ancestor. */
function contrasts(page: Page, selector: string): Promise<{ name: string; ratio: number }[]> {
  return page.locator(selector).evaluateAll((elements) => {
    type RGB = number[];
    const read = (color: string) => {
      const parts = color.match(/[\d.]+/g)!.map(Number);
      if (!/^rgba?\(/.test(color)) throw new Error(`a colour this test cannot read: ${color}`);
      return { rgb: parts.slice(0, 3), alpha: parts[3] ?? 1 };
    };
    const over = (top: RGB, alpha: number, below: RGB) => top.map((c, i) => c * alpha + below[i]! * (1 - alpha));
    const luminance = (rgb: RGB) => {
      const [r, g, b] = rgb.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    return elements.map((element) => {
      const chain: Element[] = [];
      for (let up: Element | null = element; up; up = up.parentElement) chain.unshift(up);
      // An element with opacity is painted whole and then mixed with what was already there.
      const paint = (i: number, below: RGB): { text: RGB; ground: RGB } => {
        const style = getComputedStyle(chain[i]!);
        const fill = read(style.backgroundColor);
        const ground = over(fill.rgb, fill.alpha, below);
        const color = read(style.color);
        const inside = i === chain.length - 1 ? { text: over(color.rgb, color.alpha, ground), ground } : paint(i + 1, ground);
        const opacity = Number(style.opacity);
        return { text: over(inside.text, opacity, below), ground: over(inside.ground, opacity, below) };
      };
      const { text, ground } = paint(0, [255, 255, 255]);
      const [light, dark] = [luminance(text), luminance(ground)].sort((a, b) => b - a);
      return { name: element.textContent!.trim(), ratio: Math.round(((light! + 0.05) / (dark! + 0.05)) * 100) / 100 };
    });
  });
}

const FILTERS = 'main button[aria-label][aria-pressed]';
const LAYERS = 'main button[aria-pressed]:not([aria-label])';
const LIST = 'main tbody tr td:first-child span';

describe.concurrent.each(['light', 'dark'] as const)('the live map in the %s theme', (theme) => {
  it('every filter chip is readable, with rides or drivers and with none', async ({ open }) => {
    const page = await liveMap(open, theme);
    const chips = await contrasts(page, FILTERS);
    expect(chips.map(({ name }) => name)).toEqual([
      ...DRIVER_CHIPS.map((name, i) => `${name}: ${i === 0 ? 1 : 0}`),
      'Buscando: 1', 'Aceptado: 1', 'En camino: 1', 'En punto: 1', 'En progreso: 1', 'En destino: 1',
    ]);
    expect(chips.filter(({ ratio }) => ratio < AA)).toEqual([]);

    await page.getByRole('button', { name: 'Sin señal: 0' }).click();
    const [pressed] = await contrasts(page, `${FILTERS}[aria-pressed="true"]`);
    expect(pressed).toMatchObject({ name: 'Sin señal: 0' });
    expect(pressed!.ratio).toBeGreaterThanOrEqual(AA);
  });

  it('every status of the list is readable, also with the pointer on its row', async ({ open }) => {
    const page = await liveMap(open, theme);
    const chips = await contrasts(page, LIST);
    expect(chips).toHaveLength(STATUSES.length);
    const rows = page.locator('main tbody tr');
    for (let i = 0; i < STATUSES.length; i++) {
      await rows.nth(i).hover();
      chips.push(...await contrasts(page, `main tbody tr:nth-child(${i + 1}):hover td:first-child span`));
    }
    expect(chips).toHaveLength(STATUSES.length * 2);
    expect(chips.filter(({ ratio }) => ratio < AA)).toEqual([]);
  });

  it('a layer that is switched off is still readable', async ({ open }) => {
    const page = await liveMap(open, theme);
    const on = await contrasts(page, LAYERS);
    for (const layer of await page.locator(LAYERS).all()) await layer.click();
    const off = await contrasts(page, `${LAYERS}[aria-pressed="false"]`);
    expect([on.length, off.length]).toEqual([2, 2]);
    expect([...on, ...off].filter(({ ratio }) => ratio < AA)).toEqual([]);
  });
});
