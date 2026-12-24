// TG-89: support changes a ride to a vehicle that may not use the bay tunnel. The price is another
// one, and the panel says why, as the rider's app does.
import { beforeEach, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, selectOption, waitFor } from '@tricigo/screen-test/dom';
import { rideService } from '@tricigo/api';

import { AssistServiceChange } from '@/components/support/AssistServiceChange';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const RIDE = {
  id: '33333333-3333-4333-8333-333333333333', customer_id: '11111111-1111-4111-8111-111111111111', service_type: 'auto_standard',
  ride_mode: 'passenger', is_corporate: false, has_waypoints: false, shared_ride: false, passenger_count: 1, estimated_fare_cup: 4000,
  pickup_lat: 23.1375, pickup_lng: -82.35873, dropoff_lat: 23.15072, dropoff_lng: -82.35621,
};
const CONFIGS = [{ slug: 'triciclo_basico', name_es: 'Triciclo', is_active: true, max_passengers: 4 }];
const Panel = () => (
  <AdminToastProvider>
    <AssistServiceChange ride={RIDE as never} configs={CONFIGS as never} proposalLine={null} onChanged={() => {}} />
  </AdminToastProvider>
);
let vehicleRoute: { status: 'avoided' | 'unavoidable'; place: string } | undefined;

beforeEach(() => {
  vi.spyOn(rideService, 'getLocalFareEstimate').mockImplementation((async () => ({
    estimated_fare_cup: 12081, estimated_distance_m: 19412, ...(vehicleRoute ? { vehicle_route: vehicleRoute } : {}),
  })) as never);
});

it.each([
  ['avoided', 'da la vuelta y mide 19.4 km'],
  ['unavoidable', 'El precio es el de la ruta de un auto.'],
  [null, null],
] as const)('a quote whose route is %s says %s', async (status, text) => {
  vehicleRoute = status ? { status, place: 'Túnel de la bahía' } : undefined;
  await renderScreen(Panel);
  await selectOption(document.querySelector('select')!, 'triciclo_basico');
  await press(getButton('Calcular precio'));
  await waitFor(() => expect(screenText()).toContain('12,081'));
  if (text) expect(screenText()).toContain(text);
  expect(screenText().includes('Túnel de la bahía')).toBe(text !== null);
});
