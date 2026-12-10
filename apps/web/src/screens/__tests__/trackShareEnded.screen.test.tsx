// ============================================================
// The shared trip link /track/share/<token> (TG-131). Once the ride is over it
// says so and shows nothing else: a canceled ride kept its route, its driver
// and the buttons to go on sharing it. The one exception is a delivery that was
// made: whoever receives it still sees the photo of the delivery (Eduardo, 10/12).
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ token: 'ab'.repeat(12) }),
  usePathname: () => '/track/share/x',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', () => ({ default: () => () => <div data-testid="map" /> }));

import SharedTrackingPage from '@/app/track/share/[token]/page';

// waitFor (5 s) fails before the test does, so a failure does not run into the next test.
vi.setConfig({ testTimeout: 20_000 });

const web = (key: string) => tr(key, { ns: 'web' });
let backend: FakeSupabase;
let live: string;

function shared(status: string) {
  live = status;
  backend.onPath('/rest/v1/rpc/get_shared_ride_by_token', () => json([{
    id: '33333333-3333-4333-8333-333333333333', status, service_type: 'moto_standard',
    pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1437, dropoff_lng: -82.3816,
    pickup_address: 'Capitolio', dropoff_address: 'Hotel Nacional', estimated_duration_s: 1380,
    driver_first_name: 'Carlos', vehicle_make: 'Suzuki', vehicle_plate: 'M123456',
  }]));
  backend.onPath('/rest/v1/rpc/get_shared_trip_state', () => json([{ status: live }]));
}

const PICKUP_PHOTO = 'https://example.test/pickup.jpg';
const DELIVERY_PHOTO = 'https://example.test/delivery.jpg';

/** The ride is a delivery; its photo is there once the driver took it. */
function asDelivery(photo: () => string | null) {
  backend.onPath('/rest/v1/rpc/get_public_delivery_by_token', () => json([{
    recipient_first_name: 'Yanet', package_description: 'Documentos', package_category: 'documentos',
    pickup_photo_url: PICKUP_PHOTO, delivery_photo_url: photo(),
  }]));
}

const photos = () => [...document.querySelectorAll('img')].map((img) => img.getAttribute('src'));

function expectOnlyEnded() {
  expect(screenText()).toContain(web('track.trip_ended'));
  for (const hidden of ['Capitolio', 'Hotel Nacional', 'Carlos', 'M123456', 'WhatsApp', 'Yanet', 'Documentos']) expect(screenText()).not.toContain(hidden);
  expect(document.querySelector('[data-testid="map"]')).toBeNull();
  expect(queryAllButtons(/./)).toHaveLength(0);
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
});

describe('/track/share/<token>', () => {
  it.each([
    ['canceled', 'track.trip_ended_canceled'],
    ['completed', 'track.trip_ended_completed'],
    ['disputed', null],
  ])('a %s ride only says it ended', async (status, detail) => {
    shared(status);
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain(web('track.trip_ended')));
    expectOnlyEnded();
    expect(photos()).toEqual([]);
    if (detail) expect(screenText()).toContain(web(detail));
  });

  it('a delivery that was made shows the photo of the delivery, and nothing else comes back', async () => {
    shared('completed');
    asDelivery(() => DELIVERY_PHOTO);
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(photos()).toEqual([DELIVERY_PHOTO]));
    expect(document.querySelector('img')?.getAttribute('alt')).toBe(web('track.delivery_photo_alt'));
    expect(screenText()).toContain(web('track.trip_ended_delivery'));
    expectOnlyEnded();
    // The read of the page's load already had the photo.
    expect(backend.requests.filter((r) => r.path.endsWith('/get_public_delivery_by_token'))).toHaveLength(1);
  });

  it.each(['canceled', 'disputed'])('a %s delivery shows no photo', async (status) => {
    shared(status);
    asDelivery(() => DELIVERY_PHOTO);
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain(web('track.trip_ended')));
    expectOnlyEnded();
    expect(photos()).toEqual([]);
  });

  it('the photo shows up when the delivery ends with the page open, even if one read fails', async () => {
    let photo: string | null = null;
    let failures = 0;
    shared('in_progress');
    asDelivery(() => photo);
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain('Capitolio'));
    expect(photos()).toEqual([PICKUP_PHOTO]);

    photo = DELIVERY_PHOTO;
    backend.onPath('/rest/v1/rpc/get_public_delivery_by_token', () => {
      failures += 1;
      asDelivery(() => photo);
      return json({ message: 'upstream timeout' }, { status: 504 });
    });
    live = 'completed';
    await waitFor(() => expect(photos()).toEqual([DELIVERY_PHOTO]), 10_000);
    expect(failures).toBe(1);
    expectOnlyEnded();
  });

  it('a ride under way shows the route, and says what its minutes are', async () => {
    shared('in_progress');
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain('Capitolio'));
    expect(screenText()).toContain(`${web('track.trip_duration_label')}~23 min`);
    expect(screenText().match(/23 min/g)).toHaveLength(1);
    expect(document.querySelector('[data-testid="map"]')).not.toBeNull();
  });

  it('stops showing it when the ride ends with the page open', async () => {
    shared('in_progress');
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain('Capitolio'));
    live = 'completed';
    await waitFor(() => expect(screenText()).toContain(web('track.trip_ended')), 6000);
    expectOnlyEnded();
  });
});
