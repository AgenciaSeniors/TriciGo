// ============================================================
// Web pages that show why a ride was canceled (TG-98): /track/[id] and the
// ride detail /rides/[id]. Both printed rides.cancellation_reason as stored,
// so a search the server canceled (cleanup_orphan_searching_rides) read
// "searching_abandoned". They now show a sentence for each known code, keep a
// reason a person typed, and hide a code they do not know.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupScreens, getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const RIDER_ID = '11111111-1111-4111-8111-111111111111';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/track/33333333-3333-4333-8333-333333333333',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

// The map is a canvas the test cannot see; every dynamic() import is a stub.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import TrackRidePage from '@/app/track/[id]/page';
import RideDetailPage from '@/app/rides/[id]/page';

function canceledRide(reason: string | null, extra: Record<string, unknown> = {}) {
  return {
    id: RIDE_ID,
    customer_id: RIDER_ID,
    driver_id: null,
    status: 'canceled',
    service_type: 'triciclo_basico',
    ride_mode: 'passenger',
    payment_method: 'cash',
    pickup_address: 'Capitolio, Centro Habana',
    dropoff_address: 'Hotel Nacional, Vedado',
    pickup_lat: 23.1352,
    pickup_lng: -82.3597,
    dropoff_lat: 23.1437,
    dropoff_lng: -82.3816,
    estimated_fare_cup: 1250,
    estimated_distance_m: 2600,
    estimated_duration_s: 600,
    created_at: '2026-12-08T15:00:00Z',
    canceled_at: '2026-12-08T15:10:00Z',
    cancellation_reason: reason,
    cancellation_reason_code: null,
    is_scheduled: false,
    scheduled_at: null,
    ...extra,
  };
}

let backend: FakeSupabase;

async function showCanceledRide(reason: string | null, extra: Record<string, unknown> = {}): Promise<void> {
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [canceledRide(reason, extra)]));
  await renderScreen(TrackRidePage);
  await waitFor(() => getByText('Viaje cancelado'));
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
});

describe('web /track/[id] for a canceled ride', () => {
  it('says why the server canceled the search, not the internal code', async () => {
    await showCanceledRide('searching_abandoned');

    expect(screenText()).not.toContain('searching_abandoned');
    expect(screenText()).toContain(tr('cancel_reason.searching_abandoned'));
  });

  it('on a scheduled ride, says no driver took it in time (its app may never have closed)', async () => {
    await showCanceledRide('searching_abandoned', { is_scheduled: true, scheduled_at: '2026-12-08T15:00:00Z' });

    expect(screenText()).not.toContain('searching_abandoned');
    expect(screenText()).toContain(tr('cancel_reason.searching_abandoned_scheduled'));
    expect(screenText()).not.toContain(tr('cancel_reason.searching_abandoned'));
  });

  it('turns the reason a passenger picked into words', async () => {
    await showCanceledRide('changed_plans');

    expect(screenText()).not.toContain('changed_plans');
    expect(screenText()).toContain(tr('cancel_reason.changed_plans'));
  });

  it('keeps a reason a person typed', async () => {
    await showCanceledRide('Cancelado por el pasajero');

    expect(screenText()).toContain('Cancelado por el pasajero');
  });

  it('hides a code it does not know', async () => {
    await showCanceledRide('some_future_code');

    expect(screenText()).not.toContain('some_future_code');
  });
});

describe('web /rides/[id] (ride detail) for a canceled ride', () => {
  async function showDetail(reason: string | null, extra: Record<string, unknown> = {}): Promise<void> {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [canceledRide(reason, extra)]));
    await renderScreen(RideDetailPage);
    await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));
  }

  it('says why the server canceled the search, not the internal code', async () => {
    await showDetail('searching_abandoned');

    expect(screenText()).not.toContain('searching_abandoned');
    expect(screenText()).toContain(`Motivo: ${tr('cancel_reason.searching_abandoned')}`);
  });

  it('on a scheduled ride, says no driver took it in time', async () => {
    await showDetail('searching_abandoned', { is_scheduled: true, scheduled_at: '2026-12-08T15:00:00Z' });

    expect(screenText()).toContain(`Motivo: ${tr('cancel_reason.searching_abandoned_scheduled')}`);
  });

  it('keeps a reason a person typed, and shows no line for an unknown code', async () => {
    await showDetail('Cancelado por el pasajero');
    expect(screenText()).toContain('Motivo: Cancelado por el pasajero');

    await cleanupScreens();
    await showDetail('some_future_code');
    expect(screenText()).not.toContain('some_future_code');
    expect(screenText()).not.toContain('Motivo:');
  });
});
