// ============================================================
// Driver home: "Viajes y mensajería" / "Solo mensajería" (TG-4).
//
// The switch shows what the server has, never the tap. A driver whose vehicle
// does not accept cargo is told how to turn deliveries on, and a bicycle has
// nothing to choose.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Text } from 'react-native';
import Toast from 'react-native-toast-message';
import { getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { cubanLight } from '@tricigo/theme';
import type { DriverProfile, Ride } from '@tricigo/types';
import { DeliveryModeSwitch } from '@/components/DeliveryModeSwitch';
import { deliveryModeOf, useDeliveryMode } from '@/hooks/useDeliveryMode';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';

const DRIVER_ID = '33333333-3333-4333-8333-333333333333';
const d = (key: string) => tr(key, { ns: 'driver' });

let backend: FakeSupabase;
let vehicle: { id: string; driver_id: string; type: string; accepts_cargo: boolean; is_active: boolean };

function Home() {
  const { mode, saving, setDeliveriesOnly } = useDeliveryMode();
  return mode ? (
    <DeliveryModeSwitch mode={mode} saving={saving} palette={cubanLight} onChange={setDeliveriesOnly} onOpenCargoSettings={vi.fn()} />
  ) : (
    <Text>no mode</Text>
  );
}

const cargoOnly = () => useDriverStore.getState().profile?.cargo_only;

beforeEach(() => {
  backend = installFakeSupabase();
  vehicle = { id: 'v1', driver_id: DRIVER_ID, type: 'moto', accepts_cargo: true, is_active: true };
  backend.onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [vehicle]));
  useDriverStore.getState().setProfile({ id: DRIVER_ID, cargo_only: false } as DriverProfile);
  useDriverRideStore.setState(useDriverRideStore.getInitialState());
});

describe('deliveryModeOf', () => {
  it('names the three choices and the bicycle', () => {
    expect(deliveryModeOf(false, { type: 'moto', accepts_cargo: false })).toBe('rides');
    expect(deliveryModeOf(false, { type: 'auto', accepts_cargo: true })).toBe('both');
    expect(deliveryModeOf(true, { type: 'triciclo', accepts_cargo: true })).toBe('deliveries');
    expect(deliveryModeOf(true, { type: 'bicicleta', accepts_cargo: true })).toBe('bicycle');
  });

  it('says nothing before the migration or without a vehicle', () => {
    expect(deliveryModeOf(undefined, { type: 'moto', accepts_cargo: true })).toBeNull();
    expect(deliveryModeOf(false, null)).toBeNull();
  });
});

describe('driver home: rides or deliveries', () => {
  it('turns "Solo mensajería" on when the server confirms, and drops only the passenger offers', async () => {
    const calls: unknown[] = [];
    backend.onPath('/rest/v1/rpc/set_my_cargo_only', (req) => {
      calls.push(req.body);
      return json({ success: true, cargo_only: true, withdrawn: 1 });
    });
    useDriverRideStore.setState({
      incomingRequests: [
        { id: 'ride', ride_mode: 'passenger', service_type: 'moto_standard' },
        { id: 'package', ride_mode: 'cargo', service_type: 'moto_standard' },
        // As the server decides (00781): a mensajería order stays, a triciclo_cargo ride goes.
        { id: 'mensajeria', ride_mode: 'passenger', service_type: 'mensajeria' },
        { id: 'tricargo', ride_mode: 'passenger', service_type: 'triciclo_cargo' },
      ] as unknown as ReturnType<typeof useDriverRideStore.getState>['incomingRequests'],
    });
    await renderScreen(Home);
    await waitFor(() => expect(screenText()).toContain(d('home.delivery_mode_only')));
    expect(screenText()).not.toContain(d('home.delivery_mode_active'));

    await press(getByText(d('home.delivery_mode_only')));

    await waitFor(() => expect(screenText()).toContain(d('home.delivery_mode_active')));
    expect(calls).toEqual([{ p_on: true }]);
    expect(useDriverRideStore.getState().incomingRequests.map((r: Pick<Ride, 'id'>) => r.id)).toEqual(['package', 'mensajeria']);
  });

  it('stays as it was and says why when the server refuses', async () => {
    const toast = vi.spyOn(Toast, 'show');
    backend.onPath('/rest/v1/rpc/set_my_cargo_only', () => json({ error: 'cargo_only_requires_cargo' }));
    await renderScreen(Home);
    await waitFor(() => expect(screenText()).toContain(d('home.delivery_mode_only')));

    await press(getByText(d('home.delivery_mode_only')));

    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast.mock.calls[0]![0]).toMatchObject({ type: 'error', text2: d('home.delivery_mode_needs_cargo') });
    expect(cargoOnly()).toBe(false);
    expect(screenText()).not.toContain(d('home.delivery_mode_active'));
  });

  it('stays as it was without a connection', async () => {
    const toast = vi.spyOn(Toast, 'show');
    backend.onPath('/rest/v1/rpc/set_my_cargo_only', () => {
      throw new TypeError('Network request failed');
    });
    await renderScreen(Home);
    await waitFor(() => expect(screenText()).toContain(d('home.delivery_mode_only')));
    await press(getByText(d('home.delivery_mode_only')));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(cargoOnly()).toBe(false);
  });

  it('gives a bicycle nothing to choose', async () => {
    vehicle.type = 'bicicleta';
    useDriverStore.getState().setProfile({ id: DRIVER_ID, cargo_only: true } as DriverProfile);
    await renderScreen(Home);
    await waitFor(() => expect(screenText()).toContain(d('home.delivery_mode_active')));
    expect(screenText()).not.toContain(d('home.delivery_mode_both'));
  });

  it('tells a driver without cargo how to turn deliveries on', async () => {
    vehicle.accepts_cargo = false;
    await renderScreen(Home);
    await waitFor(() => expect(screenText()).toContain(d('home.delivery_mode_rides_only')));
    expect(screenText()).not.toContain(d('home.delivery_mode_only'));
  });

  it('shows nothing until the server has the mode', async () => {
    useDriverStore.getState().setProfile({ id: DRIVER_ID } as DriverProfile);
    await renderScreen(Home);
    expect(screenText()).toContain('no mode');
  });
});
