// ============================================================
// The package and the recipient of a delivery come back after a failed read (TG-107).
//
// Cross-review of #1505 (R2): useRideDeliveryDetails read once per ride. A first read lost
// to the network left the package and the recipient out of the searching card and the active
// ride for the whole trip. The hook now tries again every few seconds while the screen is up.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { Text } from 'react-native';
import { advance, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, emptyRestResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { DELIVERY_DETAILS_RETRY_MS, useRideDeliveryDetails } from '@/hooks/useRideDeliveryDetails';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer' } as const;
const RIDE_ID = '44444444-4444-4444-8444-444444444444';

function Probe({ rideMode }: { rideMode: string }) {
  const details = useRideDeliveryDetails({ id: RIDE_ID, ride_mode: rideMode });
  return createElement(Text, null, details ? `Paquete: ${details.package_description}` : 'sin datos');
}

let backend: FakeSupabase;
let calls = 0;

beforeEach(async () => {
  calls = 0;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  await backend.signIn(RIDER);
  vi.useFakeTimers();
});

describe('useRideDeliveryDetails', () => {
  it('reads again after a failed read, and shows the package once it answers', async () => {
    backend.onPath('/rest/v1/rpc/get_delivery_details_for_ride', () => {
      calls++;
      return calls === 1
        ? json({ message: 'unavailable' }, { status: 503 })
        : json([{ ride_id: RIDE_ID, package_description: 'Un sobre con papeles', recipient_name: 'Ana Pérez' }]);
    });
    await renderScreen(() => createElement(Probe, { rideMode: 'cargo' }));
    expect(screenText()).toContain('sin datos');

    await advance(DELIVERY_DETAILS_RETRY_MS + 100);
    expect(screenText()).toContain('Paquete: Un sobre con papeles');
    expect(calls).toBe(2);
  }, 20_000);

  it('does not read anything for a passenger ride', async () => {
    backend.onPath('/rest/v1/rpc/get_delivery_details_for_ride', () => { calls++; return json([]); });
    await renderScreen(() => createElement(Probe, { rideMode: 'passenger' }));
    await advance(DELIVERY_DETAILS_RETRY_MS * 2);
    expect(calls).toBe(0);
  }, 20_000);
});
