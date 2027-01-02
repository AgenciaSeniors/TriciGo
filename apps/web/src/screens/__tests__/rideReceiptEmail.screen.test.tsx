// ============================================================
// "Enviar por email" on the web's /track/[id] and /rides/[id] (TG-3 D1).
//
// The button called send-email with the rider's session, which send-email
// refuses (401); the error was swallowed and the page said "Enviado". It now
// asks send-ride-receipt, says "Enviado" only when that function answered
// { sent: true }, and otherwise says why next to the button, not in an alert().
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';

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

const RIDE = {
  id: RIDE_ID,
  customer_id: RIDER_ID,
  driver_id: null,
  service_type: 'triciclo_basico',
  ride_mode: 'passenger',
  payment_method: 'cash',
  pickup_address: 'Capitolio, Centro Habana',
  dropoff_address: 'Hotel Nacional, Vedado',
  pickup_lat: 23.1352,
  pickup_lng: -82.3597,
  dropoff_lat: 23.1437,
  dropoff_lng: -82.3816,
  estimated_fare_cup: 4012,
  estimated_fare_trc: 4012,
  final_fare_cup: null,
  final_fare_trc: null,
  discount_amount_cup: 400,
  cancellation_fee_cup: 0,
  wait_time_charge_cup: 0,
  tip_amount: 0,
  surge_multiplier: 1,
  estimated_distance_m: 2600,
  estimated_duration_s: 600,
  created_at: '2026-12-08T15:00:00Z',
  is_scheduled: false,
  scheduled_at: null,
};
const COMPLETED = { status: 'completed', completed_at: '2026-12-08T15:30:00Z', final_fare_cup: 3612, final_fare_trc: 3612 };
const W = { ns: 'web' };

let backend: FakeSupabase;
const alertSpy = vi.fn();

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...RIDE, ...COMPLETED }]));
  // What the old code sent: if anything still calls send-email from the page, it "works" here.
  backend.onFunction('send-email', () => json({ success: true }));
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
  alertSpy.mockReset();
  vi.stubGlobal('alert', alertSpy);
});

const SEND = () => tr('track.receipt_email', W);
const SENT = () => tr('track.receipt_emailed', W);

async function pressSend(Page: () => ReactNode): Promise<void> {
  await renderScreen(Page);
  await press(await waitFor(() => getButton(SEND())));
}

const errorText = () => document.querySelector('[data-testid="receipt-email-error"]')?.textContent ?? null;

describe.each([
  ['/track/[id]', TrackRidePage],
  ['/rides/[id]', RideDetailPage],
])('web %s: "Enviar por email" (TG-3)', (_path, Page) => {
  it('says sent only when send-ride-receipt sent it', async () => {
    backend.onFunction('send-ride-receipt', () => json({ sent: true }));
    await pressSend(Page);

    await waitFor(() => expect(screenText()).toContain(SENT()));
    expect(backend.calls('send-ride-receipt')).toHaveLength(1);
    expect(backend.calls('send-ride-receipt')[0].body).toEqual({ ride_id: RIDE_ID, role: 'rider', locale: 'es' });
    expect(backend.calls('send-email')).toHaveLength(0);
    expect(errorText()).toBeNull();
  });

  it.each([
    [409, 'no_proven_email', 'track.receipt_email_no_proven'],
    [429, 'rate_limited', 'track.receipt_email_rate_limited'],
    [502, 'send_failed', 'track.receipt_email_failed'],
  ])('a %i %s says why next to the button, without alert(), and never "sent"', async (status, code, key) => {
    backend.onFunction('send-ride-receipt', () => json({ sent: false, error: code }, { status }));
    await pressSend(Page);

    await waitFor(() => expect(errorText()).toBe(tr(key, W)));
    expect(screenText()).not.toContain(SENT());
    expect(alertSpy).not.toHaveBeenCalled();
    expect(getButton(SEND())).toBeTruthy();
  });
});
