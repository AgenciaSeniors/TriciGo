import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import LiveMap from '@/app/live-map/page';
import { MAP_TILE_CLASS } from '@/components/maps/mapTiles';

// TG-155: /live-map in dark mode, and on a phone.
vi.mock('next/dynamic', () => ({ default: (load: () => Promise<unknown>) => {
  const source = load.toString();
  if (source.includes('TileLayer')) {
    return ({ className, url }: { className?: string; url: string }) => <div data-testid="tiles" data-class={className ?? ''} data-url={url} />;
  }
  if (source.includes('MapContainer')) return ({ children }: { children: ReactNode }) => <div data-testid="map">{children}</div>;
  if (source.includes('CircleMarker')) return ({ center, children }: { center: number[]; children: ReactNode }) => <div data-point={center.join(',')}>{children}</div>;
  if (source.includes('Popup')) return ({ children }: { children: ReactNode }) => <span>{children}</span>;
  return () => null;
} }));
vi.mock('@/app/live-map/MapZoomWatcher', () => ({ default: () => null }));
vi.mock('@/app/live-map/DriverVehicleMarker', () => ({ default: () => null }));

let backend: FakeSupabase;
const ride = { id: 'r', customer_id: 'u', driver_id: null, status: 'searching', pickup_address: 'Test Pickup', dropoff_address: 'Test Dropoff', service_type: 'triciclo_basico', pickup_location: 'POINT(-82 23)' };

beforeEach(async () => {
  vi.clearAllMocks(); backend = installFakeSupabase(); backend.onPath('/rest/v1/', emptyRestResponse);
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999' });
  backend.onPath('/rest/v1/rides', req => restRowsResponse(req, req.path.includes('status=eq.searching') ? [ride] : []));
  backend.onPath('/rest/v1/rpc/admin_get_online_fleet', () => json([]));
});

describe('live map tiles', () => {
  it('draws the tiles with the class dark mode darkens', async () => {
    await renderScreen(LiveMap);
    await waitFor(() => expect(document.querySelector('[data-testid="tiles"]')).not.toBeNull());
    const tiles = document.querySelector('[data-testid="tiles"]')!;
    expect(tiles.getAttribute('data-class')).toBe(MAP_TILE_CLASS);
  });

  it('darkens only the tile layer, and only in dark mode', () => {
    const css = readFileSync(join(__dirname, '..', '..', 'app', 'globals.css'), 'utf8');
    const rule = css.match(new RegExp(`\\.dark \\.${MAP_TILE_CLASS}\\s*\\{([^}]*)\\}`));
    expect(rule?.[1]).toMatch(/filter:\s*[^;]*invert\(/);
    // No rule darkens the tiles outside dark mode.
    const unscoped = css.split('\n').filter(l => l.includes(`.${MAP_TILE_CLASS}`) && !l.includes('.dark '));
    expect(unscoped).toEqual([]);
  });
});

describe('live map chips', () => {
  // The chips wrote their label in the state color over a 12 % tint of it
  // (yellow on yellow was under 2:1). In the redesign the color is the dot;
  // the label is ink, and the chosen chip is marked with the primary ring.
  it('keeps the state color on the dot, not on the label', async () => {
    await renderScreen(LiveMap);
    await waitFor(() => expect(document.querySelector('[data-point="23,-82"]')).not.toBeNull());
    const chips = Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'))
      .filter((b) => /: \d+$/.test(b.getAttribute('aria-label') ?? ''));
    expect(chips.length).toBeGreaterThan(4);
    for (const chip of chips) {
      expect(chip.style.color).toBe('');
      expect(chip.style.backgroundColor).toBe('');
      expect(chip.className).toContain('text-ink');
      expect(chip.querySelector('span[aria-hidden="true"]')).not.toBeNull();
    }
  });

  it('marks the chosen chip and leaves no empty chip', async () => {
    await renderScreen(LiveMap);
    await waitFor(() => expect(document.querySelector('[data-point="23,-82"]')).not.toBeNull());
    const chips = Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'))
      .filter((b) => /: \d+$/.test(b.getAttribute('aria-label') ?? ''));
    for (const chip of chips) expect(chip.textContent!.trim().length).toBeGreaterThan(2);
    const first = chips[0]!;
    first.click();
    await waitFor(() => expect(first.getAttribute('aria-pressed')).toBe('true'));
    expect(first.className).toContain('border-primary-500');
  });
});
