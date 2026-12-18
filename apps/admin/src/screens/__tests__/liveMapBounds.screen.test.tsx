import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { advance, getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import MapFitBounds from '@/components/maps/MapFitBounds';
import LiveMap from '@/app/live-map/page';
const map = vi.hoisted(() => ({ fitBounds: vi.fn(), setView: vi.fn() }));
vi.mock('react-leaflet', () => ({
  useMap: () => map,
  MapContainer: ({ children }: { children: ReactNode }) => <div data-testid="map">{children}</div>,
  TileLayer: () => null,
  CircleMarker: ({ center, children }: { center: number[]; children: ReactNode }) => <div data-point={center.join(',')}>{children}</div>,
  Popup: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock('next/dynamic', () => ({ default: (load: () => Promise<unknown>) => {
  const source = load.toString();
  if (source.includes('MapFitBounds')) return MapFitBounds;
  if (source.includes('MapContainer')) return ({ children }: { children: ReactNode }) => <div data-testid="map">{children}</div>;
  if (source.includes('CircleMarker')) return ({ center, children }: { center: number[]; children: ReactNode }) => <div data-point={center.join(',')}>{children}</div>;
  if (source.includes('Popup')) return ({ children }: { children: ReactNode }) => <span>{children}</span>;
  return () => null;
} }));
vi.mock('@/app/live-map/MapZoomWatcher', () => ({ default: () => null }));
vi.mock('@/app/live-map/DriverVehicleMarker', () => ({ default: () => null }));
let backend: FakeSupabase;
const ride = { id: 'r', customer_id: 'u', driver_id: null, status: 'searching', pickup_address: 'Test Pickup', dropoff_address: 'Test Dropoff', service_type: 'triciclo_basico', pickup_location: 'POINT(-82 23)' };
const fleet = [{ driver_id: 'd', full_name: 'Test Driver', lat: 22, lng: -81, last_heartbeat_at: new Date().toISOString(), is_on_break: false, vehicle_type: null }];
beforeEach(async () => {
  vi.clearAllMocks(); backend = installFakeSupabase(); backend.onPath('/rest/v1/', emptyRestResponse);
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999' });
  backend.onPath('/rest/v1/rides', req => restRowsResponse(req, req.path.includes('status=eq.searching') ? [ride] : []));
  backend.onPath('/rest/v1/rpc/admin_get_online_fleet', () => json(fleet));
});
it('draws and frames the same valid points and excludes hidden layers and filtered rows', async () => {
  await renderScreen(LiveMap);
  await waitFor(() => expect(document.querySelector('[data-point="23,-82"]')).not.toBeNull());
  await press(getButton('Encuadrar puntos'));
  expect(map.fitBounds).toHaveBeenLastCalledWith([[22, -81], [23, -82]], { padding: [32, 32], maxZoom: 15 });
  await press(getButton(/^Conductores en línea/));
  expect(document.querySelector('[data-point="22,-81"]')).toBeNull(); expect(map.setView).toHaveBeenLastCalledWith([23, -82], 14);
  await press(getButton(/^Aceptado: 0$/));
  expect(document.querySelector('[data-point="23,-82"]')).toBeNull();
  map.fitBounds.mockClear(); map.setView.mockClear(); await press(getButton('Encuadrar puntos'));
  expect(map.fitBounds).not.toHaveBeenCalled(); expect(map.setView).not.toHaveBeenCalled();
});
it('keeps ride points usable when the fleet read fails and rejects invalid ride points', async () => {
  backend.onPath('/rest/v1/rpc/admin_get_online_fleet', () => json({ message: 'Denied' }, { status: 403 }));
  backend.onPath('/rest/v1/rides', req => restRowsResponse(req, req.path.includes('status=eq.searching') ? [ride, { ...ride, id: 'bad', pickup_location: 'POINT(0 999)' }] : []));
  await renderScreen(LiveMap); await waitFor(() => expect(screenText()).toContain('Capa de conductores no disponible'));
  await waitFor(() => expect(map.setView).toHaveBeenCalledWith([23, -82], 14));
  expect(document.querySelectorAll('[data-point]')).toHaveLength(1);
});
it('frames both layers when the first fleet answer arrives after the rides', async () => {
  let release!: () => void;
  const fleetGate = new Promise<void>(resolve => { release = resolve; });
  backend.onPath('/rest/v1/rpc/admin_get_online_fleet', async () => { await fleetGate; return json(fleet); });
  await renderScreen(LiveMap);
  await waitFor(() => expect(map.setView).toHaveBeenCalledWith([23, -82], 14));
  expect(map.fitBounds).not.toHaveBeenCalled();
  release();
  await waitFor(() => expect(document.querySelector('[data-point="22,-81"]')).not.toBeNull());
  await waitFor(() => expect(map.fitBounds).toHaveBeenLastCalledWith([[22, -81], [23, -82]], { padding: [32, 32], maxZoom: 15 }));
});
it('preserves manual framing across a normal 30 second poll and honors the fit action', async () => {
  vi.useFakeTimers();
  try {
    await renderScreen(LiveMap); await advance(0);
    expect(document.querySelector('[data-point="23,-82"]')).not.toBeNull();
    await press(getButton('Encuadrar puntos')); const count = map.fitBounds.mock.calls.length;
    backend.onPath('/rest/v1/rides', req => restRowsResponse(req, req.path.includes('status=eq.searching') ? [{ ...ride, pickup_location: 'POINT(-80 21)' }] : []));
    await advance(30_000);
    expect(document.querySelector('[data-point="21,-80"]')).not.toBeNull(); expect(map.fitBounds).toHaveBeenCalledTimes(count);
    await press(getButton('Encuadrar puntos')); expect(map.fitBounds).toHaveBeenCalledTimes(count + 1);
    expect(map.fitBounds).toHaveBeenLastCalledWith([[22, -81], [21, -80]], { padding: [32, 32], maxZoom: 15 });
  } finally { vi.useRealTimers(); }
});
