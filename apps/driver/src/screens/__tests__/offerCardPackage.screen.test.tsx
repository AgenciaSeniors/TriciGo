// ============================================================
// The offer card shows the package of a delivery (TG-9 point 10).
//
// IncomingRideCard asks for the package only when the offer is a delivery,
// and a passenger ride shows nothing new and asks nothing.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import type { Ride } from '@tricigo/types';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { IncomingRideCard } from '@/components/IncomingRideCard';

let backend: FakeSupabase;

const BASE = {
  id: 'e1000000-0000-0000-0000-000000000001',
  customer_id: 'c1000000-0000-0000-0000-000000000001',
  driver_id: null,
  service_type: 'moto_standard',
  status: 'searching',
  payment_method: 'cash',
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

function rpcCalls() {
  return backend.requests.filter((r) => r.path === '/rest/v1/rpc/get_offer_package');
}

beforeEach(() => {
  backend = installFakeSupabase();
  // The last handler added wins, so the catch-all goes first.
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/get_offer_package', () => json([{
    package_description: 'Caja de libros', package_category: 'paquete_pequeno', estimated_weight_kg: 3.5,
    package_length_cm: null, package_width_cm: null, package_height_cm: null, client_accompanies: false,
  }]));
});

const props = { onAccept: () => {}, driverCustomRateCup: null, serviceConfig: null };

describe('the offer card and the package', () => {
  it('a delivery shows its package', async () => {
    await renderScreen(IncomingRideCard, { ...props, ride: { ...BASE, ride_mode: 'cargo' } as Ride });
    await waitFor(() => expect(screenText()).toContain('Caja de libros'), 3000);
    expect(rpcCalls()).toHaveLength(1);
  });

  it('a passenger ride asks for nothing and shows no package', async () => {
    await renderScreen(IncomingRideCard, { ...props, ride: { ...BASE, ride_mode: 'passenger' } as Ride });
    await waitFor(() => expect(screenText()).toContain('Hotel Nacional'), 3000);
    expect(rpcCalls()).toHaveLength(0);
    expect(screenText()).not.toContain('Caja de libros');
  });
});
