// ============================================================
// Web /track/[id]: "¿Llegaste a tu destino?" (00697) while the driver waits
// for the passenger's answer (TG-109).
//
// The card said "Si confirmas, se cobran 1,544 CUP": in CUP even on a
// TriciCoin ride, and as a final figure, though the fare is fixed only when
// the ride closes (the wait at the pickup is added then). It also did not say
// that without an answer for 60 s the driver may close a TriciCoin or mixed
// ride and collect it in cash.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP, formatTRC } from '@tricigo/utils';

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

/** A ride in progress whose driver asked "Ya terminé" a few seconds ago. */
function finishingRide(extra: Record<string, unknown> = {}) {
  return {
    id: RIDE_ID,
    customer_id: RIDER_ID,
    driver_id: '44444444-4444-4444-8444-444444444444',
    status: 'in_progress',
    service_type: 'moto_standard',
    ride_mode: 'passenger',
    payment_method: 'tricicoin',
    pickup_address: 'Capitolio, Centro Habana',
    dropoff_address: 'Hotel Nacional, Vedado',
    pickup_lat: 23.1352,
    pickup_lng: -82.3597,
    dropoff_lat: 23.1437,
    dropoff_lng: -82.3816,
    estimated_fare_cup: 1544,
    estimated_fare_trc: 1544,
    discount_amount_cup: 0,
    final_fare_cup: null,
    estimated_distance_m: 2600,
    estimated_duration_s: 600,
    created_at: new Date(Date.now() - 15 * 60_000).toISOString(),
    accepted_at: new Date(Date.now() - 14 * 60_000).toISOString(),
    pickup_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    finish_requested_at: new Date(Date.now() - 5_000).toISOString(),
    finish_confirmed_at: null,
    finish_rejected_at: null,
    corporate_account_id: null,
    is_scheduled: false,
    scheduled_at: null,
    ...extra,
  };
}

/** A web text in Spanish; throws when the key is missing. */
const wt = (key: string, values: Record<string, unknown> = {}) => tr(key, { ns: 'web', ...values });

let backend: FakeSupabase;

async function showFinishCard(extra: Record<string, unknown> = {}): Promise<void> {
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [finishingRide(extra)]));
  await renderScreen(TrackRidePage);
  await waitFor(() => expect(screenText()).toContain(wt('track.finish_title')));
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
});

describe('web "¿Llegaste a tu destino?"', () => {
  it('a TriciCoin ride: "unos" and TriciCoin, and the cash fallback after a minute', async () => {
    await showFinishCard();
    expect(screenText()).toContain(wt('track.finish_body', { driverName: 'Tu chofer', amount: formatTRC(1544) }));
    expect(wt('track.finish_body', { driverName: 'X', amount: 'Y' })).toMatch(/unos Y/);
    expect(screenText()).toContain(wt('track.finish_cash_fallback'));
  });

  it('a company ride: in CUP and no cash fallback', async () => {
    await showFinishCard({ payment_method: 'corporate', corporate_account_id: '77777777-7777-4777-8777-777777777777' });
    expect(screenText()).toContain(wt('track.finish_body', { driverName: 'Tu chofer', amount: formatCUP(1544) }));
    expect(screenText()).not.toContain(wt('track.finish_cash_fallback'));
  });
});
