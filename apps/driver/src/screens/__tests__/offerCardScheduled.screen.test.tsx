// The offer of a ride booked for later says its hour on Cuba's clock, whatever the
// driver's phone zone (TG-90): the search can open before that hour (scheduled_search_lead_min).
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Ride } from '@tricigo/types';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { IncomingRideCard } from '@/components/IncomingRideCard';

const realTz = process.env.TZ;
process.env.TZ = 'Europe/Madrid';
afterAll(() => {
  if (realTz === undefined) delete process.env.TZ;
  else process.env.TZ = realTz;
});

const RIDE = {
  id: 'e1000000-0000-0000-0000-000000000002', customer_id: 'c1000000-0000-0000-0000-000000000001', driver_id: null,
  service_type: 'moto_standard', status: 'searching', payment_method: 'cash', ride_mode: 'passenger',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 }, pickup_address: 'El Capitolio',
  dropoff_location: { latitude: 23.1436, longitude: -82.3828 }, dropoff_address: 'Hotel Nacional',
  estimated_fare_cup: 2500, estimated_distance_m: 3000, estimated_duration_s: 600,
  scheduled_at: '2026-12-12T00:40:00Z', is_scheduled: true, scheduled_notified: true, // 8:40 p. m. in Cuba, 1:40 in Madrid
  offer_expires_at: new Date(Date.now() + 60_000).toISOString(),
} as unknown as Ride;
const props = { onAccept: () => {}, driverCustomRateCup: null, serviceConfig: null };

beforeEach(() => {
  installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('the offer card of a scheduled ride', () => {
  it("says the hour in Cuba's time", async () => {
    await renderScreen(IncomingRideCard, { ...props, ride: RIDE });
    await waitFor(() => expect(screenText()).toContain('Hotel Nacional'), 3000);
    expect(screenText()).toMatch(/(0?8|20):40/);
    expect(screenText()).not.toMatch(/0?1:40/);
  });

  it('a ride for now says no hour', async () => {
    await renderScreen(IncomingRideCard, { ...props, ride: { ...RIDE, scheduled_at: null, is_scheduled: false } as Ride });
    await waitFor(() => expect(screenText()).toContain('Hotel Nacional'), 3000);
    expect(screenText()).not.toMatch(/:40/);
  });
});
