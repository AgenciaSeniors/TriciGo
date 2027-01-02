// ============================================================
// "Tu conductor viene en una moto deportiva" on /track/[id] (00856). It is of the ride row, written when the driver
// got the ride: it stays when the moto loses its mark, and it is said while the driver is on the way or driving, not
// once the ride is over (Codex, third round, B02 and R02).
// ============================================================
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { restRowsResponse } from '@tricigo/screen-test/fakeSupabase';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/track/33333333-3333-4333-8333-333333333333',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import TrackRidePage from '@/app/track/[id]/page';
import { serveRide } from './trackServer';

const VEHICLE = 'e0000000-0000-4000-8000-000000000001';
const notice = () => document.querySelector('[data-testid="sport-moto-notice"]');
const open = async (extra: Record<string, unknown>) => {
  const server = await serveRide({ vehicle_id: VEHICLE, vehicle_is_sport: true, ...extra });
  // As PostgREST: a column comes only to who asks for it.
  server.backend.onPath('/rest/v1/rides', (req) => {
    const { vehicle_is_sport: sport, ...ride } = server.ride as Record<string, unknown>;
    return restRowsResponse(req, [req.path.includes('vehicle_is_sport') ? { ...ride, vehicle_is_sport: sport } : ride]);
  });
  // The moto as it is today: it lost the mark after the driver took the ride.
  server.backend.onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [{ id: VEHICLE, make: 'Yamaha', model: 'R6', color: 'Azul', plate_number: 'M900900', photo_url: null, year: 2020, sport_status: null }]));
  await renderScreen(TrackRidePage);
  await waitFor(() => expect(screenText()).toContain('Carlos Pérez'));
  return server;
};

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe('the notice of a sport moto', { timeout: 30_000 }, () => {
  it.each(['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress'])('is there in %s, also without the mark of the moto', async (status) => {
    await open({ status });
    expect(notice()).not.toBeNull();
  });

  it.each(['completed', 'canceled', 'disputed'])('is not there once the ride is %s', async (status) => {
    await open({ status, final_fare_cup: status === 'canceled' ? null : 1250 });
    expect(notice()).toBeNull();
  });

  it.each([[{ vehicle_is_sport: false }], [{ vehicle_is_sport: undefined }], [{ service_type: 'moto_deportiva' }], [{ ride_mode: 'cargo' }]])('is not there with %j', async (extra) => {
    await open({ status: 'accepted', ...extra });
    expect(notice()).toBeNull();
  });

  it('goes away when the ride ends with the page open', async () => {
    const server = await open({ status: 'in_progress' });
    expect(notice()).not.toBeNull();
    server.ride = { ...server.ride, status: 'canceled', canceled_at: new Date().toISOString() };
    await waitFor(() => expect(notice()).toBeNull(), 12_000);
  });
});
