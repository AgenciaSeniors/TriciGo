import { act, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ride } from '@tricigo/types';
import { fetchRoute } from '@tricigo/utils';
import { flush, getByText, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { IncomingRideCard } from '@/components/IncomingRideCard';
import { useLocationStore } from '@/stores/location.store';
import { reportOfferShown } from '@/utils/offerEvents';

vi.mock('@tricigo/utils', async (orig) => ({ ...(await orig()), fetchRoute: vi.fn() }));
vi.mock('@/utils/offerEvents', () => ({ reportOfferShown: vi.fn() }));

const RIDE_ID = 'e1000000-0000-0000-0000-000000000001';
const DRIVER = { lat: 23.1342, lng: -82.3597 };
const PICKUP = { lat: 23.1352, lng: -82.3597 };
const ROUTE = { coordinates: [], distance_m: 471, duration_s: 120 };
const props = { onAccept: () => {}, driverCustomRateCup: null, serviceConfig: null };
const mockRoute = vi.mocked(fetchRoute);

function offer(overrides: Partial<Ride> = {}): Ride {
  return {
    id: RIDE_ID,
    service_type: 'triciclo_basico',
    status: 'searching',
    payment_method: 'cash',
    ride_mode: 'passenger',
    pickup_location: { latitude: PICKUP.lat, longitude: PICKUP.lng },
    pickup_address: 'El Capitolio',
    dropoff_address: 'Hotel Nacional',
    estimated_fare_cup: 2500,
    estimated_distance_m: 3000,
    offer_expires_at: new Date(Date.now() + 60_000).toISOString(),
    ...overrides,
  } as Ride;
}

function pickupText(km: number) {
  return tr('home.meta_pickup_distance', { ns: 'driver', km });
}

function holdRoute() {
  let answer!: (route: Awaited<ReturnType<typeof fetchRoute>>) => void;
  mockRoute.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
  return async (route: Awaited<ReturnType<typeof fetchRoute>>) => {
    await act(async () => answer(route));
  };
}

async function renderChangingOffer() {
  let showOffer!: (ride: Ride) => void;
  function Card() {
    const [ride, setRide] = useState(offer);
    showOffer = setRide;
    return <IncomingRideCard {...props} ride={ride} />;
  }
  await renderScreen(Card);
  return async (ride: Ride) => {
    await act(async () => showOffer(ride));
  };
}

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  useLocationStore.getState().setLocation(DRIVER.lat, DRIVER.lng, null);
  mockRoute.mockReset().mockResolvedValue(null);
});

describe('the distance to pickup on the offer card', () => {
  it('replaces the straight-line distance with 0.5 km after the 471 m route arrives', async () => {
    const answer = holdRoute();
    await renderScreen(IncomingRideCard, { ...props, ride: offer() });
    expect(screenText()).toContain(pickupText(0.1));

    await answer(ROUTE);

    expect(screenText()).toContain(pickupText(0.5));
    expect(screenText()).not.toContain(pickupText(0.1));
    expect(mockRoute).toHaveBeenCalledExactlyOnceWith(DRIVER, PICKUP);
  });

  it('keeps the straight-line distance when no route is found', async () => {
    await renderScreen(IncomingRideCard, { ...props, ride: offer() });
    await flush();

    expect(screenText()).toContain(pickupText(0.1));
    expect(mockRoute).toHaveBeenCalledTimes(1);
  });

  it('keeps the straight-line distance when the route request rejects', async () => {
    mockRoute.mockRejectedValueOnce(new Error('Route unavailable'));
    await renderScreen(IncomingRideCard, { ...props, ride: offer() });
    await flush();

    expect(screenText()).toContain(pickupText(0.1));
    expect(mockRoute).toHaveBeenCalledTimes(1);
  });

  it.each([0, -1, NaN, Infinity])('keeps the straight-line distance for an invalid route of %s m', async (distance_m) => {
    mockRoute.mockResolvedValueOnce({ ...ROUTE, distance_m });
    await renderScreen(IncomingRideCard, { ...props, ride: offer() });
    await flush();

    expect(screenText()).toContain(pickupText(0.1));
    expect(mockRoute).toHaveBeenCalledTimes(1);
  });

  it('keeps the original request when the driver moves while the route is pending', async () => {
    const answer = holdRoute();
    await renderScreen(IncomingRideCard, { ...props, ride: offer() });

    await act(async () => useLocationStore.getState().setLocation(DRIVER.lat - 0.002, DRIVER.lng, null));
    expect(screenText()).toContain(pickupText(0.3));
    await answer(ROUTE);

    expect(screenText()).toContain(pickupText(0.5));
    expect(mockRoute).toHaveBeenCalledExactlyOnceWith(DRIVER, PICKUP);
  });

  it('ignores a late route for the previous offer on the same mounted card', async () => {
    const answerFirst = holdRoute();
    const answerSecond = holdRoute();
    const showOffer = await renderChangingOffer();
    await showOffer(offer({ id: 'e1000000-0000-0000-0000-000000000002' }));

    await answerFirst(ROUTE);
    expect(screenText()).toContain(pickupText(0.1));
    expect(screenText()).not.toContain(pickupText(0.5));

    await answerSecond({ ...ROUTE, distance_m: 750 });
    expect(screenText()).toContain(pickupText(0.8));
    expect(mockRoute).toHaveBeenCalledTimes(2);
  });

  it('shares the route request when an offer moves from the list to the main card', async () => {
    const answer = holdRoute();
    const ride = offer();
    const listCard = await renderScreen(IncomingRideCard, { ...props, ride });
    await listCard.unmount();
    await renderScreen(IncomingRideCard, { ...props, ride });

    await answer(ROUTE);

    expect(screenText()).toContain(pickupText(0.5));
    expect(mockRoute).toHaveBeenCalledExactlyOnceWith(DRIVER, PICKUP);
  });

  it('reports the straight-line distance even when the card already shows the road distance', async () => {
    const answer = holdRoute();
    const showOffer = await renderChangingOffer();
    await answer(ROUTE);
    expect(screenText()).toContain(pickupText(0.5));
    vi.mocked(reportOfferShown).mockClear();

    // Re-arming the visible ride reports another impression with the latest expiry.
    await showOffer(offer({ offer_expires_at: new Date(Date.now() + 120_000).toISOString() }));

    expect(reportOfferShown).toHaveBeenCalledExactlyOnceWith(RIDE_ID, {
      seconds_left: expect.any(Number),
      distance_km: 0.1,
      net_earnings: 2125,
    });
    expect(mockRoute).toHaveBeenCalledTimes(1);
  });

  // TG-102: the card shows the fare the rider pays, after the discount: the cash to collect (TG-109). The platform pays a promo's
  // discount back to the driver when the trip ends (00481), so what they earn does not change.
  it('a promo lowers the fare on the card, not the earnings it reports', async () => {
    mockRoute.mockResolvedValueOnce(ROUTE);
    await renderScreen(IncomingRideCard, { ...props, ride: offer({ discount_amount_cup: 500, promo_code_id: 'a1000000-0000-0000-0000-000000000001' }) });

    expect(document.querySelector('[data-testid="driver-payment-cash"]')?.textContent).toBe('Cobras en efectivo~2,000 CUP');
    expect(document.querySelector('[data-testid="driver-payment-net"]')?.textContent).toBe('TE QUEDAN~2,125 CUP');
    expect(reportOfferShown).toHaveBeenCalledExactlyOnceWith(RIDE_ID, expect.objectContaining({ net_earnings: 2125 }));
  });

  it('waits for the driver position to become available', async () => {
    useLocationStore.setState({ latitude: null, longitude: null });
    mockRoute.mockResolvedValueOnce(ROUTE);
    await renderScreen(IncomingRideCard, { ...props, ride: offer() });
    expect(screenText()).not.toContain('AL RECOGER');
    expect(mockRoute).not.toHaveBeenCalled();

    await act(async () => useLocationStore.getState().setLocation(DRIVER.lat, DRIVER.lng, null));

    expect(screenText()).toContain(pickupText(0.5));
    expect(mockRoute).toHaveBeenCalledExactlyOnceWith(DRIVER, PICKUP);
  });

  // At 360 dp the line broke inside a figure: «4.2» at the end of one line and «KM» on the next (emulator, 23/12/2026).
  it('keeps every figure on the line of its unit', async () => {
    mockRoute.mockResolvedValueOnce({ ...ROUTE, distance_m: 4200 });
    await renderScreen(IncomingRideCard, {
      ...props, riderRating: 4.8, ride: offer({ estimated_distance_m: 12_300, estimated_duration_s: 1500 }),
    });
    await flush();

    const line = getByText(/AL RECOGER/).textContent!;
    expect(line.match(/[\d.]+\s(KM|MIN)|★\s[\d.]+/g)).toEqual(['4.2\u00a0KM', '12.3\u00a0KM', '25\u00a0MIN', '★\u00a04.8']);
  });

  it('omits the pickup distance when the pickup location is missing', async () => {
    const ride = { ...offer(), pickup_location: null } as unknown as Ride;
    await renderScreen(IncomingRideCard, { ...props, ride });

    expect(screenText()).not.toContain('AL RECOGER');
    expect(mockRoute).not.toHaveBeenCalled();
  });
});
