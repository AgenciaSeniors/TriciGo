// ============================================================
// The offer card says how many people travel when it is more than one (TG-478).
// The driver found out at the pickup.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import type { Ride } from '@tricigo/types';
import { i18n } from '@tricigo/i18n';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { IncomingRideCard } from '@/components/IncomingRideCard';

const offer = (fields: Partial<Ride>) => ({
  id: 'e1000000-0000-0000-0000-000000000001',
  customer_id: 'c1000000-0000-0000-0000-000000000001',
  service_type: 'triciclo_basico',
  status: 'searching',
  payment_method: 'cash',
  ride_mode: 'passenger',
  passenger_count: 1,
  pickup_location: { latitude: 23.1352, longitude: -82.3597 },
  pickup_address: 'El Capitolio',
  dropoff_location: { latitude: 23.1436, longitude: -82.3828 },
  dropoff_address: 'Hotel Nacional',
  estimated_fare_cup: 2500,
  estimated_distance_m: 3000,
  estimated_duration_s: 600,
  offer_expires_at: new Date(Date.now() + 60_000).toISOString(),
  ...fields,
}) as unknown as Ride;

async function card(fields: Partial<Ride>) {
  await renderScreen(IncomingRideCard, { onAccept: () => {}, driverCustomRateCup: null, serviceConfig: null, ride: offer(fields) });
  await waitFor(() => expect(screenText()).toContain('Hotel Nacional'), 3000);
}

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('how many people travel, on the offer', () => {
  it('three people: it says so, in the language of the app', async () => {
    await card({ passenger_count: 3 });
    expect(screenText()).toContain('3 pasajeros');
    await act(async () => { await i18n.changeLanguage('en'); });
    expect(screenText()).toContain('3 passengers');
    await act(async () => { await i18n.changeLanguage('pt'); });
    expect(screenText()).toContain('3 passageiros');
  });

  it('one person: nothing to say', async () => {
    await card({ passenger_count: 1 });
    expect(screenText()).not.toMatch(/pasajeros?/);
  });

  it('a shared ride says both: who travels and the free seats', async () => {
    await card({ passenger_count: 2, shared_ride: true, shared_ride_seats_occupied: 2 });
    expect(screenText()).toContain('2 pasajeros');
    expect(screenText()).toContain('Comparte · 2 asientos');
  });

  it('a delivery has no passengers', async () => {
    await card({ passenger_count: 3, ride_mode: 'cargo' });
    expect(screenText()).not.toMatch(/pasajeros?/);
  });
});
