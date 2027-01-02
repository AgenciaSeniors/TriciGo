// ============================================================
// "Editar vehículo" with several vehicles (00745, TG-6).
//
// "Mis vehículos" opens the form with ?vehicleId=, so it edits that vehicle and
// not the one the driver works with. A vehicle without a plate opens with the
// "no plate" box ticked. A new type or plate sends the vehicle back to review,
// and the server refuses it for the vehicle he works with while he is online:
// the screen says so before uploading three photos for nothing.
// ============================================================

import type { DriverProfile, Vehicle } from '@tricigo/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { driverService } from '@tricigo/api';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

import EditVehicleScreen from '../../../app/profile/edit-vehicle';
import { getWorkVehicle } from '@/services/workVehicle';
import { plateErrorText } from '@/components/vehicle/PlateField';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';

// The compression of one photo can be held (a photo still being compressed when the driver saves).
const compression = vi.hoisted(() => ({ hold: null as null | { uri: string; promise: Promise<void> } }));
vi.mock('@/lib/compressDocument', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/compressDocument')>();
  return {
    ...real,
    compressDocument: async (uri: string, mime: string) => {
      if (compression.hold?.uri === uri) await compression.hold.promise;
      return real.compressDocument(uri, mime);
    },
  };
});
// The photo Android hands back after it killed the app with the picker open (cameraRecovery), as
// the real module does it (the flow, and the screen's own match), and a read that can be held.
const recovery = vi.hoisted(() => ({
  pending: null as null | { flow: string; meta: Record<string, string>; uri: string },
  hold: null as null | Promise<void>,
  launches: [] as { flow: string; meta?: Record<string, string> }[],
}));
vi.mock('@/lib/cameraRecovery', () => ({
  launchPickerWithRecovery: async (flow: string, meta: Record<string, string> | undefined, launch: () => Promise<unknown>) => {
    recovery.launches.push({ flow, meta });
    return launch();
  },
  consumeRecoveredPickerAsset: async (flow: string, matches?: (meta: Record<string, string>) => boolean) => {
    if (recovery.hold) await recovery.hold;
    const p = recovery.pending;
    if (!p || p.flow !== flow || (matches && !matches(p.meta))) return null;
    recovery.pending = null;
    return { asset: { uri: p.uri, mimeType: 'image/jpeg', width: 100, height: 100 }, meta: p.meta };
  },
  restoreRecoveredPickerAsset: (flow: string, rec: { asset: { uri: string }; meta: Record<string, string> }) => {
    if (!recovery.pending) recovery.pending = { flow, meta: rec.meta, uri: rec.asset.uri };
  },
}));
function holdRecovery(): () => void {
  let release!: () => void;
  recovery.hold = new Promise<void>((resolve) => { release = resolve; });
  return release;
}
function holdCompression(uri: string): () => void {
  let release!: () => void;
  compression.hold = { uri, promise: new Promise<void>((resolve) => { release = resolve; }) };
  return release;
}

const DRIVER_ID = '00000000-0000-4000-8000-0000000000d1';
const driver = (key: string, opts: Record<string, unknown> = {}) => tr(key, { ns: 'driver', ...opts });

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
    is_active: true,
    photo_url: null,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    review_status: 'approved',
    has_plate: true,
    removed_at: null,
    ...fields,
  };
}

const MOTO = vehicle({});
const AUTO = vehicle({ id: '00000000-0000-4000-8000-0000000000a2', type: 'auto', make: 'Lada', plate_number: 'P372819', capacity: 4, is_active: false });
const TRICICLO = vehicle({ id: '00000000-0000-4000-8000-0000000000a3', type: 'triciclo', plate_number: 'Sin chapa', has_plate: false, is_active: false, capacity: 3 });

beforeEach(() => {
  vi.mocked(Alert.alert).mockClear();
  vi.restoreAllMocks();
  compression.hold = null;
  recovery.pending = null;
  recovery.hold = null;
  recovery.launches = [];
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/vehicles', (req) =>
    restRowsResponse(req, req.path.includes('is_active=eq.true') ? [MOTO] : [MOTO, AUTO, TRICICLO]),
  );
  useDriverRideStore.setState({ activeTrip: null });
  useDriverStore.setState({ profile: { id: DRIVER_ID, status: 'approved' } as DriverProfile, isOnline: false });
  setSearchParams({});
});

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

/** Choose a photo for a row and do not wait for it to show (its compression may be held). */
async function startPhoto(label: string, uri: string) {
  vi.mocked(Alert.alert).mockClear();
  await press(getButton(label));
  const buttons = vi.mocked(Alert.alert).mock.calls[0]![2]!;
  vi.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri, mimeType: 'image/jpeg', width: 100, height: 100 }],
  } as unknown as Awaited<ReturnType<typeof ImagePicker.launchImageLibraryAsync>>);
  buttons.find((b) => b.text === driver('onboarding.pick_from_gallery'))!.onPress!();
}

describe('Editar vehículo', () => {
  it('edits the vehicle chosen in "Mis vehículos", not the one he works with', async () => {
    setSearchParams({ vehicleId: AUTO.id });
    await renderScreen(EditVehicleScreen);

    await waitFor(() => expect(getField(driver('onboarding.plate_number')).value).toBe('P372819'));
    expect(getField(driver('onboarding.vehicle_make')).value).toBe('Lada');
  });

  it('without a parameter, edits the vehicle he works with', async () => {
    await renderScreen(EditVehicleScreen);

    await waitFor(() => expect(getField(driver('onboarding.plate_number')).value).toBe('M481516'));
  });

  it('opens a vehicle without a plate with the box ticked and no plate field', async () => {
    setSearchParams({ vehicleId: TRICICLO.id });
    await renderScreen(EditVehicleScreen);

    await waitFor(() => expect(screenText()).toContain(driver('vehicles.no_plate_checkbox')));
    // The box is ticked: the plate field is hidden.
    expect(() => getField(driver('onboarding.plate_number'))).toThrow();
    expect(screenText()).toContain(driver('vehicles.doc_registration_no_plate'));
  });

  it('a new plate on the vehicle he works with, online: says to go offline and uploads nothing', async () => {
    useDriverStore.setState({ isOnline: true });
    const upload = vi.spyOn(driverService, 'uploadDocument');
    const update = vi.spyOn(driverService, 'updateVehicle');
    await renderScreen(EditVehicleScreen);
    await waitFor(() => expect(getField(driver('onboarding.plate_number')).value).toBe('M481516'));

    await typeInto(getField(driver('onboarding.plate_number')), 'M623904');
    await attachPhoto(driver('profile.vehicle_photo_label'), 'file:///a.jpg');
    await attachPhoto(driver('profile.plate_photo'), 'file:///b.jpg');
    await attachPhoto(driver('profile.license_photo'), 'file:///c.jpg');
    vi.mocked(Alert.alert).mockClear();

    await press(getButton(driver('profile.cargo_save')));

    expect(Alert.alert).toHaveBeenCalledWith('', driver('vehicles.change_offline_hint'));
    expect(upload).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  // The server refuses a new type or plate to a suspended driver (vehicle_change_while_suspended),
  // with or without a trip: the screen says so before uploading the photos.
  for (const [when, trip] of [['on a trip', { status: 'in_progress' }], ['offline, without a trip', null]] as const) {
    it(`a suspended driver cannot change the plate ${when}: says why and uploads nothing`, async () => {
      useDriverStore.setState({ profile: { id: DRIVER_ID, status: 'suspended' } as DriverProfile, isOnline: false });
      useDriverRideStore.setState({ activeTrip: trip as never });
      const upload = vi.spyOn(driverService, 'uploadDocument');
      const update = vi.spyOn(driverService, 'updateVehicle');
      await renderScreen(EditVehicleScreen);
      await waitFor(() => expect(getField(driver('onboarding.plate_number')).value).toBe('M481516'));

      await typeInto(getField(driver('onboarding.plate_number')), 'M623904');
      await attachPhoto(driver('profile.vehicle_photo_label'), 'file:///a.jpg');
      await attachPhoto(driver('profile.plate_photo'), 'file:///b.jpg');
      await attachPhoto(driver('profile.license_photo'), 'file:///c.jpg');
      vi.mocked(Alert.alert).mockClear();

      await press(getButton(driver('profile.cargo_save')));

      expect(Alert.alert).toHaveBeenCalledWith('', driver('vehicles.change_suspended'));
      expect(upload).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    });
  }

  it('uploads a photo changed while the one before was uploading, before saving', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let calls = 0;
    const upload = vi.spyOn(driverService, 'uploadDocument').mockImplementation(async () => {
      calls += 1;
      if (calls === 1) await held;
      return {} as never;
    });
    const update = vi.spyOn(driverService, 'updateVehicle').mockResolvedValue({ ...MOTO, color: 'Azul' });
    await renderScreen(EditVehicleScreen);
    await waitFor(() => expect(getField(driver('onboarding.vehicle_color')).value).toBe('Rojo'));
    await typeInto(getField(driver('onboarding.vehicle_color')), 'Azul');
    await attachPhoto(driver('profile.vehicle_photo_label'), 'file:///old.jpg');
    await attachPhoto(driver('profile.plate_photo'), 'file:///b.jpg');
    await attachPhoto(driver('profile.license_photo'), 'file:///c.jpg');

    await press(getButton(driver('profile.cargo_save')));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    // The vehicle photo is still uploading: the driver picks another one.
    await attachPhoto(driver('profile.vehicle_photo_label'), 'file:///new.jpg');
    release();
    await waitFor(() => expect(update).toHaveBeenCalled());

    const photos = upload.mock.calls.filter((c) => c[1] === 'vehicle_photo');
    expect(photos.map((c) => c[2])).toEqual(['file:///old.jpg', 'file:///new.jpg']);
    // Every upload, the new photo's included, happened before the vehicle was saved.
    const lastUpload = Math.max(...upload.mock.invocationCallOrder);
    expect(lastUpload).toBeLessThan(update.mock.invocationCallOrder[0]!);
    expect(upload).toHaveBeenCalledTimes(4);
  });

  it("does not put another vehicle's recovered photo in this form, and marks its own launches with it", async () => {
    // Android killed the app while the camera was open for the moto's photo; he opens the auto first.
    recovery.pending = { flow: 'edit-vehicle-photo', meta: { index: '0', target: MOTO.id }, uri: 'file:///moto.jpg' };
    setSearchParams({ vehicleId: AUTO.id });
    await renderScreen(EditVehicleScreen);
    await waitFor(() => expect(getField(driver('onboarding.plate_number')).value).toBe('P372819'));
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(document.body.querySelector('img[src="file:///moto.jpg"], [style*="moto.jpg"]')).toBeNull();
    expect(recovery.pending).not.toBeNull();
    await attachPhoto(driver('profile.vehicle_photo_label'), 'file:///auto.jpg');
    expect(recovery.launches.at(-1)).toEqual({ flow: 'edit-vehicle-photo', meta: { index: '0', target: AUTO.id } });
  });

  it('puts the recovered photo back in the form of the vehicle it was taken for', async () => {
    recovery.pending = { flow: 'edit-vehicle-photo', meta: { index: '0', target: MOTO.id }, uri: 'file:///moto.jpg' };
    await renderScreen(EditVehicleScreen);

    await waitFor(() => expect(document.body.querySelector('img[src="file:///moto.jpg"], [style*="moto.jpg"]')).not.toBeNull());
    expect(recovery.pending).toBeNull();
  });

  it('keeps the recovered photo when its screen goes away during the read, for the next screen of its vehicle', async () => {
    recovery.pending = { flow: 'edit-vehicle-photo', meta: { index: '0', target: MOTO.id }, uri: 'file:///moto.jpg' };
    const release = holdRecovery();
    const photo = () => document.body.querySelector('img[src="file:///moto.jpg"], [style*="moto.jpg"]');
    const first = await renderScreen(EditVehicleScreen);
    await waitFor(() => expect(getField(driver('onboarding.vehicle_color')).value).toBe('Rojo'));
    await first.unmount();
    setSearchParams({ vehicleId: AUTO.id });
    const second = await renderScreen(EditVehicleScreen);
    await waitFor(() => expect(getField(driver('onboarding.plate_number')).value).toBe('P372819'));
    await second.unmount();
    setSearchParams({});
    await renderScreen(EditVehicleScreen);
    await waitFor(() => expect(getField(driver('onboarding.vehicle_color')).value).toBe('Rojo'));

    release();
    await waitFor(() => expect(photo()).not.toBeNull());
    expect(recovery.pending).toBeNull();
  });

  it('keeps the recovered photo when its screen goes away while the photo is compressed', async () => {
    recovery.pending = { flow: 'edit-vehicle-photo', meta: { index: '0', target: MOTO.id }, uri: 'file:///moto.jpg' };
    const release = holdCompression('file:///moto.jpg');
    const photo = () => document.body.querySelector('img[src="file:///moto.jpg"], [style*="moto.jpg"]');
    const first = await renderScreen(EditVehicleScreen);
    await waitFor(() => expect(getField(driver('onboarding.vehicle_color')).value).toBe('Rojo'));
    await waitFor(() => expect(recovery.pending).toBeNull());
    await first.unmount();
    expect(recovery.pending).toEqual({ flow: 'edit-vehicle-photo', meta: { index: '0', target: MOTO.id }, uri: 'file:///moto.jpg' });

    await renderScreen(EditVehicleScreen);
    await waitFor(() => expect(getField(driver('onboarding.vehicle_color')).value).toBe('Rojo'));
    release();
    await waitFor(() => expect(photo()).not.toBeNull());
    expect(recovery.pending).toBeNull();
  });

  it('waits for a photo still being recovered: the vehicle is not saved before it is uploaded', async () => {
    recovery.pending = { flow: 'edit-vehicle-photo', meta: { index: '0', target: MOTO.id }, uri: 'file:///recovered.jpg' };
    const release = holdRecovery();
    const upload = vi.spyOn(driverService, 'uploadDocument').mockResolvedValue({} as never);
    const update = vi.spyOn(driverService, 'updateVehicle').mockResolvedValue({ ...MOTO, color: 'Azul' });
    await renderScreen(EditVehicleScreen);
    await waitFor(() => expect(getField(driver('onboarding.vehicle_color')).value).toBe('Rojo'));
    await typeInto(getField(driver('onboarding.vehicle_color')), 'Azul');
    await attachPhoto(driver('profile.vehicle_photo_label'), 'file:///a.jpg');
    await attachPhoto(driver('profile.plate_photo'), 'file:///b.jpg');
    await attachPhoto(driver('profile.license_photo'), 'file:///c.jpg');

    await press(getButton(driver('profile.cargo_save')));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(3));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(update).not.toHaveBeenCalled();

    release();
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(upload.mock.calls.filter((c) => c[1] === 'vehicle_photo').map((c) => c[2]))
      .toEqual(['file:///a.jpg', 'file:///recovered.jpg']);
    expect(Math.max(...upload.mock.invocationCallOrder)).toBeLessThan(update.mock.invocationCallOrder[0]!);
  });

  it('waits for a photo still being compressed: the vehicle is not saved before it is uploaded', async () => {
    const upload = vi.spyOn(driverService, 'uploadDocument').mockResolvedValue({} as never);
    const update = vi.spyOn(driverService, 'updateVehicle').mockResolvedValue({ ...MOTO, color: 'Azul' });
    await renderScreen(EditVehicleScreen);
    await waitFor(() => expect(getField(driver('onboarding.vehicle_color')).value).toBe('Rojo'));
    await typeInto(getField(driver('onboarding.vehicle_color')), 'Azul');
    await attachPhoto(driver('profile.vehicle_photo_label'), 'file:///old.jpg');
    await attachPhoto(driver('profile.plate_photo'), 'file:///b.jpg');
    await attachPhoto(driver('profile.license_photo'), 'file:///c.jpg');
    // He picks another vehicle photo, whose compression takes a while, and saves at once.
    const release = holdCompression('file:///new.jpg');
    await startPhoto(driver('profile.vehicle_photo_label'), 'file:///new.jpg');

    await press(getButton(driver('profile.cargo_save')));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(3));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(update).not.toHaveBeenCalled();

    release();
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(upload.mock.calls.filter((c) => c[1] === 'vehicle_photo').map((c) => c[2]))
      .toEqual(['file:///old.jpg', 'file:///new.jpg']);
    expect(Math.max(...upload.mock.invocationCallOrder)).toBeLessThan(update.mock.invocationCallOrder[0]!);
  });

  it('a retry uploads only the photos still missing, each with the same document id', async () => {
    const upload = vi.spyOn(driverService, 'uploadDocument')
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValue({} as never);
    const update = vi.spyOn(driverService, 'updateVehicle').mockResolvedValue({ ...MOTO, color: 'Azul' });
    await renderScreen(EditVehicleScreen);
    await waitFor(() => expect(getField(driver('onboarding.vehicle_color')).value).toBe('Rojo'));
    await typeInto(getField(driver('onboarding.vehicle_color')), 'Azul');
    await attachPhoto(driver('profile.vehicle_photo_label'), 'file:///a.jpg');
    await attachPhoto(driver('profile.plate_photo'), 'file:///b.jpg');
    await attachPhoto(driver('profile.license_photo'), 'file:///c.jpg');

    vi.mocked(Alert.alert).mockClear();
    await press(getButton(driver('profile.cargo_save')));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
    expect(update).not.toHaveBeenCalled();
    await press(getButton(driver('profile.cargo_save')));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(2));

    expect(upload.mock.calls.map((c) => c[1])).toEqual([
      'vehicle_photo', 'vehicle_registration', 'vehicle_registration', 'drivers_license',
    ]);
    const ids = upload.mock.calls.map((c) => c[6]);
    expect(ids[1]).toBe(ids[2]);
    expect(new Set(ids).size).toBe(3);
    expect(update).toHaveBeenCalledTimes(1);
    // The next accept announces it as it is now.
    expect(getWorkVehicle(DRIVER_ID)).toMatchObject({ id: MOTO.id, color: 'Azul' });
  });

  describe('an auto approved before 00745 with the old form\'s example plate', () => {
    const LEGACY = vehicle({
      id: '00000000-0000-4000-8000-0000000000a4', type: 'auto', make: 'Lada', plate_number: 'P123456', capacity: 4, is_active: false,
    });
    beforeEach(() => {
      installFakeSupabase().onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [MOTO, LEGACY]));
      setSearchParams({ vehicleId: LEGACY.id });
    });
    async function attachAll() {
      await attachPhoto(driver('profile.vehicle_photo_label'), 'file:///a.jpg');
      await attachPhoto(driver('profile.plate_photo'), 'file:///b.jpg');
      await attachPhoto(driver('profile.license_photo'), 'file:///c.jpg');
      vi.mocked(Alert.alert).mockClear();
    }

    it('saves a new color with the plate as it is, without a review', async () => {
      vi.spyOn(driverService, 'uploadDocument').mockResolvedValue({} as never);
      const update = vi.spyOn(driverService, 'updateVehicle').mockResolvedValue({ ...LEGACY, color: 'Azul' });
      await renderScreen(EditVehicleScreen);
      await waitFor(() => expect(getField(driver('onboarding.plate_number')).value).toBe('P123456'));
      await typeInto(getField(driver('onboarding.vehicle_color')), 'Azul');
      await attachAll();

      await press(getButton(driver('profile.cargo_save')));

      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      expect(update.mock.calls[0]![1]).toMatchObject({ color: 'Azul', plate_number: 'P123456', has_plate: true });
      expect(screenText()).not.toContain(plateErrorText('auto', (k, o) => driver(k, o)));
    });

    it('still refuses an example plate as a new plate, and a new type with it', async () => {
      const update = vi.spyOn(driverService, 'updateVehicle');
      await renderScreen(EditVehicleScreen);
      await waitFor(() => expect(getField(driver('onboarding.plate_number')).value).toBe('P123456'));
      await typeInto(getField(driver('onboarding.plate_number')), 'P000000');
      await attachAll();
      await press(getButton(driver('profile.cargo_save')));
      expect(screenText()).toContain(plateErrorText('auto', (k, o) => driver(k, o)));

      await typeInto(getField(driver('onboarding.plate_number')), 'P123456');
      await press(document.body.querySelector<HTMLElement>('[role="radio"][aria-label="Confort"]')!);
      await press(getButton(driver('profile.cargo_save')));
      expect(screenText()).toContain(plateErrorText('confort', (k, o) => driver(k, o)));
      expect(update).not.toHaveBeenCalled();
    });
  });
});

// TG-4 on TG-6 (00782): a bicycle is edited without plate, year or seats, and needs only its photo.
describe('Editar vehículo: bicicleta', () => {
  const BICI = vehicle({
    id: '00000000-0000-4000-8000-0000000000a4', type: 'bicicleta', make: '', model: '', year: 0, capacity: 0,
    plate_number: 'Sin chapa', has_plate: false, is_active: false, accepts_cargo: true,
  });

  it('saves a bicycle with only its photo, "Sin chapa", year and seats 0', async () => {
    installFakeSupabase().onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [MOTO, BICI]));
    const update = vi.spyOn(driverService, 'updateVehicle').mockResolvedValue({ ...BICI, color: 'Azul' } as Vehicle);
    const upload = vi.spyOn(driverService, 'uploadDocument').mockResolvedValue({ id: 'doc-1' } as never);
    setSearchParams({ vehicleId: BICI.id });
    await renderScreen(EditVehicleScreen);

    await waitFor(() => expect(getField(driver('onboarding.vehicle_color')).value).toBe(BICI.color));
    expect(() => getField(driver('onboarding.plate_number'))).toThrow();
    expect(() => getField(driver('onboarding.vehicle_year'))).toThrow();
    expect(screenText()).not.toContain(driver('profile.license_photo'));

    await typeInto(getField(driver('onboarding.vehicle_color')), 'Azul');
    await attachPhoto(driver('profile.vehicle_photo_label'), 'file:///bici.jpg');
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(driver('profile.cargo_save')));
    await waitFor(() => expect(update).toHaveBeenCalled());

    expect(update.mock.calls[0]![1]).toMatchObject({
      type: 'bicicleta', year: 0, capacity: 0, plate_number: 'Sin chapa', has_plate: false, color: 'Azul',
    });
    expect(upload.mock.calls.map((c) => c[1])).toEqual(['vehicle_photo']);
  });
});

// TG-100: what an approved moto is asked for. Every save wanted the three photos again, also to take the sport mark off.
describe('Editar vehículo: qué se pide a un vehículo aprobado', () => {
  const SPORT = vehicle({ id: '00000000-0000-4000-8000-0000000000a5', sport_status: 'approved' });
  const REJECTED_MARK = vehicle({ id: '00000000-0000-4000-8000-0000000000a6', sport_status: 'rejected', sport_reason: 'No se ve la moto' });
  const REJECTED = vehicle({ id: '00000000-0000-4000-8000-0000000000a7', review_status: 'rejected', is_active: false });
  const sportBox = () => document.querySelector<HTMLElement>(`[role="checkbox"][aria-label="${driver('vehicles.sport_checkbox')}"]`)!;
  const spies = () => ({
    update: vi.spyOn(driverService, 'updateVehicle').mockImplementation(async (_id, fields) => ({ ...MOTO, ...fields }) as Vehicle),
    upload: vi.spyOn(driverService, 'uploadDocument').mockResolvedValue({ id: 'doc-1' } as never),
  });
  async function open(which: Vehicle) {
    installFakeSupabase().onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [which]));
    setSearchParams({ vehicleId: which.id });
    await renderScreen(EditVehicleScreen);
    await waitFor(() => expect(getField(driver('onboarding.vehicle_color')).value).toBe('Rojo'));
    vi.mocked(Alert.alert).mockClear();
  }
  const save = () => press(getButton(driver('profile.cargo_save')));
  const said = () => vi.mocked(Alert.alert).mock.calls.at(-1)!;
  /** What each photo row says under its name: needed, or optional. */
  const rows = () => ['profile.vehicle_photo_label', 'profile.plate_photo', 'profile.license_photo'].map((key) => {
    const text = getButton(driver(key)).textContent!;
    return text.includes(driver('vehicles.doc_optional')) ? 'optional' : text.includes(driver('profile.photo_required')) ? 'needed' : text;
  });

  it('another color needs no photo, and the screen says so', async () => {
    const { update, upload } = spies();
    await open(MOTO);
    expect(screenText()).toContain(driver('vehicles.photos_optional'));
    expect(rows()).toEqual(['optional', 'optional', 'optional']);
    await typeInto(getField(driver('onboarding.vehicle_color')), 'Azul');
    await save();
    await waitFor(() => expect(said()[1]).toBe(driver('profile.vehicle_update_success')));
    expect(update.mock.calls[0]![1]).toMatchObject({ color: 'Azul' });
    expect(upload).not.toHaveBeenCalled();
  });

  it('a photo he adds anyway is uploaded', async () => {
    const { update, upload } = spies();
    await open(MOTO);
    await attachPhoto(driver('profile.plate_photo'), 'file:///b.jpg');
    await save();
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(upload.mock.calls.map((c) => c[1])).toEqual(['vehicle_registration']);
  });

  it.each([['a moto without the mark', MOTO], ['a mark that was not approved', REJECTED_MARK]] as const)('%s: asking for it needs only the photo of the moto, and says that it goes to review', async (_, which) => {
    const { update, upload } = spies();
    await open(which);
    if (which === MOTO) await press(sportBox());
    expect(screenText()).toContain(driver('vehicles.photos_for_sport'));
    expect(rows()).toEqual(['needed', 'optional', 'optional']);
    await save();
    expect(screenText()).toContain(driver('vehicles.sport_photo_required'));
    expect(update).not.toHaveBeenCalled();

    await attachPhoto(driver('profile.vehicle_photo_label'), 'file:///a.jpg');
    await save();
    await waitFor(() => expect(said()[1]).toBe(driver('vehicles.sport_sent')));
    expect(update.mock.calls[0]![1]).toMatchObject({ sport_status: 'pending' });
    expect(upload.mock.calls.map((c) => c[1])).toEqual(['vehicle_photo']);
  });

  it('taking an approved mark off needs no photo, and asks first', async () => {
    const { update, upload } = spies();
    await open(SPORT);
    await press(sportBox());
    await save();
    const [title, body, buttons] = said();
    expect([title, body]).toEqual([driver('vehicles.sport_off_title'), driver('vehicles.sport_off_body')]);
    expect(update).not.toHaveBeenCalled();
    expect(buttons!.map((b) => b.text)).toEqual([tr('cancel'), driver('vehicles.sport_off_ok')]);
    buttons![1]!.onPress!();
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]![1]).toMatchObject({ sport_status: null });
    expect(upload).not.toHaveBeenCalled();
  });

  // Codex, on #2226: the server sends the mark back (00856), and the screen only said "Vehículo actualizado.".
  it.each([['another model', false], ['a new photo of the moto', true]] as const)('an approved mark sent back by %s: it says so', async (_, photo) => {
    const { update } = spies();
    update.mockImplementation(async (_id, fields) => ({ ...SPORT, ...fields, sport_status: 'pending' }) as Vehicle);
    await open(SPORT);
    if (photo) await attachPhoto(driver('profile.vehicle_photo_label'), 'file:///a.jpg');
    else await typeInto(getField(driver('onboarding.vehicle_model')), 'R3');
    await save();
    await waitFor(() => expect(said()[1]).toBe(driver('vehicles.sport_sent')));
  });

  it('a mark already in review says nothing new about it', async () => {
    const { update } = spies();
    const inReview = vehicle({ id: '00000000-0000-4000-8000-0000000000a8', sport_status: 'pending' });
    update.mockImplementation(async (_id, fields) => ({ ...inReview, ...fields, sport_status: 'pending' }) as Vehicle);
    await open(inReview);
    await typeInto(getField(driver('onboarding.vehicle_color')), 'Azul');
    await save();
    await waitFor(() => expect(said()[1]).toBe(driver('profile.vehicle_update_success')));
  });

  it('an approved mark that stays is not asked about', async () => {
    const { update } = spies();
    // tg_vehicles_sport (00856): the mark is sent as a request every time, and one already approved stays approved.
    update.mockImplementation(async (_id, fields) => ({ ...SPORT, ...fields, sport_status: 'approved' }) as Vehicle);
    await open(SPORT);
    await typeInto(getField(driver('onboarding.vehicle_color')), 'Azul');
    await save();
    await waitFor(() => expect(said()[1]).toBe(driver('profile.vehicle_update_success')));
    expect(update).toHaveBeenCalledTimes(1);
  });

  it.each([['another plate', MOTO, 'M623904'], ['a vehicle that was not approved', REJECTED, null]] as const)('%s still needs the three photos', async (_, which, plate) => {
    const { update } = spies();
    await open(which);
    if (plate) await typeInto(getField(driver('onboarding.plate_number')), plate);
    expect(screenText()).toContain(driver('profile.verification_photos_desc'));
    expect(rows()).toEqual(['needed', 'needed', 'needed']);
    await attachPhoto(driver('profile.vehicle_photo_label'), 'file:///a.jpg');
    await save();
    expect(screenText()).toContain(driver('profile.all_photos_required'));
    expect(update).not.toHaveBeenCalled();
  });
});
