// ============================================================
// The shared trip link /track/share/<token> (TG-246). The page polls the ride
// every 3 s and the answers can arrive out of order. Once the page shows that
// the ride ended, an answer of an earlier poll that says the ride is under way
// must not bring the route, the driver or the map back. An end that arrives
// late still ends the page, and a ride under way still moves forward.
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { advance, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ token: 'cd'.repeat(12) }),
  usePathname: () => '/track/share/x',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
// The map shows the driver coordinates it receives, so a test can see them.
vi.mock('next/dynamic', () => ({
  default: () => ({ driverLat, driverLng }: { driverLat?: number; driverLng?: number }) => (
    <div data-testid="map" data-driver-lat={driverLat ?? ''} data-driver-lng={driverLng ?? ''} />
  ),
}));

import SharedTrackingPage from '@/app/track/share/[token]/page';

vi.setConfig({ testTimeout: 30_000 });

const web = (key: string) => tr(key, { ns: 'web' });
const FULL_RIDE = '/rest/v1/rpc/get_shared_ride_by_token';
const STATE = '/rest/v1/rpc/get_shared_trip_state';
let backend: FakeSupabase;
let live: string;

const DRIVER = { lat: 23.14, lng: -82.37 };

/** Answers like the RPC: the driver position comes as the scalars driver_lat and driver_lng. */
function stateAnswer() {
  return json([{
    status: live,
    driver_lat: DRIVER.lat,
    driver_lng: DRIVER.lng,
    driver_heading: 90,
  }]);
}

const mapDriver = () => {
  const map = document.querySelector('[data-testid="map"]');
  return map ? { lat: map.getAttribute('data-driver-lat'), lng: map.getAttribute('data-driver-lng') } : null;
};

function shared(status: string) {
  live = status;
  backend.onPath(FULL_RIDE, () => json([{
    id: '44444444-4444-4444-8444-444444444444', status, service_type: 'moto_standard',
    pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1437, dropoff_lng: -82.3816,
    pickup_address: 'Capitolio', dropoff_address: 'Hotel Nacional', estimated_duration_s: 1380,
    driver_first_name: 'Carlos', vehicle_make: 'Suzuki', vehicle_plate: 'M123456',
  }]));
  backend.onPath(STATE, stateAnswer);
}

const stateReads = () => backend.requests.filter((r) => r.path.endsWith('/get_shared_trip_state')).length;

/**
 * The next poll is answered with the status it has when the page asks, as the server
 * does, but the answer arrives only when the returned function runs.
 */
async function holdNextPoll(): Promise<() => Promise<void>> {
  let arrive!: () => void;
  const arrived = new Promise<void>((resolve) => { arrive = resolve; });
  const before = stateReads();
  let first = true;
  backend.onPath(STATE, async () => {
    const response = stateAnswer();
    if (first) { first = false; await arrived; }
    return response;
  });
  await waitFor(() => expect(stateReads()).toBeGreaterThan(before), 6000);
  return () => act(async () => { arrive(); await new Promise((resolve) => setTimeout(resolve, 50)); });
}

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('es'); });
});

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
});

describe('recipient tracking when a full read returns no ride (TG-18)', () => {
  it('shows the unavailable message and a way home without starting live updates', async () => {
    backend.onPath(FULL_RIDE, () => json([]));
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain(web('track.invalid_link')));
    expect(document.querySelector('a[href="/"]')?.textContent).toBe(web('track.go_tricigo'));
    expect(mapDriver()).toBeNull();
    expect(stateReads()).toBe(0);
  });

  it('reports a failed load without claiming the link is invalid', async () => {
    backend.onPath(FULL_RIDE, () => json({ message: 'Request failed' }, { status: 400 }));
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain(web('track.error_loading')));
    expect(screenText()).not.toContain(web('track.invalid_link'));
    expect(mapDriver()).toBeNull();
    expect(stateReads()).toBe(0);
  });

  it('keeps the route hidden after a full refresh finds no ride and an old update arrives', async () => {
    shared('in_progress');
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain('Capitolio'));
    await waitFor(() => expect(mapDriver()).not.toBeNull());

    const lateAnswer = await holdNextPoll();
    const unavailable = web('track.invalid_link');
    try {
      // Reapply the current locale to trigger a full read without changing the copy.
      backend.onPath(FULL_RIDE, () => json([]));
      await act(async () => { await i18n.changeLanguage('es'); });
      await waitFor(() => expect(screenText()).toContain(unavailable));
      expect(mapDriver()).toBeNull();
      expect(screenText()).not.toContain('Capitolio');
    } finally {
      await lateAnswer();
    }
    expect(screenText()).toContain(unavailable);
    expect(mapDriver()).toBeNull();
    expect(screenText()).not.toContain('Capitolio');
  });
});

describe('recipient tracking between live positions (TG-18)', () => {
  it.each(['failed request', 'sample without GPS'])(
    'keeps the last marker through a %s and moves it on the next sample',
    async (gap) => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      try {
        shared('in_progress');
        await renderScreen(SharedTrackingPage);
        const first = { lat: String(DRIVER.lat), lng: String(DRIVER.lng) };
        const badge = () => document.querySelector('.track-status-badge')?.textContent;
        await waitFor(() => expect(mapDriver()).toEqual(first));
        expect(badge()).toBe(web('track.step_in_progress'));

        // An update can advance the step without supplying a new position.
        backend.onPath(STATE, () => gap === 'failed request'
          ? json({ message: 'Try again' }, { status: 503 })
          : json([{ status: 'arrived_at_destination', driver_lat: null, driver_lng: null }]));
        await advance(3000);
        expect(stateReads()).toBe(2);
        expect(screenText()).toContain('Capitolio');
        expect(mapDriver()).toEqual(first);
        const step = gap === 'failed request' ? 'track.step_in_progress' : 'track.step_at_destination';
        expect(badge()).toBe(web(step));

        backend.onPath(STATE, () => json([{
          status: 'arrived_at_destination', driver_lat: 23.1437, driver_lng: -82.3816,
        }]));
        await advance(3000);
        expect(stateReads()).toBe(3);
        expect(badge()).toBe(web('track.step_at_destination'));
        expect(mapDriver()).toEqual({ lat: '23.1437', lng: '-82.3816' });
      } finally {
        vi.useRealTimers();
      }
    },
  );
});

describe('/track/share/<token>: answers that arrive late', () => {
  it.each(['completed', 'canceled', 'disputed'])(
    'once the page shows the ride %s, an earlier poll that says it is under way changes nothing',
    async (end) => {
      shared('in_progress');
      await renderScreen(SharedTrackingPage);
      await waitFor(() => expect(screenText()).toContain('Capitolio'));

      await waitFor(() => expect(mapDriver()).toEqual({ lat: String(DRIVER.lat), lng: String(DRIVER.lng) }));

      const lateAnswer = await holdNextPoll(); // asked while the ride was under way, with the driver's GPS
      live = end;
      await waitFor(() => expect(screenText()).toContain(web('track.trip_ended')), 8000);

      await lateAnswer();
      expect(screenText()).toContain(web('track.trip_ended'));
      expect(mapDriver()).toBeNull();
      expect(screenText()).not.toContain('Capitolio');
      expect(screenText()).not.toContain('Carlos');
      expect(document.querySelector('[data-testid="map"]')).toBeNull();
    },
  );

  it('an end that arrives late still ends the page', async () => {
    shared('in_progress');
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain('Capitolio'));

    live = 'completed';
    const lateEnd = await holdNextPoll();
    live = 'in_progress';
    await new Promise((resolve) => setTimeout(resolve, 3500)); // a newer poll answers first
    expect(screenText()).toContain('Capitolio');

    await lateEnd();
    await waitFor(() => expect(screenText()).toContain(web('track.trip_ended')));
    expect(document.querySelector('[data-testid="map"]')).toBeNull();
  });

  it('a ride under way still moves forward', async () => {
    shared('accepted');
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain('Capitolio'));
    expect(document.querySelector('.track-status-badge')?.textContent).toBe(web('track.step_in_progress'));

    await waitFor(() => expect(mapDriver()).toEqual({ lat: String(DRIVER.lat), lng: String(DRIVER.lng) }));

    live = 'arrived_at_destination';
    await waitFor(() => expect(document.querySelector('.track-status-badge')?.textContent).toBe(web('track.step_at_destination')), 6000);
    expect(document.querySelector('[data-testid="map"]')).not.toBeNull();
  });

  it('stops polling when the reload of a language change is what sees the end', async () => {
    shared('in_progress');
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain('Capitolio'));
    const before = stateReads();
    await waitFor(() => expect(stateReads()).toBeGreaterThan(before), 6000); // the next poll is about 3 s away

    shared('completed');
    await act(async () => { await i18n.changeLanguage('en'); }); // fetchRide runs again and sees the end first
    await waitFor(() => expect(document.querySelector('[data-testid="map"]')).toBeNull(), 3000);
    expect(screenText()).not.toContain('Capitolio');

    const atEnd = stateReads();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 7000)); });
    expect(stateReads()).toBeLessThanOrEqual(atEnd + 1); // a poll already on its way may still answer
  });

  it('an end shows', async () => {
    shared('in_progress');
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain('Capitolio'));
    live = 'canceled';
    await waitFor(() => expect(screenText()).toContain(web('track.trip_ended_canceled')), 6000);
    expect(document.querySelector('[data-testid="map"]')).toBeNull();
  });
});
