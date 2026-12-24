// ============================================================
// Driver onboarding (TG-72): what the driver sees when the form is wrong,
// the phone confirmed by SMS, the vehicle selection and the waiting screen.
// - personal-info.tsx / vehicle-info.tsx: "Siguiente" with an error scrolls to
//   the first field with the error and focuses it (it looked like a dead
//   button when the error was above the fold).
// - personal-info.tsx: the confirmed phone is fixed data; changing it is a
//   separate action that verifies the new number by SMS.
// - vehicle-info.tsx: the selected vehicle is brand orange (the moto was
//   blue) and "Marca" has a Spanish example (it was "Custom").
// - The criminal-record switch looks different off and on.
// - pending.tsx: without a sent application it goes to the missing step, and
//   only the server can say that nothing was sent.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { router } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getButton,
  getField,
  isDisabled,
  press,
  renderScreen,
  screenText,
  typeInto,
  waitFor,
} from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, smsSentResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { midnightEmber } from '@tricigo/theme';
import type { User, DriverProfile } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import { useDriverStore } from '@/stores/driver.store';
import PersonalInfoScreen from '../../../app/onboarding/personal-info';
import VehicleInfoScreen from '../../../app/onboarding/vehicle-info';
import PendingScreen from '../../../app/onboarding/pending';
import ReviewScreen from '../../../app/onboarding/review';

/** The screen's default text for this error (no locale entry). */
const PHONE_INVALID = 'Número cubano inválido (5XXXXXXX o 6XXXXXXX)';

const USER_ID = '22222222-2222-4222-8222-222222222222';

const GOOGLE_DRIVER = {
  id: USER_ID,
  email: 'conductor@example.com',
  full_name: 'Juan Pérez',
  phone: null,
  role: 'customer',
} as unknown as User;

function fillPersonalInfo(phone: string) {
  useOnboardingStore.getState().setPersonalInfo({
    full_name: 'Juan Pérez',
    phone,
    email: 'conductor@example.com',
    identity_number: '00010100000',
    province: 'la_habana',
    municipality: 'playa',
    address: 'Calle 23 e/ L y M',
    has_criminal_record: false,
    criminal_record_details: '',
  });
}

/** CSS color of a theme hex, as jsdom reports it. */
function rgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

let backend: FakeSupabase;
const scrolls: Array<{ top?: number }> = [];
let offsetTopSpy: ReturnType<typeof vi.spyOn> | null = null;

/**
 * jsdom has no layout: every offsetTop is 0. The element that wraps `field`
 * (and not `above`) is placed 600 px down, so the screen's measurement of
 * that field against the scroll content gives 600.
 */
function placeFieldAt600(field: Element, above: Element) {
  offsetTopSpy = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    return this.contains(field) && !this.contains(above) ? 600 : 0;
  });
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', () => json([]));
  useOnboardingStore.getState().reset();
  useDriverStore.getState().setProfile(null);
  scrolls.length = 0;
  (HTMLElement.prototype as unknown as { scroll: (o: { top?: number }) => void }).scroll = function (o) {
    scrolls.push(o);
  };
});

afterEach(() => {
  offsetTopSpy?.mockRestore();
  offsetTopSpy = null;
});

it('preserves a deferred invitation until a later load confirms eligibility', async () => {
  useAuthStore.getState().setUser(GOOGLE_DRIVER);
  const key = 'pending_referral_code';
  await AsyncStorage.setItem(key, 'TEST1234');
  const apply = vi.fn(() => json('applied'));
  backend.onPath('/rest/v1/rpc/apply_signup_code', apply);
  backend.onPath('/rest/v1/referrals', () => json({ message: 'Unavailable' }, { status: 503 }));
  const { unmount } = await renderScreen(PersonalInfoScreen);
  expect(await AsyncStorage.getItem(key)).toBe('TEST1234');
  expect(apply).not.toHaveBeenCalled();
  expect(screenText()).toContain(tr('profile.invite_code_label'));
  await unmount();
  backend.onPath('/rest/v1/referrals', () => json([]));
  await renderScreen(PersonalInfoScreen);
  expect(apply).toHaveBeenCalledTimes(1);
  expect(await AsyncStorage.getItem(key)).toBeNull();
  expect(screenText()).toContain(tr('profile.invite_code_source_applied'));
});

describe('personal info: "Siguiente" with an error', () => {
  beforeEach(() => {
    useAuthStore.getState().setUser(GOOGLE_DRIVER);
  });

  it('scrolls to the first field with the error and focuses it', async () => {
    fillPersonalInfo('123');
    await renderScreen(PersonalInfoScreen);
    const phone = getField(tr('onboarding.phone', { ns: 'driver' }));
    const name = getField(tr('onboarding.full_name', { ns: 'driver' }));
    placeFieldAt600(phone, name);

    await press(getButton('Siguiente'));

    expect(screenText()).toContain(PHONE_INVALID);
    await waitFor(() => expect(document.activeElement).toBe(phone));
    expect(scrolls.at(-1)?.top).toBe(576);
    expect(backend.calls('send-sms-otp')).toHaveLength(0);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('goes to the first error, not a later one', async () => {
    useAuthStore.getState().setUser({ ...GOOGLE_DRIVER, full_name: '' } as unknown as User);
    fillPersonalInfo('123');
    useOnboardingStore.getState().setPersonalInfo({ full_name: '' });
    await renderScreen(PersonalInfoScreen);
    const name = getField(tr('onboarding.full_name', { ns: 'driver' }));
    (document.activeElement as HTMLElement | null)?.blur();

    await press(getButton('Siguiente'));

    await waitFor(() => expect(document.activeElement).toBe(name));
  });
});

describe('personal info: the phone confirmed by SMS', () => {
  it('is fixed data, and "Siguiente" keeps it without a new SMS', async () => {
    useAuthStore.getState().setUser({ ...GOOGLE_DRIVER, phone: '+5355550100' } as unknown as User);
    fillPersonalInfo('');
    await renderScreen(PersonalInfoScreen);

    expect(screenText()).toContain('+53 5555 0100');
    expect(screenText()).toContain(tr('onboarding.phone_verified', { ns: 'driver' }));
    expect(() => getField(tr('onboarding.phone', { ns: 'driver' }))).toThrow();

    await press(getButton('Siguiente'));

    expect(backend.calls('send-sms-otp')).toHaveLength(0);
    expect(router.push).toHaveBeenCalledWith('/onboarding/vehicle-info');
    expect(useOnboardingStore.getState().personalInfo.phone).toBe('+5355550100');
  });

  it('a confirmed number from outside Cuba is not flagged as invalid', async () => {
    useAuthStore.getState().setUser({ ...GOOGLE_DRIVER, phone: '+12025550140' } as unknown as User);
    fillPersonalInfo('');
    await renderScreen(PersonalInfoScreen);

    await press(getButton('Siguiente'));

    expect(screenText()).not.toContain(PHONE_INVALID);
    expect(router.push).toHaveBeenCalledWith('/onboarding/vehicle-info');
    expect(useOnboardingStore.getState().personalInfo.phone).toBe('+12025550140');
  });

  it('"Cambiar" opens the field, and the new number is verified by SMS', async () => {
    useAuthStore.getState().setUser({ ...GOOGLE_DRIVER, phone: '+5355550100' } as unknown as User);
    fillPersonalInfo('');
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(PersonalInfoScreen);

    await press(getButton(tr('onboarding.change_phone', { ns: 'driver' })));
    await typeInto(getField(tr('onboarding.phone', { ns: 'driver' })), '50000002');
    await press(getButton('Siguiente'));

    expect(backend.calls('send-sms-otp')[0]!.body).toEqual({ phone: '+5350000002' });
    expect(router.push).not.toHaveBeenCalled();
  });

  it('a number just verified stays, also if the profile cannot be read again', async () => {
    useAuthStore.getState().setUser({ ...GOOGLE_DRIVER, phone: '+5355550100' } as unknown as User);
    fillPersonalInfo('');
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    backend.onFunction('link-phone', () => json({ success: true }));
    backend.onPath('/rest/v1/users', () => json({ message: 'unavailable' }, { status: 503 }));
    const { unmount } = await renderScreen(PersonalInfoScreen);
    await press(getButton(tr('onboarding.change_phone', { ns: 'driver' })));
    await typeInto(getField(tr('onboarding.phone', { ns: 'driver' })), '50000002');
    await press(getButton('Siguiente'));
    await typeInto(getField('000000'), '123456');
    await press(getButton(tr('auth.verify')));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/onboarding/vehicle-info'));
    await unmount();

    await renderScreen(PersonalInfoScreen);
    expect(screenText()).toContain('+53 5000 0002');
    await press(getButton('Siguiente'));

    expect(useOnboardingStore.getState().personalInfo.phone).toBe('+5350000002');
  });

  it('"Mantener mi número" goes back to the confirmed one', async () => {
    useAuthStore.getState().setUser({ ...GOOGLE_DRIVER, phone: '+5355550100' } as unknown as User);
    fillPersonalInfo('');
    await renderScreen(PersonalInfoScreen);

    await press(getButton(tr('onboarding.change_phone', { ns: 'driver' })));
    await press(getButton(tr('onboarding.keep_phone', { ns: 'driver' })));

    expect(screenText()).toContain('+53 5555 0100');
    expect(() => getField(tr('onboarding.phone', { ns: 'driver' }))).toThrow();
  });
});

describe('personal info: texts and the criminal-record switch', () => {
  beforeEach(() => {
    useAuthStore.getState().setUser({ ...GOOGLE_DRIVER, phone: '+5355550100' } as unknown as User);
    fillPersonalInfo('');
  });

  it('says "Carné de identidad" and an invite example that is not a real code', async () => {
    await renderScreen(PersonalInfoScreen);

    expect(screenText()).toContain('Carné de identidad');
    expect(screenText()).not.toMatch(/carnet/i);
    expect(screenText()).not.toContain('MOTORENKO');
    expect(() => getField('Ej.: TRICI123')).not.toThrow();
  });

  it('the switch thumb is gray off and changes when on', async () => {
    await renderScreen(PersonalInfoScreen);
    const input = document.querySelector<HTMLInputElement>(
      `input[role="switch"][aria-label="${tr('onboarding.criminal_record', { ns: 'driver' })}"]`,
    )!;
    const thumb = () => input.parentElement!.children[1] as HTMLElement;

    expect(input.checked).toBe(false);
    expect(thumb().style.backgroundColor).toBe('rgb(82, 82, 82)');

    await press(input);

    expect(input.checked).toBe(true);
    expect(thumb().style.backgroundColor).not.toBe('rgb(82, 82, 82)');
  });
});

describe('vehicle info', { timeout: 30_000 }, () => {
  beforeEach(() => {
    useAuthStore.getState().setUser({ ...GOOGLE_DRIVER, phone: '+5355550100' } as unknown as User);
  });

  it('marks the chosen vehicle in brand orange and has a Spanish example for "Marca"', async () => {
    await renderScreen(VehicleInfoScreen);
    const moto = document.querySelector<HTMLElement>('[data-testid="vehicle-type-moto"]')!;

    await press(moto);

    expect(moto.style.borderTopColor).toBe(rgb(midnightEmber.accent[500]));
    expect(screenText()).not.toContain('Custom');
    // The example of the chosen type, not one list for all (TG-396).
    expect(() => getField(tr('profile.vehicle_example', { ns: 'driver', value: 'Yamaha' }))).not.toThrow();
  });

  it('"Siguiente" focuses the first invalid field when all required fields are filled', async () => {
    useOnboardingStore.getState().setVehicle({
      make: 'Minerva',
      model: 'M1',
      year: '1899',
      color: 'Rojo',
      plate_number: '123456',
    });
    await renderScreen(VehicleInfoScreen);
    await press(document.querySelector<HTMLElement>('[data-testid="vehicle-type-auto"]')!);
    const year = getField(tr('onboarding.vehicle_year', { ns: 'driver' }));
    const next = getButton('Siguiente');

    expect(isDisabled(next)).toBe(false);
    await press(next);

    expect(screenText()).toContain(tr('onboarding.error_year_invalid', { ns: 'driver' }));
    expect(screenText()).toContain(tr('onboarding.error_plate_invalid', { ns: 'driver' }));
    await waitFor(() => expect(document.activeElement).toBe(year));
    expect(scrolls.length).toBeGreaterThan(0);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('a filler plate is the error: "Siguiente" focuses it, and "Mi vehículo no tiene chapa" lets a moto go on (00745)', async () => {
    useOnboardingStore.getState().setVehicle({ make: 'Suzuki', model: 'GN 125', year: '2015', color: 'Rojo', capacity: '1' });
    await renderScreen(VehicleInfoScreen);
    await press(document.querySelector<HTMLElement>('[data-testid="vehicle-type-moto"]')!);
    const plate = getField(tr('onboarding.plate_number', { ns: 'driver' }));
    await typeInto(plate, 'P123456');

    await press(getButton('Siguiente'));
    await waitFor(() => expect(document.activeElement).toBe(plate));
    expect(router.push).not.toHaveBeenCalled();

    await press(document.querySelector<HTMLElement>('[role="checkbox"]')!); // "Mi vehículo no tiene chapa"
    await press(getButton('Siguiente'));
    await waitFor(() => expect(router.push).toHaveBeenCalledTimes(1));
    expect(useOnboardingStore.getState().vehicle).toMatchObject({ type: 'moto', has_plate: false });
  });
});

const UNSENT = { id: 'dp-1', user_id: USER_ID, status: 'pending_verification' } as unknown as DriverProfile;

describe('reviewing the draft', { timeout: 30_000 }, () => {
  it('shows missing sections and names the outstanding required documents', async () => {
    useAuthStore.getState().setUser(GOOGLE_DRIVER);
    const draft = useOnboardingStore.getState();
    draft.setDriverProfileId('dp-1');
    draft.setDocumentUploaded('national_id');
    await renderScreen(ReviewScreen);

    expect(screenText()).toContain(tr('onboarding.complete_personal_first', { ns: 'driver' }));
    expect(screenText()).toContain(tr('onboarding.full_name', { ns: 'driver' }));
    expect(screenText()).toContain(tr('onboarding.complete_vehicle_first', { ns: 'driver' }));
    expect(screenText()).toContain(tr('onboarding.plate_number', { ns: 'driver' }));
    expect(screenText()).toContain('1 de 5 subidos');
    expect(screenText()).toContain(tr('onboarding.drivers_license', { ns: 'driver' }));
    expect(screenText()).not.toContain(tr('onboarding.operating_license', { ns: 'driver' }));
    expect(screenText()).not.toContain('()');
    expect(isDisabled(getButton(tr('onboarding.submit', { ns: 'driver' })))).toBe(true);
  });
});

describe('sending the application', { timeout: 30_000 }, () => {
  /** The whole form filled, and a server that takes it. Returns the reads of the driver profile. */
  async function readyToSend() {
    const user = { ...GOOGLE_DRIVER, phone: '+5355550100' } as unknown as User;
    useAuthStore.getState().setUser(user);
    await backend.signIn({ id: USER_ID });
    fillPersonalInfo('+5355550100');
    const draft = useOnboardingStore.getState();
    draft.setVehicle({ type: 'triciclo', make: 'Minerva', model: 'M1', year: '2020', color: 'Rojo', plate_number: 'T123456', capacity: '4' });
    for (const doc of draft.documents) draft.setDocumentUploaded(doc.document_type);
    draft.setDriverProfileId('dp-1');
    useDriverStore.getState().setProfile(UNSENT);

    backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [user]));
    const reads: string[] = [];
    let row = UNSENT;
    backend.onPath('/rest/v1/driver_profiles', (req) => {
      if (req.method === 'PATCH') {
        row = { ...row, ...(req.body as Partial<DriverProfile>) };
        return restRowsResponse(req, [row]);
      }
      // The first read after sending comes back empty.
      reads.push(row.status);
      return reads.length === 1 ? emptyRestResponse(req) : restRowsResponse(req, [row]);
    });
    return reads;
  }

  async function send(vehicleText = 'Minerva M1 (2020)') {
    await renderScreen(ReviewScreen);
    expect(screenText()).toContain(useOnboardingStore.getState().personalInfo.full_name);
    expect(screenText()).toContain(vehicleText);
    const terms = tr('onboarding.accept_terms', { ns: 'driver' });
    await press(document.querySelector<HTMLElement>(`[role="checkbox"][aria-label="${terms}"]`)!);
    await press(getButton(tr('onboarding.submit', { ns: 'driver' })));
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
  }

  it('waits for the review, also if the first read after it is empty', async () => {
    const reads = await readyToSend();

    await send();
    await renderScreen(PendingScreen);
    await waitFor(() => expect(reads.length).toBeGreaterThan(0));

    expect(vi.mocked(router.replace).mock.calls).toEqual([['/onboarding/pending']]);
    expect(screenText()).toContain(tr('onboarding.pending_review', { ns: 'driver' }));
    expect(screenText()).toContain('24 horas hábiles');
    expect(screenText()).not.toContain('menos de 24 horas');
    expect(() => getField('Ej.: TRICI123')).toThrow();
  });

  it('a user that cannot be read again is not a failed application', async () => {
    await readyToSend();
    backend.onPath('/auth/v1/user', () => json({ message: 'unavailable' }, { status: 503 }));

    await send();

    expect(vi.mocked(router.replace).mock.calls).toEqual([['/onboarding/pending']]);
    expect(useDriverStore.getState().profile?.status).toBe('under_review');
  });
  // TG-4: a bicycle has no make, model, plate or year, and the review does not ask for them.
  it('sends a bicycle and registers it', async () => {
    await readyToSend();
    useOnboardingStore.getState().setVehicle({
      type: 'bicicleta', service_type_slug: 'bicicleta_envio', make: '', model: '', year: '', color: 'Roja',
      plate_number: '', capacity: '', accepts_cargo: true, max_cargo_weight_kg: '10', accepted_cargo_categories: ['documentos'],
    });
    backend.onPath('/rest/v1/vehicles', (req) =>
      restRowsResponse(req, req.method === 'POST' ? [{ id: 'v-1', ...(req.body as object) }] : []),
    );

    await send(tr('onboarding.bicicleta', { ns: 'driver' }));

    const posts = backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/vehicles'));
    expect(posts).toHaveLength(1);
    // "Sin chapa", no year and no seats: the rules of 00782.
    expect(posts[0]!.body).toMatchObject({ type: 'bicicleta', has_plate: false, plate_number: 'Sin chapa', year: 0, capacity: 0 });
    expect(vi.mocked(router.replace).mock.calls).toEqual([['/onboarding/pending']]);
  });
});

describe('waiting screen without a sent application', () => {
  beforeEach(() => {
    useAuthStore.getState().setUser({ ...GOOGLE_DRIVER, phone: '+5355550100', role: 'driver' } as unknown as User);
  });

  it('with no driver profile, goes to the first step and never says it is reviewing', async () => {
    await backend.signIn({ id: USER_ID });
    await renderScreen(PendingScreen);

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/onboarding/personal-info'));
    expect(screenText()).not.toContain(tr('onboarding.pending_review', { ns: 'driver' }));
  });

  it('with an unsent profile, goes to the step that is missing', async () => {
    fillPersonalInfo('+5355550100');
    backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [UNSENT]));
    useDriverStore.getState().setProfile(UNSENT);

    await renderScreen(PendingScreen);

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/onboarding/vehicle-info'));
  });

  it('an old unsent profile here does not count: the server says it was sent', async () => {
    backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [{ ...UNSENT, status: 'under_review' }]));
    useDriverStore.getState().setProfile(UNSENT);

    await renderScreen(PendingScreen);

    await waitFor(() => expect(screenText()).toContain(tr('onboarding.pending_review', { ns: 'driver' })));
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('an empty answer to a request without a session says nothing', async () => {
    let reads = 0;
    backend.onPath('/rest/v1/driver_profiles', (req) => { reads += 1; return emptyRestResponse(req); });

    await renderScreen(PendingScreen);
    await waitFor(() => expect(reads).toBeGreaterThan(0));

    expect(router.replace).not.toHaveBeenCalled();
  });

  it('with a sent application, stays and says it is reviewing', async () => {
    const profile = { id: 'dp-1', user_id: USER_ID, status: 'under_review' };
    backend.onPath('/rest/v1/driver_profiles', () => json([profile]));
    useDriverStore.getState().setProfile(profile as unknown as DriverProfile);

    await renderScreen(PendingScreen);

    expect(router.replace).not.toHaveBeenCalled();
    expect(screenText()).toContain(tr('onboarding.pending_review', { ns: 'driver' }));
  });

  it('an empty answer does not send a driver who already applied back to the form', async () => {
    let reads = 0;
    backend.onPath('/rest/v1/driver_profiles', () => { reads += 1; return json([]); });
    useDriverStore.getState().setProfile({ id: 'dp-1', user_id: USER_ID, status: 'under_review' } as unknown as DriverProfile);

    await renderScreen(PendingScreen);
    await waitFor(() => expect(reads).toBeGreaterThan(0));

    expect(router.replace).not.toHaveBeenCalled();
    expect(screenText()).toContain(tr('onboarding.pending_review', { ns: 'driver' }));
  });
});
