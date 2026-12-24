// TG-155 review cycle 2 (R3, R4): /live-map never states a ride count it does not know: none while
// the first read is out, and none for a status whose read failed.
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
const ariaLabels = () => [...document.querySelectorAll('[aria-label]')].map((n) => n.getAttribute('aria-label') ?? '');
const ride = { id: 'r1', customer_id: 'u', driver_id: null, status: 'searching', pickup_address: 'Calle 23 y L', dropoff_address: 'Hotel Nacional', service_type: 'triciclo_basico', pickup_location: 'POINT(-82 23)', estimated_fare_cup: 1500 };
let backend: FakeSupabase;
let poll: (() => void) | null = null;

beforeEach(async () => {
  backend = installFakeSupabase(); backend.onPath('/rest/v1/', emptyRestResponse);
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999' });
  backend.onPath('/rest/v1/rpc/admin_get_online_fleet', () => json([]));
  poll = null;
  const realSetInterval = globalThis.setInterval;
  vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
    if (ms === 30_000) { poll = fn; return 0 as unknown as ReturnType<typeof setInterval>; }
    return realSetInterval(fn, ms);
  }) as typeof setInterval);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('live map counts during the first read (R4)', () => {
  it('shows no ride count anywhere on the screen while the first read is out', async () => {
    backend.onPath('/rest/v1/rides', () => new Promise<Response>(() => {}));
    backend.onPath('/rest/v1/rpc/admin_get_online_fleet', () => new Promise<Response>(() => {}));
    await renderScreen(LiveMap);
    const text = screenText();
    expect(text).not.toMatch(/Viajes \(0\)/);
    expect(text).not.toMatch(/en línea \(0\)/);
    expect(text).not.toMatch(/(Buscando|Aceptado|En camino|En punto|En progreso|En destino): 0/);
    expect(ariaLabels().filter((l) => /: 0$/.test(l) && /Buscando|Aceptado|En camino|En punto|En progreso|En destino/.test(l))).toEqual([]);
  });

  it('a fleet that could not be read is not 0 drivers, with its layer shown or hidden', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, []));
    backend.onPath('/rest/v1/rpc/admin_get_online_fleet', () => json({ message: 'La base no respondió.' }, { status: 500 }));
    await renderScreen(LiveMap);
    await waitFor(() => expect(screenText()).toContain('Capa de conductores no disponible'));
    expect(screenText()).not.toMatch(/en línea \(0\)|(Disponible|En viaje): 0/);
    expect(ariaLabels().filter((l) => /^(Disponible|En viaje).*: 0$/.test(l))).toEqual([]);
    await press(getButton(/^Viajes \(0\)$/));
    expect(panel().textContent).toContain('Conductores: —');
  });

  it('shows the real zeros once the read answers empty', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, []));
    await renderScreen(LiveMap);
    await waitFor(() => expect(panel().textContent).toContain(at('live_map.no_active_rides')));
    expect(screenText()).toMatch(/Viajes \(0\)/);
    expect(getButton(/^Aceptado: 0$/)).toBeTruthy();
    expect(ariaLabels()).toContain('Aceptado: 0');
  });
});

describe('live map with a failed status read (R3)', () => {
  it('says the status is unavailable instead of claiming it has no rides, and recovers', async () => {
    let acceptedFails = true;
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.path.includes('status=eq.accepted') && acceptedFails) return json({ message: 'bad' }, { status: 400 });
      return restRowsResponse(req, req.path.includes('status=eq.searching') ? [ride] : []);
    });
    await renderScreen(LiveMap);
    await waitFor(() => expect(panel().textContent).toContain('Calle 23 y L'));
    // The chip and its label never say 0 for the status that failed.
    expect(screenText()).not.toMatch(/Aceptado: 0/);
    expect(ariaLabels()).not.toContain('Aceptado: 0');
    const chip = getButton(new RegExp(`^${at('dashboard.status_accepted')}`));
    await press(chip);
    const text = panel().textContent ?? '';
    expect(text).toContain(at('live_map.rides_status_unavailable', { status: 'Aceptado' }));
    expect(text).not.toContain(at('live_map.no_rides_for_filter', { status: 'Aceptado' }));
    expect(text).not.toMatch(/Viajes activos: 0/);
    // The next good read clears the notice and shows the real answer.
    acceptedFails = false;
    expect(poll).toBeTypeOf('function');
    await act(async () => { poll!(); });
    await waitFor(() => expect(panel().textContent).toContain(at('live_map.no_rides_for_filter', { status: 'Aceptado' })));
    expect(panel().textContent).not.toContain(at('live_map.rides_status_unavailable', { status: 'Aceptado' }));
    expect(ariaLabels()).toContain('Aceptado: 0');
  });

  it('never says there are no active rides when a status read failed', async () => {
    backend.onPath('/rest/v1/rides', (req) =>
      (req.path.includes('status=eq.accepted') ? json({ message: 'bad' }, { status: 400 }) : restRowsResponse(req, [])));
    await renderScreen(LiveMap);
    await waitFor(() => expect(panel().textContent).toContain(at('live_map.rides_some_unavailable', { statuses: 'Aceptado' })));
    expect(panel().textContent).not.toContain(at('live_map.no_active_rides'));
    expect(screenText()).not.toMatch(/Viajes \(0\)/);
  });
});
