// ============================================================
// Ride detail (app/ride/[id].tsx) of a completed ride: TG-82.
//
// A rider who had the app closed when the ride ended never saw the
// end-of-ride screen. The detail is where they find the ride afterwards, so it
// offers the rating (until they rate), "Reportar problema" and "Objeto
// perdido", shows how long the ride really took, and hands the map a route it
// can draw: the trail comes back from PostgREST as EWKB hex, and the screen
// used to pass undefined coordinates to Mapbox.
//
// Everything below the screen is real (rideService, locationService,
// reviewService, the feature flags) against a fake backend over HTTP. Only
// the Mapbox map is replaced, by a stand-in that records what it was given.
// ============================================================

import { act } from 'react';
import { Alert } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { readSharedHeader } from '@tricigo/screen-test/brand-layout';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { formatTimestamp } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import RideDetailScreen from '../../../app/ride/[id]';

const map = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
vi.mock('@/components/RideMapView', () => ({
  RideMapView: (props: Record<string, unknown>) => {
    map.props = props;
    return null;
  },
}));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const DRIVER_PROFILE_ID = '44444444-4444-4444-8444-444444444444';
const DRIVER_USER_ID = '55555555-5555-4555-8555-555555555555';

// El Capitolio → 23 y 12, as in the report: estimated 32 min, it took 15.
const PICKUP = { latitude: 23.1352, longitude: -82.3597 };
const DROPOFF = { latitude: 23.1418, longitude: -82.3806 };
const RIDE = {
  id: RIDE_ID,
  customer_id: RIDER.id,
  driver_id: DRIVER_PROFILE_ID,
  status: 'completed',
  ride_mode: 'passenger',
  service_type: 'triciclo_basico',
  payment_method: 'cash',
  pickup_address: 'El Capitolio',
  dropoff_address: '23 y 12, Vedado',
  pickup_lat: PICKUP.latitude,
  pickup_lng: PICKUP.longitude,
  dropoff_lat: DROPOFF.latitude,
  dropoff_lng: DROPOFF.longitude,
  pickup_location: '0101000020E6100000C2172653059754C0516B9A779C223740',
  dropoff_location: '0101000020E6100000E3361AC05B9854C0A3923A014D243740',
  estimated_fare_cup: 2240,
  final_fare_cup: 2240,
  final_fare_trc: 2240,
  discount_amount_cup: 0,
  estimated_distance_m: 3200,
  actual_distance_m: null,
  estimated_duration_s: 1920,
  // What the server stores since 00744 (TG-82): pickup to the arrival, 889 s on the reported ride.
  actual_duration_s: 889,
  created_at: '2026-12-06T14:30:00Z',
  accepted_at: '2026-12-06T14:31:00Z',
  pickup_at: '2026-12-06T14:40:00Z',
  completed_at: '2026-12-06T14:55:00Z',
  canceled_at: null,
  share_token: null,
  vehicle_id: null,
};

// How PostgREST returns ride_location_events: `location` is EWKB hex; there are
// no latitude/longitude columns. The first point is the driver on the way to
// the pickup, about 3 km away; the trip starts at the second.
function eventRow(i: number, hex: string) {
  return { id: `e${i}`, ride_id: RIDE_ID, driver_id: DRIVER_PROFILE_ID, location: hex, heading: null, speed: null, accuracy: null, recorded_at: `2026-12-06T14:${30 + i}:00Z` };
}
const TRAIL = [
  eventRow(0, '0101000020E61000009A99999999A954C0F6285C8FC2153740'), // -82.65, 23.085: the approach
  eventRow(1, '0101000020E6100000C2172653059754C0516B9A779C223740'), // the pickup
  eventRow(2, '0101000020E610000048E17A14AE9754C017D9CEF753233740'), // on the way
  eventRow(3, '0101000020E6100000E3361AC05B9854C0A3923A014D243740'), // the dropoff
];

let backend: FakeSupabase;
let existingReview: unknown[] = [];

function reviewPosts(): FakeRequest[] {
  return backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/reviews'));
}

beforeEach(async () => {
  map.props = null;
  existingReview = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [RIDE]));
  backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () =>
    json([{ user_id: DRIVER_USER_ID, rating_avg: 4.8, total_rides_completed: 120 }]),
  );
  backend.onPath('/rest/v1/users', (req) =>
    restRowsResponse(req, [{ full_name: 'Carlos Pérez', phone: null, avatar_url: null }]),
  );
  backend.onPath('/rest/v1/ride_location_events', (req) => restRowsResponse(req, TRAIL));
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
  backend.onPath('/rest/v1/reviews', (req) => {
    if (req.method === 'POST') {
      return json({ ...(req.body as object), id: '66666666-6666-4666-8666-666666666666', created_at: new Date().toISOString() }, { status: 201 });
    }
    return restRowsResponse(req, existingReview);
  });

  setSearchParams({ id: RIDE_ID });
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

async function openDetail() {
  await renderScreen(RideDetailScreen);
  await waitFor(() => getByText('Detalle del viaje'));
  // The review lookup is the last request the screen makes.
  await waitFor(() => expect(backend.requests.some((r) => r.method === 'GET' && r.path.startsWith('/rest/v1/reviews'))).toBe(true));
}

// At 320 dp and 200 % text the badge left the title 131 pt for the 222 it needs (cross review of TG-104, round 4).
it('puts the status beside the date, not beside the title', async () => {
  await renderScreen(RideDetailScreen);
  const badge = await waitFor(() => getByText(tr('ride.timestamp_completed', { ns: 'rider' })), 3000);
  expect(readSharedHeader().title).toBe('Detalle del viaje');
  expect(getButton('Volver').parentElement!.contains(badge)).toBe(false);
  const row = getByText(formatTimestamp(RIDE.created_at, 'absolute')).parentElement!;
  expect(row.contains(badge)).toBe(true);
  expect(row.style.flexWrap).toBe('wrap');
});

describe('TG-102: a ride paid with TriciCoin', () => {
  // TG-102 R1-02: the app names a ride paid with TriciCoin in TriciCoin (booking, active ride,
  // completion, the driver's summary), so the detail does too, total and breakdown alike. The number
  // comes from the CUP field (1 TriciCoin = 1 CUP): a legacy ride (before 00379 restored 1:1) holds
  // USD cents in final_fare_trc (466 = $4.66 at 980), which printed "466 TriciCoin".
  const PAID = { ...RIDE, payment_method: 'tricicoin', estimated_fare_cup: 4568, final_fare_cup: 4568, final_fare_trc: 466, exchange_rate_usd_cup: 980 };
  const total = () => document.querySelector('[data-testid="ride-detail-total"]')?.textContent;

  it('shows the total and its breakdown in TriciCoin, from the CUP field, on a legacy ride', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [PAID]));
    await openDetail();

    expect(total()).toBe('4,568 TriciCoin');
    // The breakdown row and the total, and the payment method still named TriciCoin.
    expect(screenText().match(/4,568 TriciCoin/g)).toHaveLength(2);
    expect(screenText()).not.toMatch(/466 TriciCoin|4,568 CUP/);
    expect(screenText()).toContain('Método de pagoTriciCoin');
  }, 30000);

  it('a current ride (final_fare_trc = final_fare_cup since 00379) shows the same total', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...PAID, final_fare_trc: 4568 }]));
    await openDetail();
    expect(total()).toBe('4,568 TriciCoin');
  }, 30000);

  it('names the discount and the tip in the same unit as the total', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [
      { ...PAID, discount_amount_cup: 300, final_fare_cup: 4268, final_fare_trc: 435, tip_amount: 40 },
    ]));
    await openDetail();
    expect(total()).toBe('4,308 TriciCoin');
    expect(screenText()).toContain('-300 TriciCoin');
    expect(screenText()).toContain('+40 TriciCoin');
    expect(screenText()).not.toMatch(/\d CUP/);
  }, 30000);

  it.each(['cash', 'mixed'])('a %s ride keeps CUP', async (method) => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...PAID, payment_method: method, tip_amount: 40 }]));
    await openDetail();
    expect(total()).toBe('4,608 CUP');
    expect(screenText()).toContain('+40 CUP');
    expect(screenText()).not.toMatch(/\d TriciCoin/);
  }, 30000);

  // R1-04: counting the total in the screen's text also passes when it breaks in two lines. The
  // total is one text element with its value and unit, limited to one line (the web renderer of
  // numberOfLines={1}: no wrapping) and allowed to shrink to fit (iOS/Android). jsdom measures no
  // layout: that the text actually fits a narrow phone with large text is only seen on a device.
  it('keeps the total and its unit in one text element that cannot wrap', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [PAID]));
    await openDetail();
    const el = document.querySelector('[data-testid="ride-detail-total"]') as HTMLElement;
    expect(el).not.toBeNull();
    expect(el.textContent).toBe('4,568 TriciCoin');
    expect(window.getComputedStyle(el).whiteSpace).toBe('nowrap');
  }, 30000);
});

describe('detail of a completed ride', () => {
  it('places the text-only block action after rating, help and sharing', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...RIDE, share_token: 'screen-test-share' }]));
    await openDetail();
    const rating = await waitFor(() => getButton('Enviar calificación'));
    const block = getButton(tr('block.block_driver'));
    const safeActions = [rating, getButton('Reportar problema'), getButton('Objeto perdido'), getButton(tr('ride.share_ride', { ns: 'rider' }))];
    for (const action of safeActions) {
      expect(action.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(block.querySelector('[data-icon]')).toBeNull();
    expect(window.getComputedStyle(block).minHeight).toBe('44px');
    await press(block);
    expect(Alert.alert).toHaveBeenCalledWith(tr('block.confirm_title'), expect.any(String), expect.any(Array));
  }, 30000);

  it('shows both driver initials on the shared orange avatar', async () => {
    await openDetail();
    expect(getByText('CP').parentElement?.style.backgroundColor).toBe('rgb(255, 77, 0)');
  });

  it('offers the rating to a rider who has not rated, and the report and lost-item actions', async () => {
    await openDetail();

    await waitFor(() => getByText('Calificar al conductor'));
    expect(screenText()).toContain('¿Cómo fue tu experiencia con Carlos?');
    expect(getButton('Reportar problema')).toBeTruthy();
    expect(getButton('Objeto perdido')).toBeTruthy();
  }, 30000);

  it('does not offer the rating once the rider has rated', async () => {
    existingReview = [{ id: '77777777-7777-4777-8777-777777777777', ride_id: RIDE_ID, reviewer_id: RIDER.id, rating: 5 }];
    await openDetail();

    expect(screenText()).not.toContain('Calificar al conductor');
    // The other actions are still there.
    expect(getButton('Reportar problema')).toBeTruthy();
    expect(getButton('Objeto perdido')).toBeTruthy();
  }, 30000);

  // A failed read is not a rating: it used to hide the card until the screen
  // was opened again (TG-131).
  describe('when asking for an earlier rating fails', () => {
    const CHECK_FAILED = 'No pudimos comprobar si ya calificaste al conductor.';
    let down: boolean;
    beforeEach(() => {
      down = true;
      backend.onPath('/rest/v1/reviews', (req) =>
        (down ? json({ code: '57014', message: 'timeout' }, { status: 500 }) : restRowsResponse(req, existingReview)));
    });

    it.each([
      ['the screen comes back', () => act(async () => { refocusScreens(); })],
      ['the connection comes back', async () => {
        const listeners = vi.mocked(NetInfo.addEventListener).mock.calls.map(([listener]) => listener);
        for (const isConnected of [false, true]) {
          await act(async () => {
            listeners.forEach((l) => l({ type: 'wifi', isConnected, isInternetReachable: isConnected } as never));
          });
        }
      }],
      ['the rider retries', () => press(getButton('Reintentar'))],
    ])('offers the rating once %s', async (_when, comeBack) => {
      await openDetail();
      await waitFor(() => getByText(CHECK_FAILED));
      expect(screenText()).not.toContain('Calificar al conductor');

      down = false;
      await comeBack();
      await waitFor(() => getByText('Calificar al conductor'));
      expect(screenText()).not.toContain(CHECK_FAILED);
    }, 30000);

    it('offers nothing when the answer is that it was rated', async () => {
      existingReview = [{ id: '77777777-7777-4777-8777-777777777777', ride_id: RIDE_ID, reviewer_id: RIDER.id, rating: 5 }];
      await openDetail();
      await waitFor(() => getByText(CHECK_FAILED));

      down = false;
      await act(async () => { refocusScreens(); });
      await waitFor(() => expect(screenText()).not.toContain(CHECK_FAILED));
      expect(screenText()).not.toContain('Calificar al conductor');
    }, 30000);
  });

  it('offers the rating once who drove can be read again', async () => {
    let down = true;
    const timeout = () => json({ code: '57014', message: 'timeout' }, { status: 500 });
    backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () =>
      (down ? timeout() : json([{ user_id: DRIVER_USER_ID, rating_avg: 4.8, total_rides_completed: 120 }])));
    backend.onPath('/rest/v1/rpc/get_finished_ride_driver', timeout);
    await renderScreen(RideDetailScreen);
    await waitFor(() => getByText('Detalle del viaje'));
    expect(screenText()).not.toContain('Calificar al conductor');

    down = false;
    await act(async () => { refocusScreens(); });
    await waitFor(() => getByText('Calificar al conductor'));
  }, 30000);

  it('rates the driver from the detail and the card goes away', async () => {
    await openDetail();
    await waitFor(() => getByText('Calificar al conductor'));

    const submit = getButton('Enviar calificación');
    expect(submit.getAttribute('aria-disabled')).toBe('true');

    await press(document.querySelector('[aria-label="4 estrellas"]') as HTMLElement);
    await press(getButton('Enviar calificación'));

    await waitFor(() => expect(reviewPosts()).toHaveLength(1));
    expect(reviewPosts()[0]!.body).toMatchObject({
      ride_id: RIDE_ID,
      reviewer_id: RIDER.id,
      reviewee_id: DRIVER_USER_ID,
      rating: 4,
    });
    await waitFor(() => expect(screenText()).not.toContain('Calificar al conductor'));
  }, 30000);

  it('shows how long the ride really took, not the estimate', async () => {
    await openDetail();

    expect(screenText()).toContain('Duración');
    expect(screenText()).toContain('15 min');
    expect(screenText()).not.toContain('Tiempo estimado');
    expect(screenText()).not.toContain('32 min');
  }, 30000);

  it('when the server could not measure the duration, says it is the estimate', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...RIDE, actual_duration_s: null }]));
    await openDetail();

    expect(screenText()).toContain('Tiempo estimado');
    expect(screenText()).toContain('32 min');
    expect(screenText()).not.toContain('Duración');
  }, 30000);

  it('hands the map the trip route, with finite points, from the pickup to the dropoff', async () => {
    await openDetail();

    await waitFor(() => expect(map.props?.routeCoordinates).toBeTruthy());
    const route = map.props!.routeCoordinates as Array<{ latitude: number; longitude: number }>;
    for (const p of route) {
      expect(Number.isFinite(p.latitude)).toBe(true);
      expect(Number.isFinite(p.longitude)).toBe(true);
    }
    expect(route[0]).toEqual(PICKUP);
    expect(route[route.length - 1]).toEqual(DROPOFF);
    // The drive to the pickup is not part of the trip.
    expect(route.some((p) => p.longitude < -82.6)).toBe(false);
  }, 30000);
});

describe('detail of a canceled ride', () => {
  // The push of a ride its company stopped paying opens this screen (TG-492).
  it.each([
    ['company_no_longer_pays', 'Motivo: La empresa dejó de pagar el viaje'],
    // What an admin types may be an internal note (TG-95): it is not shown here.
    ['cliente problemático, ver ticket', null],
    ['rider_canceled', null],
  ])('canceled with "%s" says %s', async (cancellation_reason, reason) => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...RIDE, status: 'canceled', driver_id: null, payment_method: 'corporate', pickup_at: null, completed_at: null, final_fare_cup: null, final_fare_trc: null, canceled_at: '2026-12-06T14:35:00Z', cancellation_reason }]));
    await renderScreen(RideDetailScreen);
    await waitFor(() => getByText('Detalle del viaje'));
    if (reason) await waitFor(() => expect(screenText()).toContain(reason));
    else expect(screenText()).not.toContain('Motivo');
    expect(screenText()).not.toContain(cancellation_reason);
  }, 30000);
});

describe('detail of a disputed ride', () => {
  // Opening a dispute moves a completed ride to 'disputed'. Its row in Mis viajes
  // opens this screen, whose header showed the raw "disputed" like a canceled ride.
  it('says "En disputa" as a warning', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...RIDE, status: 'disputed' }]));
    await renderScreen(RideDetailScreen);
    await waitFor(() => getByText('Detalle del viaje'));

    const badge = getByText('En disputa').closest('[aria-label="En disputa"]');
    expect(badge?.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('Ionicons:alert-circle');
    expect(screenText()).not.toContain('disputed');
  }, 30000);
});
