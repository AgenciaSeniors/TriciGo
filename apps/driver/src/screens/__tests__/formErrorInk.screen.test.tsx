// ============================================================
// TG-100: a form has one red for its errors, and it can be read.
//
// `Input` draws its own error. The driver's forms draw others by hand, and those
// kept #EF4444, 3.76:1 on a white card. With #1995 the plate's error turned dark
// red and the rest of "Agregar vehículo" stayed light (seen on an Android 14
// emulator, 23/12/2026).
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentType } from 'react';
import { driverService } from '@tricigo/api';
import { colors, cubanDark, cubanLight, midnightEmber } from '@tricigo/theme';
import { getButton, getByText, getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { Vehicle } from '@tricigo/types';
import { EMPTY_VEHICLE_FIELDS, VehicleFields } from '@/components/vehicle/VehicleFields';
import { PhotoSlotRow } from '@/components/vehicle/PhotoSlotRow';
import type { PhotoSlot } from '@/components/vehicle/usePhotoSlots';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import AddVehicleScreen from '../../../app/profile/add-vehicle';
import CargoSettingsScreen from '../../../app/profile/cargo-settings';
import EditProfileScreen from '../../../app/profile/edit';
import EditVehicleScreen from '../../../app/profile/edit-vehicle';
import GiftScreen from '../../../app/wallet/gift';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor, type Scheme,
} from './support/nativewindColors';

vi.mock('@/components/GiftQrScanner', () => ({ GiftQrScanner: () => null }));
vi.mock('@react-navigation/native', () => vi.importActual('@react-navigation/core'));
const theme = vi.hoisted(() => ({ colorScheme: 'light' as 'light' | 'dark' }));
vi.mock('nativewind', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useColorScheme: () => ({ ...theme, setColorScheme: () => {}, toggleColorScheme: () => {} }),
}));
vi.mock('react-native', async (original) =>
  (await import('./support/nativewindColors')).classNameRecorder(await original<Record<string, unknown>>()),
);

const DARK_RED = hex(parseColor(colors.error.dark)!);
const LIGHT_RED = hex(parseColor(colors.error.light)!);

/** The ink of each message, checked against what is painted behind it. */
async function inksOf(messages: string[], paper: string, scheme: Scheme = 'light'): Promise<string[]> {
  const nw = await compileNativewind(allClasses(document.body));
  return messages.map((message) => {
    const element = getByText(message);
    const bg = backgroundBehind(element, nw, scheme, parseColor(paper)!);
    const fg = over(textColor(element, nw, scheme)!.color, bg);
    expect.soft(contrast(fg, bg), `«${message}» ${hex(fg)} on ${hex(bg)}`).toBeGreaterThanOrEqual(4.5);
    return hex(fg);
  });
}

beforeEach(() => {
  theme.colorScheme = 'light';
  installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('TG-100 driver form errors', { timeout: 30_000 }, () => {
  it('every error of the vehicle fields has the same red', async () => {
    const errors = {
      type: 'Bad type', make: 'Bad make', model: 'Bad model', year: 'Bad year',
      color: 'Bad colour', plate: 'Bad plate', capacity: 'Bad seats',
    };
    await renderScreen(() => (
      <VehicleFields value={{ ...EMPTY_VEHICLE_FIELDS, type: 'auto' }} errors={errors} onChange={() => {}} />
    ));
    const inks = await inksOf(Object.values(errors), cubanLight.bg.paper);
    expect(new Set(inks)).toEqual(new Set([DARK_RED]));
  });

  it('a photo that failed to upload says so in that red', async () => {
    const slot = { uri: null, uploading: false, uploaded: false, error: 'Bad photo' } as unknown as PhotoSlot;
    await renderScreen(() => <PhotoSlotRow label="Front" icon="car-outline" slot={slot} onPress={() => {}} />);
    expect(await inksOf(['Bad photo'], midnightEmber.screen.bg.sunken)).toEqual([DARK_RED]);
  });

  it('"Agregar vehículo" without its documents', async () => {
    useAuthStore.setState({ user: { id: 'user-1' } as never });
    useDriverStore.setState({ profile: { id: 'driver-1' } as never });
    vi.spyOn(driverService, 'getDocuments').mockResolvedValue([
      { id: 'lic-1', driver_id: 'driver-1', document_type: 'drivers_license', rejection_reason: null } as never,
    ]);
    await renderScreen(AddVehicleScreen);
    await press(document.querySelector<HTMLElement>('[role="radio"][aria-label="Moto"]')!);
    await press(getButton(tr('vehicles.submit', { ns: 'driver' })));
    const documents = tr('vehicles.docs_required', { ns: 'driver' });
    await waitFor(() => getByText(documents), 3000);
    expect(await inksOf([documents], cubanLight.bg.paper)).toEqual([DARK_RED]);
  });

  it('"Editar vehículo" with a new plate and no photos', async () => {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [{
      id: 'vehicle-1', driver_id: 'driver-1', type: 'moto', make: 'Suzuki', model: 'GN 125', year: 2015, color: 'Rojo',
      plate_number: 'M481516', capacity: 1, is_active: true, review_status: 'approved', has_plate: true, removed_at: null,
      accepted_cargo_categories: [],
    }]));
    useDriverStore.setState({ profile: { id: 'driver-1', status: 'approved' } as never });
    await renderScreen(EditVehicleScreen);
    const plate = tr('onboarding.plate_number', { ns: 'driver' });
    await waitFor(() => expect(getField(plate).value).toBe('M481516'), 3000);
    await typeInto(getField(plate), 'P123456');
    await press(getButton(tr('profile.cargo_save', { ns: 'driver' })));
    const photos = tr('profile.all_photos_required', { ns: 'driver' });
    await waitFor(() => getByText(photos), 3000);
    expect(await inksOf([photos], cubanLight.bg.paper)).toEqual([DARK_RED]);
  });

  it('cargo settings without a weight, and without a category', async () => {
    useDriverStore.setState({ profile: { id: 'driver-1' } as never });
    vi.spyOn(driverService, 'getVehicle').mockResolvedValue({
      id: 'vehicle-1', type: 'moto', is_active: true, max_cargo_weight_kg: null, accepted_cargo_categories: [],
    } as unknown as Vehicle);
    await renderScreen(CargoSettingsScreen);
    const save = await waitFor(() => getButton(tr('profile.cargo_save', { ns: 'driver' })), 3000);
    await press(save);
    const weight = tr('onboarding.error_cargo_weight_required', { ns: 'driver' });
    expect(await inksOf([weight], cubanLight.bg.paper)).toEqual([DARK_RED]);

    await typeInto(getField('100'), '20');
    await press(save);
    const category = tr('onboarding.error_cargo_categories_required', { ns: 'driver' });
    expect(await inksOf([category], cubanLight.bg.paper)).toEqual([DARK_RED]);
  });

  it('a gift above the balance', async () => {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance: 500, held_balance: 0 }]));
    backend.onPath('/rest/v1/rpc/get_or_create_referral_code', () => json('QAMOTO73'));
    backend.onPath('/rest/v1/rpc/find_user_by_gift_code', () => json([{ id: 'friend-1', full_name: 'Ana Friend' }]));
    await backend.signIn({ id: 'user-1' });
    useAuthStore.setState({ user: { id: 'user-1' } as never });
    setSearchParams({ code: 'FRIEND01' });
    await renderScreen(GiftScreen);
    await waitFor(() => getByText('Ana Friend'), 3000);
    await typeInto(getField('0'), '900');
    expect(await inksOf([tr('gift.insufficient')], cubanLight.bg.paper)).toEqual([DARK_RED]);
  });

  // This one draws its errors on the page, not on a white card.
  it.each([
    ['light', cubanLight.bg.paper, DARK_RED],
    ['dark', cubanDark.bg.paper, LIGHT_RED],
  ] as const)('a wrong e-mail in «Editar perfil», %s', async (scheme, paper, ink) => {
    theme.colorScheme = scheme;
    useAuthStore.setState({
      user: { id: 'user-1', full_name: 'QA', phone: '+5350000001', email: 'qa@example.com' } as never,
    });
    await renderScreen(EditProfileScreen as ComponentType);
    await typeInto(getField(tr('profile.email')), 'not an e-mail');
    await press(getButton(tr('save')));
    expect(await inksOf([tr('profile.invalid_email', { ns: 'driver' })], paper, scheme)).toEqual([ink]);
  });
});
