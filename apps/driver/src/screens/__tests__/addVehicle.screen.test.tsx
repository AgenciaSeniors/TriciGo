// ============================================================
// "Agregar vehículo" (00740, TG-6): an approved driver adds a vehicle, which
// waits for its own review.
//
// The plate is written as on the circulación: a filler like P123456 (the
// example the old form showed, and drivers copied) is refused before saving.
// A moto or a triciclo can go without a plate, and then the registration
// document is the circulación or the purchase invoice. If a document fails to
// upload, the vehicle stays registered and the next "Enviar a revisión"
// uploads only what is missing.
// ============================================================

import type { DriverProfile, Vehicle } from '@tricigo/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { driverService } from '@tricigo/api';
import { getButton, press, renderScreen, screenText, typeInto, getField, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

import AddVehicleScreen from '../../../app/profile/add-vehicle';
import { useDriverStore } from '@/stores/driver.store';

const DRIVER_ID = '00000000-0000-4000-8000-0000000000d1';
const NEW_VEHICLE_ID = '00000000-0000-4000-8000-0000000000b9';
const driver = (key: string, opts: Record<string, unknown> = {}) => tr(key, { ns: 'driver', ...opts });

let backend: FakeSupabase;

beforeEach(() => {
  vi.mocked(Alert.alert).mockClear();
  vi.restoreAllMocks();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  useDriverStore.setState({ profile: { id: DRIVER_ID, status: 'approved' } as DriverProfile, isOnline: false });
});

function byRole(role: 'radio' | 'checkbox', name: string): HTMLElement {
  const el = document.body.querySelector<HTMLElement>(`[role="${role}"][aria-label="${name}"]`);
  if (!el) throw new Error(`No ${role} named ${name}. Screen text: «${screenText()}»`);
  return el;
}

async function fillVehicle(type: 'Moto' | 'Auto', plate: string | null) {
  await press(byRole('radio', type));
  await typeInto(getField(driver('onboarding.vehicle_make')), 'Suzuki');
  await typeInto(getField(driver('onboarding.vehicle_model')), 'GN 125');
  await typeInto(getField(driver('onboarding.vehicle_year')), '2015');
  await typeInto(getField(driver('onboarding.vehicle_color')), 'Rojo');
  if (plate !== null) await typeInto(getField(driver('onboarding.plate_number')), plate);
}

/** Attach a photo to a document row, from the gallery, as the driver would. */
async function attachPhoto(label: string, uri: string) {
  vi.mocked(Alert.alert).mockClear();
  await press(getButton(label));
  const buttons = vi.mocked(Alert.alert).mock.calls[0]![2]!;
  vi.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri, mimeType: 'image/jpeg', width: 100, height: 100 }],
  } as unknown as Awaited<ReturnType<typeof ImagePicker.launchImageLibraryAsync>>);
  buttons.find((b) => b.text === driver('onboarding.pick_from_gallery'))!.onPress!();
  await waitFor(() => expect(document.body.querySelector(`img[src="${uri}"], [style*="${uri}"]`)).not.toBeNull());
}

const vehicleInserts = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/vehicles'));

describe('Agregar vehículo', () => {
  it('refuses a filler plate before saving, and says how to write it', async () => {
    await renderScreen(AddVehicleScreen);
    await fillVehicle('Moto', 'P123456');

    await press(getButton(driver('vehicles.submit')));

    expect(screenText()).toContain(driver('onboarding.error_plate_invalid'));
    // A moto can go without a plate: the error says where.
    expect(screenText()).toContain(driver('vehicles.plate_no_plate_hint'));
    expect(vehicleInserts()).toHaveLength(0);
  });

  it('without a plate the field goes away and the registration document can be the invoice', async () => {
    await renderScreen(AddVehicleScreen);
    await press(byRole('radio', 'Moto'));
    expect(screenText()).toContain(driver('vehicles.doc_registration'));

    await press(byRole('checkbox', driver('vehicles.no_plate_checkbox')));

    expect(() => getField(driver('onboarding.plate_number'))).toThrow();
    expect(screenText()).toContain(driver('vehicles.doc_registration_no_plate'));
  });

  it('an auto has no "no plate" box', async () => {
    await renderScreen(AddVehicleScreen);
    await press(byRole('radio', 'Auto'));

    expect(document.body.querySelector('[role="checkbox"]')).toBeNull();
    expect(getField(driver('onboarding.plate_number'))).toBeTruthy();
  });

  it('asks for the vehicle photo and the registration, not the operating license', async () => {
    await renderScreen(AddVehicleScreen);
    await fillVehicle('Moto', 'M481516');

    await press(getButton(driver('vehicles.submit')));

    expect(screenText()).toContain(driver('vehicles.docs_required'));
    expect(vehicleInserts()).toHaveLength(0);
  });

  it('keeps the vehicle when a document fails, and the retry uploads only what is missing', async () => {
    const register = vi
      .spyOn(driverService, 'registerVehicle')
      .mockResolvedValue({ id: NEW_VEHICLE_ID } as Vehicle);
    const upload = vi
      .spyOn(driverService, 'uploadDocument')
      .mockResolvedValueOnce({ id: 'doc-1' } as never)
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce({ id: 'doc-2' } as never);

    await renderScreen(AddVehicleScreen);
    await fillVehicle('Moto', null);
    await press(byRole('checkbox', driver('vehicles.no_plate_checkbox')));
    await attachPhoto(driver('vehicles.doc_photo'), 'file:///photo.jpg');
    await attachPhoto(driver('vehicles.doc_registration_no_plate'), 'file:///invoice.jpg');

    vi.mocked(Alert.alert).mockClear();
    await press(getButton(driver('vehicles.submit')));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0]![0]).toMatchObject({
      driver_id: DRIVER_ID,
      type: 'moto',
      plate_number: 'Sin chapa',
      has_plate: false,
      is_active: false,
    });
    expect(vi.mocked(Alert.alert).mock.calls[0]![1]).toBe(
      driver('vehicles.upload_failed', { doc: driver('vehicles.doc_registration_no_plate') }),
    );

    vi.mocked(Alert.alert).mockClear();
    await press(getButton(driver('vehicles.submit')));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    // Registered once; the photo uploaded once; the invoice twice (failed, then uploaded).
    expect(register).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls.map((c) => [c[1], c[5]])).toEqual([
      ['vehicle_photo', NEW_VEHICLE_ID],
      ['vehicle_registration', NEW_VEHICLE_ID],
      ['vehicle_registration', NEW_VEHICLE_ID],
    ]);
    const [, message, buttons] = vi.mocked(Alert.alert).mock.calls[0]!;
    expect(message).toBe(driver('vehicles.submitted'));
    buttons!.find((b) => b.text === 'OK')!.onPress!();
    expect(router.back).toHaveBeenCalled();
  });
});
