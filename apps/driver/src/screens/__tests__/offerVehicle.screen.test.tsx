// ============================================================
// The offer card shows the picture of the vehicle of the ride (TG-96 point 20).
//
// The triciclo was drawn with a bicycle icon and the moto with a lightning bolt.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import type { Ride } from '@tricigo/types';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { IncomingRideCard } from '@/components/IncomingRideCard';

const offer = (service_type: string) => ({
  id: 'e1000000-0000-0000-0000-000000000001',
  customer_id: 'c1000000-0000-0000-0000-000000000001',
  service_type,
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
  offer_expires_at: new Date(Date.now() + 60_000).toISOString(),
}) as unknown as Ride;

async function card(service: string) {
  await renderScreen(IncomingRideCard, { onAccept: () => {}, driverCustomRateCup: null, serviceConfig: null, ride: offer(service) });
  await waitFor(() => expect(screenText()).toContain('Hotel Nacional'), 3000);
}
const pictures = () => document.body.innerHTML.match(/vehicles\/selection\/(\w+)/g) ?? [];
const icons = () => [...document.querySelectorAll('[data-icon]')].map((el) => el.getAttribute('data-icon') ?? '');

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('the vehicle on the offer card', () => {
  it.each([
    ['triciclo_basico', 'triciclo'],
    ['triciclo_cargo', 'triciclo'],
    ['moto_standard', 'moto'],
    ['auto_standard', 'auto'],
    ['auto_confort', 'confort'],
    ['mensajeria', 'mensajeria'],
    ['bicicleta_envio', 'bicicleta'],
  ])('%s shows the picture of a %s, with its name', async (service, vehicle) => {
    await card(service);
    expect(pictures()).not.toHaveLength(0);
    expect(new Set(pictures())).toEqual(new Set([`vehicles/selection/${vehicle}`]));
    expect(document.querySelectorAll(`[aria-label="${tr(`home.offer_vehicle_${vehicle}`, { ns: 'driver' })}"]`)).toHaveLength(1);
    expect(icons().filter((icon) => icon.includes('bicycle'))).toEqual([]);
  });

  it('a service this version does not know shows no vehicle, never another one', async () => {
    await card('patineta_envio');
    expect(pictures()).toEqual([]);
  });
});
