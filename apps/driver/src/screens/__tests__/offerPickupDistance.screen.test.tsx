// ============================================================
// The offer card says its pickup distance is a straight line (TG-108).
//
// The card measures from the driver's fix to the pickup in a straight line ("AL RECOGER
// 0.1 KM"), and a minute later the trip screen gave the road distance (471 m): two numbers for
// the same thing, with no way to tell why. The offer now says "en línea recta", in the trip
// screen's format (100 m, 1.2 km). No service is asked for a road distance before accepting.
// ============================================================
import { beforeEach, describe, expect, it } from 'vitest';
import type { Ride } from '@tricigo/types';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { IncomingRideCard } from '@/components/IncomingRideCard';
import { useLocationStore } from '@/stores/location.store';

const RIDE = {
  id: 'e1000000-0000-0000-0000-000000000002',
  customer_id: 'c1000000-0000-0000-0000-000000000001',
  driver_id: null,
  service_type: 'moto_standard',
  status: 'searching',
  payment_method: 'cash',
  ride_mode: 'passenger',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 },
  pickup_address: 'El Capitolio',
  dropoff_location: { latitude: 23.1436, longitude: -82.3828 },
  dropoff_address: 'Hotel Nacional',
  estimated_fare_cup: 2500,
  estimated_distance_m: 3000,
  estimated_duration_s: 600,
  scheduled_at: null,
  is_scheduled: false,
  offer_expires_at: new Date(Date.now() + 60_000).toISOString(),
} as unknown as Ride;

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('the offer card: distance to the pickup', () => {
  it('says the pickup distance is a straight line, in the trip screen\'s format', async () => {
    // ~100 m north of the pickup.
    useLocationStore.setState({ latitude: 23.1361, longitude: -82.3597, heading: null, fixAt: Date.now() });
    await renderScreen(IncomingRideCard, { ride: RIDE, onAccept: () => {}, driverCustomRateCup: null, serviceConfig: null });

    await waitFor(() => expect(screenText()).toContain('AL RECOGER 100 m EN LÍNEA RECTA'), 3000);
    expect(screenText()).not.toContain('0.1 KM');
  });
});
