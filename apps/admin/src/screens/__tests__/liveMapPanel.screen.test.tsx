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
