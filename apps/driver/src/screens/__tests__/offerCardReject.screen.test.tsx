// ============================================================
// "No me sirve" on the offer card reaches the server (TG-41, 00711).
//
// The real card, the real store and the real service: the tap closes the card
// and sends reject_ride_offer with the expiry of the offer the card rendered.
// After a re-arm (the rider raised the fare) the card on screen sends the new one.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { rideOfferService } from '@tricigo/api';
import type { Ride } from '@tricigo/types';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { IncomingRideCard } from '@/components/IncomingRideCard';
import { useDriverRideStore } from '@/stores/ride.store';
import { rejectOfferInBackground } from '@/utils/rejectOffer';

const RIDE_ID = 'e1000000-0000-0000-0000-000000000041';
const FIRST = new Date(Date.now() + 60_000).toISOString();
const REARMED = new Date(Date.now() + 120_000).toISOString();

const offer = (expiresAt: string, fare: number) => ({
  id: RIDE_ID,
  customer_id: 'c1000000-0000-0000-0000-000000000001',
  driver_id: null,
  service_type: 'moto_standard',
  ride_mode: 'passenger',
  status: 'searching',
  payment_method: 'cash',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 },
  pickup_address: 'El Capitolio',
  dropoff_location: { latitude: 23.1436, longitude: -82.3828 },
  dropoff_address: 'Hotel Nacional',
  estimated_fare_cup: fare,
  estimated_distance_m: 3000,
  estimated_duration_s: 600,
  scheduled_at: null,
  is_scheduled: false,
  offer_expires_at: expiresAt,
}) as unknown as Ride;

let backend: FakeSupabase;

const rejections = () => backend.requests
  .filter((r) => r.path === '/rest/v1/rpc/reject_ride_offer')
  .map((r) => r.body);

/** The first offer of the store in its card, as the driver's home shows it (app/(tabs)/index.tsx). */
function OfferOnScreen() {
  const ride = useDriverRideStore((s) => s.incomingRequests[0]);
  const dismiss = useDriverRideStore((s) => s.dismissRequest);
  if (!ride) return null;
  return (
    <IncomingRideCard
      ride={ride}
      onAccept={() => {}}
      onReject={(id, seen) => rejectOfferInBackground(id, seen, {
        dismiss,
        reject: (rideId, expiresAt) => rideOfferService.reject(rideId, expiresAt),
        onError: () => {},
      })}
      driverCustomRateCup={null}
      serviceConfig={null}
    />
  );
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/reject_ride_offer', () => json({ status: 'rejected', offer_status: 'rejected' }));
  useDriverRideStore.setState({ incomingRequests: [], dismissedRequests: {} });
});

describe('refusing an offer from its card', () => {
  it('closes the card and tells the server which offer it was', async () => {
    useDriverRideStore.getState().addRequest(offer(FIRST, 2900), 'realtime');
    await renderScreen(OfferOnScreen, {});
    expect(screenText()).toContain('Hotel Nacional');
    expect(screenText()).toContain('2,900 CUP');
    expect(screenText()).not.toMatch(/[$↗]/);

    await press(getButton(tr('home.reject', { ns: 'driver' })));

    expect(screenText()).not.toContain('Hotel Nacional');
    await waitFor(() => expect(rejections()).toEqual([{ p_ride_id: RIDE_ID, p_offer_expires_at: FIRST }]), 3000);
  });

  it('after the rider raised the fare, the refusal names the new offer', async () => {
    useDriverRideStore.getState().addRequest(offer(FIRST, 2900), 'realtime');
    useDriverRideStore.getState().addRequest(offer(REARMED, 3190), 'realtime');
    await renderScreen(OfferOnScreen, {});

    await press(getButton(tr('home.reject', { ns: 'driver' })));

    await waitFor(() => expect(rejections()).toEqual([{ p_ride_id: RIDE_ID, p_offer_expires_at: REARMED }]), 3000);
  });
});
