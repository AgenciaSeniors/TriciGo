// TG-89: support changes a ride to a vehicle that may not use the bay tunnel. The price is another
// one, and the panel says why, as the rider's app does.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, renderScreen, screenText, selectOption, waitFor } from '@tricigo/screen-test/dom';
import { rideAssistService, rideService } from '@tricigo/api';
import * as api from '@tricigo/api';
import { installFakeSupabase, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.mock('@tricigo/api', async (original) => ({ ...(await original<object>()), isVehicleRoutesOn: vi.fn() }));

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

let quotedM = 19412;
let change: ReturnType<typeof vi.spyOn>;
let backend: FakeSupabase;

beforeEach(() => {
  api.resetVehicleRoutes();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: false }]));
  quotedM = 19412;
  vi.mocked(api.isVehicleRoutesOn).mockReset().mockResolvedValue(false);
  vi.spyOn(rideService, 'getRideById').mockReset().mockResolvedValue({ estimated_distance_m: 3653 } as never);
  change = vi.spyOn(rideAssistService, 'changeServiceType').mockReset().mockResolvedValue(undefined as never);
  vi.spyOn(rideService, 'getLocalFareEstimate').mockImplementation((async () => ({
    estimated_fare_cup: 12081, estimated_distance_m: quotedM, ...(vehicleRoute ? { vehicle_route: vehicleRoute } : {}),
  })) as never);
});

it('reads on opening without calculating, and an off answer adds no quote or distance read', async () => {
  vehicleRoute = undefined;
  await renderScreen(Panel);
  await waitFor(() => expect(backend.requests.filter((r) => r.path.includes('vehicle_routes_enabled'))).toHaveLength(1));
  expect(rideService.getLocalFareEstimate).not.toHaveBeenCalled();
  await selectOption(document.querySelector('select')!, 'triciclo_basico');
  await press(getButton('Calcular precio'));
  await waitFor(() => expect(isDisabled(getButton('Calcular precio'))).toBe(false));
  expect(rideService.getLocalFareEstimate).toHaveBeenCalledTimes(1);
  expect(rideService.getRideById).not.toHaveBeenCalled();
  expect(backend.requests.filter((r) => r.path.includes('vehicle_routes_enabled'))).toHaveLength(1);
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

// Codex on #2076, fifth round: the change keeps the ride's distance and minutes (00628). A car's ride
// offered to tricycles said 3.7 km for 19.4.
describe('the distance the ride keeps', () => {
  const ask = async () => {
    await renderScreen(Panel);
    await selectOption(document.querySelector('select')!, 'triciclo_basico');
    await press(getButton('Calcular precio'));
    await waitFor(() => expect(isDisabled(getButton('Calcular precio'))).toBe(false));
  };
  const buttons = () => ['Proponer al pasajero', /^Aplicar/].map((name) => isDisabled(getButton(name)));
  const WHY = /guarda 3\.7 km y con este vehículo mide 19\.4 km/;

  it('with the switch on, a change to another distance is not proposed nor applied, and says why', async () => {
    vi.mocked(api.isVehicleRoutesOn).mockResolvedValue(true);
    await ask();
    expect(screenText()).toMatch(WHY);
    expect(buttons()).toEqual([true, true]);
    await press(getButton('Proponer al pasajero'));
    expect(change).not.toHaveBeenCalled();
  });

  it('with the switch on, the same trip by another router is proposed', async () => {
    vi.mocked(api.isVehicleRoutesOn).mockResolvedValue(true);
    quotedM = 3900;
    await ask();
    expect(screenText()).not.toMatch(/no se puede proponer/);
    expect(buttons()).toEqual([false, false]);
    await press(getButton('Proponer al pasajero'));
    expect(change).toHaveBeenCalledWith(RIDE.id, 'triciclo_basico', 12081, 'propose');
  });

  it('with the switch on, a ride whose distance cannot be read has no price to propose', async () => {
    vi.mocked(api.isVehicleRoutesOn).mockResolvedValue(true);
    vi.mocked(rideService.getRideById).mockRejectedValue(new Error('down'));
    await ask();
    expect(screenText()).not.toContain('12,081');
  });

  it('with the switch off it is as before, without another read', async () => {
    await ask();
    expect(screenText()).not.toMatch(WHY);
    expect(buttons()).toEqual([false, false]);
    expect(rideService.getRideById).not.toHaveBeenCalled();
  });
});
