// ============================================================
// "Agregar vehículo" (00745, TG-6): an approved driver adds a vehicle, which
// waits for its own review.
//
// The plate is written as on the circulación: a filler like P123456 (the
// example the old form showed, and drivers copied) is refused before saving.
// A moto or a triciclo can go without a plate, and then the registration
// document is the circulación or the purchase invoice. If a document fails to
// upload, the vehicle stays registered and the next "Enviar a revisión"
// uploads only what is missing. And when the server saved something but its
// answer got lost, the retry finds it: one vehicle, one document per photo.
// ============================================================

import type { DriverProfile, Vehicle } from '@tricigo/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { driverService } from '@tricigo/api';
import { i18n } from '@tricigo/i18n';
import { getButton, press, renderScreen, screenText, typeInto, getField, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

import AddVehicleScreen from '../../../app/profile/add-vehicle';
import { useDriverStore } from '@/stores/driver.store';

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

let backend: FakeSupabase;

beforeEach(() => {
  vi.mocked(Alert.alert).mockClear();
  vi.restoreAllMocks();
  compression.hold = null;
  recovery.pending = null;
  recovery.hold = null;
  recovery.launches = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  useDriverStore.setState({ profile: { id: DRIVER_ID, status: 'approved' } as DriverProfile, isOnline: false });
  // A driver who signed up with a motor vehicle has his license on file (TG-4: a cyclist may not).
  vi.spyOn(driverService, 'getDocuments').mockResolvedValue([
    { id: 'lic-1', driver_id: DRIVER_ID, document_type: 'drivers_license', rejection_reason: null } as never,
  ]);
});

it('asks to choose the vehicle photo again when the local upload file is missing', { timeout: 30_000 }, async () => {
  vi.spyOn(driverService, 'registerVehicle').mockResolvedValue({} as Vehicle);
  vi.spyOn(driverService, 'uploadDocument').mockRejectedValue(new Error('ENOENT: open failed'));
  await renderScreen(AddVehicleScreen);
  await fillVehicle('Moto', null);
  await press(byRole('checkbox', driver('vehicles.no_plate_checkbox')));
  await attachPhoto(driver('vehicles.doc_photo'), 'file:///photo.jpg');
  await attachPhoto(driver('vehicles.doc_registration_no_plate'), 'file:///invoice.jpg');
  vi.mocked(Alert.alert).mockClear();
  await press(getButton(driver('vehicles.submit')));
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith(
    '', 'No se pudo subir: Foto del vehículo. Vuelve a elegir la foto.',
  ), 1000);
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

  // 00856: a moto can be marked as sport; the mark goes to review with the moto.
  it('sends a moto marked as sport to review as sport, and an auto never', async () => {
    const register = vi.spyOn(driverService, 'registerVehicle').mockResolvedValue({} as Vehicle);
    vi.spyOn(driverService, 'uploadDocument').mockResolvedValue({ id: 'doc' } as never);
    await renderScreen(AddVehicleScreen);
    await fillVehicle('Moto', null);
    await press(byRole('checkbox', driver('vehicles.no_plate_checkbox')));
    expect(screenText()).toContain(driver('vehicles.sport_hint'));
    await press(byRole('checkbox', driver('vehicles.sport_checkbox')));
    await attachPhoto(driver('vehicles.doc_photo'), 'file:///photo.jpg');
    await attachPhoto(driver('vehicles.doc_registration_no_plate'), 'file:///invoice.jpg');
    await press(getButton(driver('vehicles.submit')));
    await waitFor(() => expect(register).toHaveBeenCalledTimes(1));
    expect(register.mock.calls[0]![0]).toMatchObject({ type: 'moto', sport_status: 'pending' });
  });

  it('an auto has no sport box, and leaving the moto takes the mark off', async () => {
    const register = vi.spyOn(driverService, 'registerVehicle').mockResolvedValue({} as Vehicle);
    vi.spyOn(driverService, 'uploadDocument').mockResolvedValue({ id: 'doc' } as never);
    await renderScreen(AddVehicleScreen);
    await fillVehicle('Moto', null);
    await press(byRole('checkbox', driver('vehicles.sport_checkbox')));
    await press(byRole('radio', 'Auto'));
    expect(screenText()).not.toContain(driver('vehicles.sport_checkbox'));
    await press(byRole('radio', 'Moto'));
    await press(byRole('checkbox', driver('vehicles.no_plate_checkbox')));
    await attachPhoto(driver('vehicles.doc_photo'), 'file:///photo.jpg');
    await attachPhoto(driver('vehicles.doc_registration_no_plate'), 'file:///invoice.jpg');
    await press(getButton(driver('vehicles.submit')));
    await waitFor(() => expect(register).toHaveBeenCalledTimes(1));
    expect(register.mock.calls[0]![0]).toMatchObject({ type: 'moto', sport_status: null });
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
      .mockResolvedValue({} as Vehicle);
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
    const vehicleId = register.mock.calls[0]![0].id;
    expect(vehicleId).toMatch(/^[0-9a-f-]{36}$/);
    expect(upload.mock.calls.map((c) => [c[1], c[5]])).toEqual([
      ['vehicle_photo', vehicleId],
      ['vehicle_registration', vehicleId],
      ['vehicle_registration', vehicleId],
    ]);
    // One document id per photo, kept in the retry.
    const ids = upload.mock.calls.map((c) => c[6]);
    expect(ids[1]).toBe(ids[2]);
    expect(ids[0]).not.toBe(ids[1]);
    const [, message, buttons] = vi.mocked(Alert.alert).mock.calls[0]!;
    expect(message).toBe(driver('vehicles.submitted'));
    buttons!.find((b) => b.text === tr('ok', { ns: 'common' }))!.onPress!();
    expect(router.back).toHaveBeenCalled();
  });

  it('uploads a photo changed while the one before was uploading, before saying it was sent', async () => {
    vi.spyOn(driverService, 'registerVehicle').mockResolvedValue({} as Vehicle);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let calls = 0;
    const upload = vi.spyOn(driverService, 'uploadDocument').mockImplementation(async () => {
      calls += 1;
      if (calls === 1) await held;
      return { id: `doc-${calls}` } as never;
    });
    await renderScreen(AddVehicleScreen);
    await fillVehicle('Moto', null);
    await press(byRole('checkbox', driver('vehicles.no_plate_checkbox')));
    await attachPhoto(driver('vehicles.doc_photo'), 'file:///old.jpg');
    await attachPhoto(driver('vehicles.doc_registration_no_plate'), 'file:///invoice.jpg');

    vi.mocked(Alert.alert).mockClear();
    await press(getButton(driver('vehicles.submit')));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    // The old photo is still uploading: the driver picks another one for the same row.
    await attachPhoto(driver('vehicles.doc_photo'), 'file:///new.jpg');
    vi.mocked(Alert.alert).mockClear();
    release();
    await waitFor(() => expect(vi.mocked(Alert.alert).mock.calls.some((c) => c[1] === driver('vehicles.submitted'))).toBe(true));

    // The new photo was uploaded too, with its own document id, before "sent".
    const photos = upload.mock.calls.filter((c) => c[1] === 'vehicle_photo');
    expect(photos.map((c) => c[2])).toEqual(['file:///old.jpg', 'file:///new.jpg']);
    expect(photos[0]![6]).not.toBe(photos[1]![6]);
    expect(upload.mock.calls.filter((c) => c[1] === 'vehicle_registration')).toHaveLength(1);
  });

  it('waits for a photo still being recovered after Android killed the app: no "sent" before it is uploaded', async () => {
    // Android killed the app while the camera was open for the vehicle photo; the screen is back.
    recovery.pending = { flow: 'add-vehicle-photo', meta: { index: '0' }, uri: 'file:///recovered.jpg' };
    const release = holdRecovery();
    vi.spyOn(driverService, 'registerVehicle').mockResolvedValue({} as Vehicle);
    const upload = vi.spyOn(driverService, 'uploadDocument').mockResolvedValue({} as never);
    await renderScreen(AddVehicleScreen);
    await fillVehicle('Moto', null);
    await press(byRole('checkbox', driver('vehicles.no_plate_checkbox')));
    await attachPhoto(driver('vehicles.doc_photo'), 'file:///photo.jpg');
    await attachPhoto(driver('vehicles.doc_registration_no_plate'), 'file:///invoice.jpg');

    vi.mocked(Alert.alert).mockClear();
    await press(getButton(driver('vehicles.submit')));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const sent = () => vi.mocked(Alert.alert).mock.calls.some((c) => c[1] === driver('vehicles.submitted'));
    expect(sent()).toBe(false);

    release();
    await waitFor(() => expect(sent()).toBe(true));
    expect(upload.mock.calls.filter((c) => c[1] === 'vehicle_photo').map((c) => c[2]))
      .toEqual(['file:///photo.jpg', 'file:///recovered.jpg']);
  });

  it('waits for a photo still being compressed: no "sent" before it is uploaded', async () => {
    vi.spyOn(driverService, 'registerVehicle').mockResolvedValue({} as Vehicle);
    const upload = vi.spyOn(driverService, 'uploadDocument').mockResolvedValue({} as never);
    await renderScreen(AddVehicleScreen);
    await fillVehicle('Moto', null);
    await press(byRole('checkbox', driver('vehicles.no_plate_checkbox')));
    await attachPhoto(driver('vehicles.doc_photo'), 'file:///old.jpg');
    await attachPhoto(driver('vehicles.doc_registration_no_plate'), 'file:///invoice.jpg');
    // He picks another vehicle photo, whose compression takes a while, and sends at once.
    const release = holdCompression('file:///new.jpg');
    await startPhoto(driver('vehicles.doc_photo'), 'file:///new.jpg');

    vi.mocked(Alert.alert).mockClear();
    await press(getButton(driver('vehicles.submit')));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const sent = () => vi.mocked(Alert.alert).mock.calls.some((c) => c[1] === driver('vehicles.submitted'));
    expect(sent()).toBe(false);

    release();
    await waitFor(() => expect(sent()).toBe(true));
    expect(upload.mock.calls.filter((c) => c[1] === 'vehicle_photo').map((c) => c[2]))
      .toEqual(['file:///old.jpg', 'file:///new.jpg']);
  });
});

/**
 * A server that keeps what it is sent. `loseAnswerOf` saves the next insert of
 * a table and drops the connection before answering; it stays down until
 * `online` is set again.
 */
function statefulServer() {
  const tables = { vehicles: [] as Record<string, unknown>[], driver_documents: [] as Record<string, unknown>[] };
  const state = { online: true, loseAnswerOf: null as keyof typeof tables | null, objects: [] as string[], tables };
  const offline = () => new TypeError('Network request failed');
  const table = (name: keyof typeof tables) => (req: FakeRequest) => {
    if (!state.online) throw offline();
    const rows = tables[name];
    const id = /[?&]id=eq\.([^&]+)/.exec(req.path)?.[1];
    if (req.method === 'POST') {
      const row: Record<string, unknown> = { id: globalThis.crypto.randomUUID(), ...(req.body as object) };
      if (rows.some((r) => r.id === row.id)) {
        return json({ code: '23505', message: `duplicate key value violates unique constraint "${name}_pkey"`, details: null, hint: null }, { status: 409 });
      }
      rows.push({ ...row });
      if (state.loseAnswerOf === name) {
        state.loseAnswerOf = null;
        state.online = false;
        throw offline();
      }
      return json(row, { status: 201 });
    }
    const found = rows.filter((r) => r.id === id);
    if (req.method === 'PATCH') found.forEach((r) => Object.assign(r, req.body));
    return restRowsResponse(req, found);
  };
  backend.onPath('/rest/v1/vehicles', table('vehicles'));
  backend.onPath('/rest/v1/driver_documents', table('driver_documents'));
  // As storage-upload (TG-25): a path with a row is locked; one without a row is this upload's retry.
  backend.onFunction('storage-upload', (req) => {
    if (!state.online) throw offline();
    const path = String((req.body as FormData).get('path'));
    if (tables.driver_documents.some((d) => d.storage_path === path)) return json({ error: 'document_locked' }, { status: 409 });
    if (!state.objects.includes(path)) state.objects.push(path);
    return json({ ok: true });
  });
  return state;
}

describe('Agregar vehículo: the server saved it and the answer got lost', () => {
  async function fillAndSubmit() {
    await renderScreen(AddVehicleScreen);
    await fillVehicle('Moto', 'M481516');
    await attachPhoto(driver('vehicles.doc_photo'), 'file:///photo.jpg');
    await attachPhoto(driver('vehicles.doc_registration'), 'file:///circulacion.jpg');
    await submit();
  }
  async function submit() {
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(driver('vehicles.submit')));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled(), 8000);
    return vi.mocked(Alert.alert).mock.calls[0]![1];
  }

  it('the vehicle: the retry does not register it twice, and saves what he changed meanwhile', async () => {
    const server = statefulServer();
    server.loseAnswerOf = 'vehicles';
    await fillAndSubmit();
    expect(server.tables.vehicles).toHaveLength(1);
    expect(server.tables.driver_documents).toHaveLength(0);

    server.online = true;
    await typeInto(getField(driver('onboarding.vehicle_color')), 'Azul');
    expect(await submit()).toBe(driver('vehicles.submitted'));

    expect(server.tables.vehicles).toHaveLength(1);
    const [saved] = server.tables.vehicles;
    expect(saved).toMatchObject({ color: 'Azul', plate_number: 'M481516' });
    expect(server.tables.driver_documents.map((d) => [d.document_type, d.vehicle_id])).toEqual([
      ['vehicle_photo', saved!.id],
      ['vehicle_registration', saved!.id],
    ]);
  }, 20000);

  it('a document: the retry does not save it twice', async () => {
    const server = statefulServer();
    server.loseAnswerOf = 'driver_documents';
    await fillAndSubmit();
    expect(server.tables.driver_documents).toHaveLength(1);

    server.online = true;
    expect(await submit()).toBe(driver('vehicles.submitted'));

    expect(server.tables.vehicles).toHaveLength(1);
    expect(server.tables.driver_documents.map((d) => d.document_type)).toEqual(['vehicle_photo', 'vehicle_registration']);
    expect(server.objects).toEqual(server.tables.driver_documents.map((d) => d.storage_path));
  }, 20000);
});

// TG-4 on TG-6 (00782): a bicycle has no plate, year or seats, and brings only its photo.
describe('Agregar vehículo: bicicleta', () => {
  beforeEach(async () => {
    const { resetBicycleSupported } = await import('@/hooks/useBicycleSupported');
    resetBicycleSupported();
  });

  it("names the vehicles in the app's language (TG4-R08)", async () => {
    await i18n.changeLanguage('en');
    try {
      await renderScreen(AddVehicleScreen);
      await waitFor(() => byRole('radio', 'Bicycle'), 3000);
      expect(screenText()).toContain('Bicycle');
      expect(document.body.querySelector('[role="radio"][aria-label="Bicicleta"]')).toBeNull();
    } finally {
      await i18n.changeLanguage('es');
    }
  });

  it('is offered only once the server takes bicycles', async () => {
    // Between 00781 and 00782: cargo_only exists, but the plate rule does not take a bicycle yet.
    backend.onPath('/rest/v1/rpc/bicycles_supported', () =>
      json({ code: 'PGRST202', message: 'Could not find the function public.bicycles_supported without parameters' }, { status: 404 }));
    await renderScreen(AddVehicleScreen);
    await waitFor(() => expect(byRole('radio', 'Moto')).toBeTruthy());
    expect(document.body.querySelector('[role="radio"][aria-label="Bicicleta"]')).toBeNull();
  });

  it('registers a bicycle "Sin chapa", without year or seats, with only its photo', async () => {
    const register = vi.spyOn(driverService, 'registerVehicle').mockResolvedValue({} as Vehicle);
    const upload = vi.spyOn(driverService, 'uploadDocument').mockResolvedValue({ id: 'doc-1' } as never);

    await renderScreen(AddVehicleScreen);
    await press(await waitFor(() => byRole('radio', 'Bicicleta'), 3000));
    expect(() => getField(driver('onboarding.plate_number'))).toThrow();
    expect(() => getField(driver('onboarding.vehicle_year'))).toThrow();
    expect(() => getField(driver('onboarding.max_passengers'))).toThrow();
    expect(screenText()).not.toContain(driver('vehicles.doc_registration'));
    expect(screenText()).not.toContain(driver('vehicles.doc_registration_no_plate'));

    await typeInto(getField(driver('onboarding.vehicle_color')), 'Roja');
    await press(getButton(driver('vehicles.submit')));
    expect(screenText()).toContain(driver('profile.bicycle_photo_required'));
    expect(register).not.toHaveBeenCalled();

    await attachPhoto(driver('vehicles.doc_photo'), 'file:///bici.jpg');
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(driver('vehicles.submit')));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0]![0]).toMatchObject({
      driver_id: DRIVER_ID, type: 'bicicleta', plate_number: 'Sin chapa', has_plate: false, year: 0, capacity: 0,
    });
    expect(upload.mock.calls.map((c) => c[1])).toEqual(['vehicle_photo']);
  });
});

// TG-4, Codex review of #1551: a cyclist has no driver's license on file, and a moto needs one (B03);
// a document picked for a moto is not uploaded once the bicycle is chosen (B08).
describe('Agregar vehículo: the license and the documents of the type chosen', () => {
  beforeEach(async () => {
    const { resetBicycleSupported } = await import('@/hooks/useBicycleSupported');
    resetBicycleSupported();
  });

  it("a cyclist adding a moto uploads his driver's license, without the vehicle id", async () => {
    vi.spyOn(driverService, 'getDocuments').mockResolvedValue([]);
    const register = vi.spyOn(driverService, 'registerVehicle').mockResolvedValue({} as Vehicle);
    const upload = vi.spyOn(driverService, 'uploadDocument').mockResolvedValue({ id: 'doc-1' } as never);
    await renderScreen(AddVehicleScreen);
    await waitFor(() => byRole('radio', 'Moto'), 3000);
    await fillVehicle('Moto', 'M481516');
    await waitFor(() => expect(screenText()).toContain(driver('vehicles.doc_drivers_license')), 3000);
    expect(screenText()).toContain(driver('vehicles.add_docs_subtitle_id_only'));
    expect(screenText()).not.toContain(driver('vehicles.add_docs_subtitle'));
    await attachPhoto(driver('vehicles.doc_photo'), 'file:///photo.jpg');
    await attachPhoto(driver('vehicles.doc_registration'), 'file:///circ.jpg');

    await press(getButton(driver('vehicles.submit')));
    expect(screenText()).toContain(driver('vehicles.license_required'));
    expect(register).not.toHaveBeenCalled();

    await attachPhoto(driver('vehicles.doc_drivers_license'), 'file:///lic.jpg');
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(driver('vehicles.submit')));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    const lic = upload.mock.calls.find((c) => c[1] === 'drivers_license');
    expect(lic).toBeTruthy();
    expect(lic![5]).toBeUndefined();
    expect(upload.mock.calls.filter((c) => c[1] !== 'drivers_license').every((c) => typeof c[5] === 'string')).toBe(true);
  });

  it('a driver with his license on file is not asked for it', async () => {
    await renderScreen(AddVehicleScreen);
    await waitFor(() => byRole('radio', 'Moto'), 3000);
    await press(byRole('radio', 'Moto'));
    await waitFor(() => expect(screenText()).toContain(driver('vehicles.doc_photo')));
    expect(screenText()).not.toContain(driver('vehicles.doc_drivers_license'));
    expect(screenText()).toContain(driver('vehicles.add_docs_subtitle'));
  });

  it('an older license does not stand in for the newest, rejected one', async () => {
    vi.spyOn(driverService, 'getDocuments').mockResolvedValue([
      { id: 'lic-old', driver_id: DRIVER_ID, document_type: 'drivers_license', uploaded_at: '2026-11-01T00:00:00Z', rejection_reason: null },
      { id: 'lic-new', driver_id: DRIVER_ID, document_type: 'drivers_license', uploaded_at: '2026-12-01T00:00:00Z', rejection_reason: 'Ilegible' },
    ] as never);
    await renderScreen(AddVehicleScreen);
    await waitFor(() => byRole('radio', 'Moto'), 3000);
    await press(byRole('radio', 'Moto'));
    await waitFor(() => expect(screenText()).toContain(driver('vehicles.doc_drivers_license')), 3000);
  });

  it('asks again for the license when the first answer did not come, and never guesses', async () => {
    const docs = vi.spyOn(driverService, 'getDocuments')
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce([]);
    const register = vi.spyOn(driverService, 'registerVehicle').mockResolvedValue({} as Vehicle);
    await renderScreen(AddVehicleScreen);
    await waitFor(() => byRole('radio', 'Moto'), 3000);
    await fillVehicle('Moto', 'M481516');
    await attachPhoto(driver('vehicles.doc_photo'), 'file:///photo.jpg');
    await attachPhoto(driver('vehicles.doc_registration'), 'file:///circ.jpg');

    await press(getButton(driver('vehicles.submit')));
    await waitFor(() => expect(screenText()).toContain(driver('vehicles.license_unknown')));
    expect(register).not.toHaveBeenCalled();

    await press(getButton(driver('vehicles.submit')));
    await waitFor(() => expect(screenText()).toContain(driver('vehicles.license_required')));
    expect(register).not.toHaveBeenCalled();
    expect(docs).toHaveBeenCalledTimes(3);
  });

  it('nothing changes and nothing is sent twice while the license is read again', async () => {
    let answer: (v: unknown) => void = () => {};
    const docs = vi.spyOn(driverService, 'getDocuments')
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }) as never);
    const register = vi.spyOn(driverService, 'registerVehicle').mockResolvedValue({} as Vehicle);
    const upload = vi.spyOn(driverService, 'uploadDocument').mockResolvedValue({ id: 'doc-1' } as never);
    await renderScreen(AddVehicleScreen);
    await waitFor(() => byRole('radio', 'Bicicleta'), 3000);
    await fillVehicle('Moto', 'M481516');
    await attachPhoto(driver('vehicles.doc_photo'), 'file:///photo.jpg');
    await attachPhoto(driver('vehicles.doc_registration'), 'file:///circ.jpg');

    await press(getButton(driver('vehicles.submit')));
    await waitFor(() => expect(docs).toHaveBeenCalledTimes(2));
    await press(byRole('radio', 'Bicicleta'));
    expect(() => getField(driver('onboarding.plate_number'))).not.toThrow();
    await press(getButton(driver('vehicles.submit')));
    expect(docs).toHaveBeenCalledTimes(2);

    vi.mocked(Alert.alert).mockClear();
    answer([{ id: 'lic-1', driver_id: DRIVER_ID, document_type: 'drivers_license', uploaded_at: '2026-12-01T00:00:00Z', rejection_reason: null }]);
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0]![0]).toMatchObject({ type: 'moto' });
    expect(upload.mock.calls.map((c) => c[1]).sort()).toEqual(['vehicle_photo', 'vehicle_registration']);
  });

  it('the type cannot change while the documents are uploading', async () => {
    vi.spyOn(driverService, 'registerVehicle').mockResolvedValue({} as Vehicle);
    let release: (v: unknown) => void = () => {};
    const upload = vi.spyOn(driverService, 'uploadDocument').mockImplementation(
      () => new Promise((resolve) => { release = resolve; }) as never,
    );
    await renderScreen(AddVehicleScreen);
    await waitFor(() => byRole('radio', 'Bicicleta'), 3000);
    await fillVehicle('Moto', 'M481516');
    await attachPhoto(driver('vehicles.doc_photo'), 'file:///photo.jpg');
    await attachPhoto(driver('vehicles.doc_registration'), 'file:///circ.jpg');
    await press(getButton(driver('vehicles.submit')));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));

    // The moto's plate field stays: pressing the bicycle while saving does not switch the form
    // (a bicycle has no plate field), so the documents being uploaded stay the moto's.
    await press(byRole('radio', 'Bicicleta'));
    expect(() => getField(driver('onboarding.plate_number'))).not.toThrow();
    expect(screenText()).toContain(driver('vehicles.doc_registration'));
    release({ id: 'doc-1' });
  });

  it('a document picked for a moto is not uploaded once the bicycle is chosen', async () => {
    vi.spyOn(driverService, 'registerVehicle').mockResolvedValue({} as Vehicle);
    const upload = vi.spyOn(driverService, 'uploadDocument').mockResolvedValue({ id: 'doc-1' } as never);
    await renderScreen(AddVehicleScreen);
    await waitFor(() => byRole('radio', 'Bicicleta'), 3000);
    await fillVehicle('Moto', 'B123456');
    await attachPhoto(driver('vehicles.doc_registration'), 'file:///circ.jpg');
    await press(byRole('radio', 'Bicicleta'));
    await typeInto(getField(driver('onboarding.vehicle_color')), 'Roja');
    await attachPhoto(driver('vehicles.doc_photo'), 'file:///bici.jpg');
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(driver('vehicles.submit')));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    expect(upload.mock.calls.map((c) => c[1])).toEqual(['vehicle_photo']);
  });
});

// TG-357: with storage-upload failing, the photo row said «Edge Function returned a non-2xx status
// code», supabase-js's own text. It says the upload failed, in the app's language.
describe('Agregar vehículo: the server fails the photo upload', () => {
  async function failUploadAndSubmit(language = 'es') {
    statefulServer();
    // A gateway error, no JSON body: supabase-js answers with its own English text.
    backend.onFunction('storage-upload', () => new Response('Bad Gateway', { status: 502 }));
    await renderScreen(AddVehicleScreen);
    await fillVehicle('Moto', 'M481516');
    await attachPhoto(driver('vehicles.doc_photo'), 'file:///photo.jpg');
    await attachPhoto(driver('vehicles.doc_registration'), 'file:///circulacion.jpg');
    const submitButton = getButton(driver('vehicles.submit'));
    // The labels above are found in Spanish; the failure happens in the app's language.
    await act(async () => { await i18n.changeLanguage(language); });
    vi.mocked(Alert.alert).mockClear();
    await press(submitButton);
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled(), 8000);
  }

  it('the row says it in Spanish, never the SDK text', async () => {
    await failUploadAndSubmit();
    await waitFor(() => expect(screenText()).toContain('No pudimos subir el archivo. Revisa tu conexión e inténtalo de nuevo.'));
    expect(screenText()).not.toContain('non-2xx');
  }, 20000);

  it('and in English with the app in English', async () => {
    try {
      await failUploadAndSubmit('en');
      await waitFor(() => expect(screenText()).toContain("We couldn't upload the file. Check your connection and try again."));
      expect(screenText()).not.toContain('non-2xx');
    } finally {
      await i18n.changeLanguage('es');
    }
  }, 20000);
});
