// ============================================================
// "Mis vehículos" (00745, TG-6): a driver keeps up to three vehicles and
// chooses the one he works with.
//
// The screen shows the vehicle he works with marked, lets him choose another
// approved one only offline (the server refuses it online, so the button says
// why it is off), asks before deleting one, and hides "Agregar vehículo" at
// three. The list comes from the real driverService through a fake backend.
// ============================================================

import type { DriverProfile, Vehicle } from '@tricigo/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import {
  getButton,
  isDisabled,
  press,
  queryAllButtons,
  renderScreen,
  screenText,
  waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

import VehiclesScreen from '../../../app/profile/vehicles';
import { getWorkVehicle } from '@/services/workVehicle';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';

const DRIVER_ID = '00000000-0000-4000-8000-0000000000d1';

function vehicle(fields: Partial<Vehicle>): Vehicle {
  return {
    id: '00000000-0000-4000-8000-0000000000a1',
    driver_id: DRIVER_ID,
    type: 'moto',
    make: 'Suzuki',
    model: 'GN 125',
    year: 2015,
    color: 'Rojo',
    plate_number: 'M481516',
    capacity: 1,
    accepts_cargo: false,
    max_cargo_weight_kg: null,
    max_cargo_length_cm: null,
    max_cargo_width_cm: null,
    max_cargo_height_cm: null,
    accepted_cargo_categories: [],
    is_active: false,
    photo_url: null,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    review_status: 'approved',
    review_reason: null,
    has_plate: true,
    removed_at: null,
    ...fields,
  };
}

const MOTO = vehicle({ id: '00000000-0000-4000-8000-0000000000a1', is_active: true });
const AUTO = vehicle({
  id: '00000000-0000-4000-8000-0000000000a2',
  type: 'auto',
  make: 'Lada',
  model: '2107',
  plate_number: 'P372819',
  capacity: 4,
});
const TRICICLO = vehicle({
  id: '00000000-0000-4000-8000-0000000000a3',
  type: 'triciclo',
  make: 'Custom',
  model: 'Eléctrico',
  plate_number: 'Sin chapa',
  has_plate: false,
  review_status: 'pending',
});

let backend: FakeSupabase;
let rows: Vehicle[];

function signInAs(status: DriverProfile['status'], isOnline = false) {
  useDriverStore.setState({ profile: { id: DRIVER_ID, status } as DriverProfile, isOnline });
}

beforeEach(() => {
  vi.mocked(Alert.alert).mockClear();
  rows = [MOTO, AUTO];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/vehicles', (req) =>
    restRowsResponse(req, req.path.includes('is_active=eq.true') ? rows.filter((v) => v.is_active) : rows),
  );
  backend.onPath('/rest/v1/rpc/set_current_vehicle', () =>
    json({ vehicle_id: AUTO.id, changed: true, expired_offers: 0 }),
  );
  backend.onPath('/rest/v1/rpc/remove_my_vehicle', () =>
    json({ vehicle_id: AUTO.id, removed: true, was_chosen: false }),
  );
  useDriverRideStore.setState({ activeTrip: null });
  signInAs('approved');
});

const rpcCalls = (name: string) => backend.requests.filter((r) => r.path.startsWith(`/rest/v1/rpc/${name}`));

describe('Mis vehículos', () => {
  it('marks the vehicle he works with and offers to work with another approved one', async () => {
    await renderScreen(VehiclesScreen);
    await waitFor(() => expect(screenText()).toContain('Moto · M481516'));

    expect(screenText()).toContain(tr('vehicles.chosen', { ns: 'driver' }));
    expect(screenText()).toContain('Auto · P372819');
    // Only the other approved vehicle can be chosen.
    const choose = getButton(tr('vehicles.choose', { ns: 'driver' }));
    expect(isDisabled(choose)).toBe(false);

    await press(choose);
    await waitFor(() => expect(rpcCalls('set_current_vehicle')).toHaveLength(1));
    expect(rpcCalls('set_current_vehicle')[0]!.body).toEqual({ p_vehicle_id: AUTO.id });
    // The next accept announces the vehicle chosen now.
    await waitFor(() => expect(getWorkVehicle(DRIVER_ID)).toMatchObject({ id: AUTO.id, is_active: true }));
  });

  it('does not let him change vehicle online, and says why', async () => {
    signInAs('approved', true);
    await renderScreen(VehiclesScreen);
    await waitFor(() => expect(screenText()).toContain('Auto · P372819'));

    const choose = getButton(tr('vehicles.choose', { ns: 'driver' }));
    expect(isDisabled(choose)).toBe(true);
    expect(screenText()).toContain(tr('vehicles.choose_offline_hint', { ns: 'driver' }));
    await press(choose);
    expect(rpcCalls('set_current_vehicle')).toHaveLength(0);
  });

  it('shows "Sin chapa" and the review status of a vehicle in review', async () => {
    rows = [MOTO, AUTO, TRICICLO];
    await renderScreen(VehiclesScreen);
    await waitFor(() => expect(screenText()).toContain('Triciclo · Sin chapa'));

    expect(screenText()).toContain(tr('vehicles.status_pending', { ns: 'driver' }));
    // A vehicle in review cannot be chosen: one button, for the approved auto.
    expect(queryAllButtons(tr('vehicles.choose', { ns: 'driver' }))).toHaveLength(1);
  });

  it("shows why a vehicle was rejected, from the reviewer's note", async () => {
    const REJECTED = vehicle({
      id: '00000000-0000-4000-8000-0000000000a4',
      type: 'auto',
      make: 'Moskvich',
      model: '412',
      plate_number: 'P556677',
      review_status: 'rejected',
    });
    rows = [MOTO, REJECTED];
    backend.onPath('/rest/v1/vehicle_review_notes', (req) =>
      restRowsResponse(req, [{ vehicle_id: REJECTED.id, review_reason: 'La foto no deja ver la chapa' }]),
    );
    await renderScreen(VehiclesScreen);
    await waitFor(() =>
      expect(screenText()).toContain(
        tr('vehicles.status_rejected', { ns: 'driver', reason: 'La foto no deja ver la chapa' }),
      ),
    );
    // The note is read only for the rejected vehicle.
    const noteReads = backend.requests.filter((r) => r.path.startsWith('/rest/v1/vehicle_review_notes'));
    expect(noteReads).toHaveLength(1);
    expect(decodeURIComponent(noteReads[0]!.path)).toContain(`vehicle_id=in.(${REJECTED.id})`);
  });

  it('hides "Agregar vehículo" at three vehicles and says the limit', async () => {
    rows = [MOTO, AUTO, TRICICLO];
    await renderScreen(VehiclesScreen);
    await waitFor(() => expect(screenText()).toContain('Triciclo · Sin chapa'));

    expect(queryAllButtons(tr('vehicles.add', { ns: 'driver' }))).toHaveLength(0);
    expect(screenText()).toContain(tr('vehicles.limit_reached', { ns: 'driver', max: 3 }));
  });

  it('does not offer "Agregar vehículo" to a suspended driver, and says why', async () => {
    // The server refuses it (vehicle_add_while_suspended, T3h of 00745).
    signInAs('suspended');
    await renderScreen(VehiclesScreen);
    await waitFor(() => expect(screenText()).toContain('Auto · P372819'));

    expect(queryAllButtons(tr('vehicles.add', { ns: 'driver' }))).toHaveLength(0);
    expect(screenText()).toContain(tr('vehicles.add_suspended', { ns: 'driver' }));
  });

  it('offers "Agregar vehículo" below three', async () => {
    await renderScreen(VehiclesScreen);
    await waitFor(() => expect(screenText()).toContain('Auto · P372819'));

    await press(getButton(tr('vehicles.add', { ns: 'driver' })));
    expect(router.push).toHaveBeenCalledWith('/profile/add-vehicle');
  });

  it('asks before deleting a vehicle, and deletes it only on "Eliminar"', async () => {
    await renderScreen(VehiclesScreen);
    await waitFor(() => expect(screenText()).toContain('Auto · P372819'));

    const removeButtons = queryAllButtons(tr('vehicles.remove', { ns: 'driver' }));
    expect(removeButtons).toHaveLength(2);
    await press(removeButtons[1]!); // the auto's card
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    const [title, body, buttons] = vi.mocked(Alert.alert).mock.calls[0]!;
    expect(title).toBe(tr('vehicles.remove_title', { ns: 'driver' }));
    expect(body).toBe(tr('vehicles.remove_body', { ns: 'driver' }));
    expect(rpcCalls('remove_my_vehicle')).toHaveLength(0);

    const confirm = buttons!.find((b) => b.style === 'destructive')!;
    await confirm.onPress!();
    await waitFor(() => expect(rpcCalls('remove_my_vehicle')).toHaveLength(1));
    expect(rpcCalls('remove_my_vehicle')[0]!.body).toEqual({ p_vehicle_id: AUTO.id });
  });

  it("does not let him delete the vehicle he works with while online", async () => {
    signInAs('approved', true);
    await renderScreen(VehiclesScreen);
    await waitFor(() => expect(screenText()).toContain('Moto · M481516'));

    const [chosenRemove] = queryAllButtons(tr('vehicles.remove', { ns: 'driver' }));
    expect(isDisabled(chosenRemove!)).toBe(true);
  });

  it("shows the server's reason when the choice is refused", async () => {
    backend.onPath('/rest/v1/rpc/set_current_vehicle', () =>
      json(
        { code: 'P0001', message: 'Ese vehículo todavía no está aprobado.', details: 'vehicle_not_approved', hint: null },
        { status: 400 },
      ),
    );
    await renderScreen(VehiclesScreen);
    await waitFor(() => expect(screenText()).toContain('Auto · P372819'));

    await press(getButton(tr('vehicles.choose', { ns: 'driver' })));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('', 'Ese vehículo todavía no está aprobado.'));
    // Refused: he still works with the one the server has.
    await waitFor(() => expect(getWorkVehicle(DRIVER_ID)?.id).toBe(MOTO.id));
  });

  // On a small phone with large text "Editar" went out of the card by the left (the row ends on the right).
  it('the actions of a vehicle take another line when they do not fit', async () => {
    await renderScreen(VehiclesScreen);
    await waitFor(() => expect(queryAllButtons(tr('vehicles.edit', { ns: 'driver' })).length).toBeGreaterThan(0));
    const row = queryAllButtons(tr('vehicles.edit', { ns: 'driver' }))[0]!.parentElement!;
    expect(getComputedStyle(row).flexWrap).toBe('wrap');
  });

  it('one action at a time: while a choice has no answer, no other vehicle can be chosen, edited or deleted', async () => {
    rows = [MOTO, AUTO, { ...TRICICLO, review_status: 'approved' }];
    let answer!: () => void;
    backend.onPath('/rest/v1/rpc/set_current_vehicle', () => new Promise((resolve) => {
      answer = () => resolve(json({ vehicle_id: AUTO.id, changed: true, expired_offers: 0 }));
    }));
    await renderScreen(VehiclesScreen);
    await waitFor(() => expect(screenText()).toContain('Triciclo · Sin chapa'));

    const chooseLabel = tr('vehicles.choose', { ns: 'driver' });
    const [auto, triciclo] = queryAllButtons(chooseLabel);
    await press(auto!);
    await waitFor(() => expect(rpcCalls('set_current_vehicle')).toHaveLength(1));
    expect(isDisabled(triciclo!)).toBe(true);
    await press(triciclo!);
    for (const key of ['vehicles.edit', 'vehicles.cargo', 'vehicles.remove']) {
      expect(queryAllButtons(tr(key, { ns: 'driver' })).every((b) => isDisabled(b))).toBe(true);
    }

    rows = [{ ...MOTO, is_active: false }, { ...AUTO, is_active: true }, { ...TRICICLO, review_status: 'approved' }];
    answer();
    await waitFor(() => expect(getWorkVehicle(DRIVER_ID)?.id).toBe(AUTO.id));
    expect(rpcCalls('set_current_vehicle')).toHaveLength(1);
    await waitFor(() => expect(queryAllButtons(chooseLabel).some((b) => isDisabled(b))).toBe(false));
  });

  // Last: for a minute after it, no read of the vehicle to announce is kept.
  it('a choice the server made and whose answer got lost shows on the list, and the old one is not announced', async () => {
    backend.onPath('/rest/v1/rpc/set_current_vehicle', () => {
      rows = [{ ...AUTO, is_active: true }, { ...MOTO, is_active: false }];
      throw new TypeError('Network request failed');
    });
    await renderScreen(VehiclesScreen);
    await waitFor(() => expect(screenText()).toContain('Auto · P372819'));

    await press(getButton(tr('vehicles.choose', { ns: 'driver' })));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    const card = () => document.querySelector(`[data-testid="vehicle-card-${AUTO.id}"]`)!;
    await waitFor(() => expect(card().textContent).toContain(tr('vehicles.chosen', { ns: 'driver' })));
    expect(getWorkVehicle(DRIVER_ID)).toBeNull();
  });
});
