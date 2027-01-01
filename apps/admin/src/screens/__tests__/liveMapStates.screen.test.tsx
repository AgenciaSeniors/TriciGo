// TG-155 review (R3): /live-map tells apart the first load, no active rides at all, and no rides
// for the chosen filter.
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/dynamic', () => ({ default: (load: () => Promise<unknown>) => {
  const source = load.toString();
  if (source.includes('MapContainer')) return ({ children }: { children: ReactNode }) => <div data-testid="map">{children}</div>;
  if (source.includes('CircleMarker')) return ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return () => null;
} }));
vi.mock('@/app/live-map/MapZoomWatcher', () => ({ default: () => null }));
vi.mock('@/app/live-map/DriverVehicleMarker', () => ({ default: () => null }));

import LiveMap from '@/app/live-map/page';

const at = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...options });
const panel = () => document.querySelector('[data-testid="live-rides-panel"]')!;
let backend: FakeSupabase;
const ride = { id: 'r1', customer_id: 'u', driver_id: null, status: 'searching', pickup_address: 'Calle 23 y L', dropoff_address: 'Hotel Nacional', service_type: 'triciclo_basico', pickup_location: 'POINT(-82 23)', estimated_fare_cup: 1500 };

beforeEach(async () => {
  backend = installFakeSupabase(); backend.onPath('/rest/v1/', emptyRestResponse);
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999' });
  backend.onPath('/rest/v1/rpc/admin_get_online_fleet', () => json([]));
});

describe('live map rides panel', () => {
  it('shows a skeleton, not "0" and not "no rides", while the first read is out', async () => {
    backend.onPath('/rest/v1/rides', () => new Promise<Response>(() => {}));
    await renderScreen(LiveMap);
    expect(panel().querySelector('[role="status"]')).not.toBeNull();
    expect(panel().textContent).not.toContain(at('live_map.no_active_rides'));
    expect(panel().textContent).not.toMatch(/: 0/);
  });

  it('says there are no active rides when there are none', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, []));
    await renderScreen(LiveMap);
    await waitFor(() => expect(panel().textContent).toContain(at('live_map.no_active_rides')));
    expect(panel().querySelector('[role="status"]')).toBeNull();
  });

  it('names the filter when rides exist but none match it, and offers to show them all', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, req.path.includes('status=eq.searching') ? [ride] : []));
    await renderScreen(LiveMap);
    await waitFor(() => expect(panel().textContent).toContain('Calle 23 y L'));
    await press(getButton(/^Aceptado: 0$/));
    const text = panel().textContent ?? '';
    expect(text).toContain(at('live_map.no_rides_for_filter', { status: 'Aceptado' }));
    expect(text).not.toContain(at('live_map.no_active_rides'));
    await press(getButton(at('live_map.show_all_rides')));
    expect(panel().textContent).toContain('Calle 23 y L');
  });
});
