// ============================================================
// Forms of the driver with a list of their own, with the keyboard of an Android phone open (TG-479).
//
// Seen on the emulator at 360 dp: in the sign-up, "Código de invitación" was covered whole while the
// driver typed it, with no way to bring it up, and "Siguiente" stayed under the keyboard in the two
// steps. In "Recargar" the amount was cut on tapping it, and "Pagar con tarjeta" was under it.
//
// The sign-up is also where an influencer's code is typed.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { getButton, getField, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { fakeKeyboard, KEYBOARD_HEIGHT, layOutField, listOf, NAVIGATION_BAR, roomAtTheEnd, type FakeKeyboard } from '@tricigo/screen-test/android-keyboard';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';

vi.mock('@/components/GiftQrScanner', () => ({ GiftQrScanner: () => null }));
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

import { useAuthStore } from '@/stores/auth.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import { useDriverStore } from '@/stores/driver.store';
import PersonalInfoScreen from '../../../app/onboarding/personal-info';
import VehicleInfoScreen from '../../../app/onboarding/vehicle-info';
import RechargeScreen from '../../../app/wallet/recharge';
import GiftScreen from '../../../app/wallet/gift';

const DRIVER = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'conductor@example.com',
  full_name: 'Conductor Prueba',
  phone: '+5355550100',
  role: 'driver',
  is_active: true,
} as unknown as User;

/** The keyboard, and what Gboard can still grow without telling anybody. */
const ROOM = KEYBOARD_HEIGHT + 44;
/** A list under a header, down to the end of the screen. */
const LIST = { listTop: 80, listHeight: 720 };
/** What of it is over the keyboard and the bar. */
const FREE = LIST.listHeight - ROOM - NAVIGATION_BAR;
const AIR = 12;

let backend: FakeSupabase;
let keyboard: FakeKeyboard;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  useOnboardingStore.getState().reset();
  useDriverStore.getState().setProfile(null);
  useAuthStore.getState().setUser(DRIVER);
  await backend.signIn(DRIVER as never);
});
afterEach(() => { keyboard.restore(); });

const personalInfo = async () => {
  await renderScreen(PersonalInfoScreen);
  return getField(tr('profile.invite_code_placeholder'));
};
const vehicleInfo = async () => {
  useOnboardingStore.getState().setVehicle({ type: 'moto', service_type_slug: 'moto_standard' });
  await renderScreen(VehicleInfoScreen);
  return getField(tr('onboarding.vehicle_color', { ns: 'driver' }));
};
const recharge = async () => {
  await renderScreen(RechargeScreen);
  return getField(tr('wallet.custom_amount_usd', { ns: 'driver' }));
};
const gift = async () => {
  setSearchParams({ code: 'ANA12345' });
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance: 14805, held_balance: 0 }]));
  backend.onPath('/rest/v1/rpc/find_user_by_gift_code', () => json([{ id: '00000000-0000-4000-8000-00000000d002', full_name: 'Ana Friend' }]));
  await renderScreen(GiftScreen);
  await waitFor(() => expect(screenText()).toContain('Ana Friend'), 3000);
  return getField('0');
};

/** Each page, a field of it, the button at its end and what the list ends with, keyboard closed. */
const PAGES = [
  { page: 'the personal data of the sign-up', open: personalInfo, button: 'Siguiente', end: 40 + NAVIGATION_BAR },
  { page: 'the vehicle of the sign-up', open: vehicleInfo, button: 'Siguiente', end: 40 + NAVIGATION_BAR },
  { page: '"Recargar"', open: recharge, button: tr('wallet.pay_with_card', { ns: 'driver' }), end: 16 + NAVIGATION_BAR },
  { page: '"Enviar regalo"', open: gift, button: tr('gift.send'), end: NAVIGATION_BAR },
];

describe('Android, with the keyboard open', { timeout: 30_000 }, () => {
  beforeEach(() => { keyboard = fakeKeyboard(); });

  it.each(PAGES)('the end of $page can be scrolled over it, and the page goes back to its length', async ({ open, button, end }) => {
    const field = await open();
    const list = listOf(field);
    expect(list.contains(getButton(button))).toBe(true);
    expect(roomAtTheEnd(list)).toBe(end);
    await keyboard.open(field);
    expect(roomAtTheEnd(list)).toBe(end + ROOM);
    await keyboard.close();
    expect(roomAtTheEnd(list)).toBe(end);
  });

  it.each(PAGES)('the field of $page comes up over it', async ({ open }) => {
    const field = await open();
    const scrollTo = layOutField(field, { ...LIST, top: 600, height: 48 });
    await keyboard.open(field);
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);
    expect(scrollTo.mock.calls).toEqual([[{ y: 600 + 48 + AIR - FREE, animated: true }]]);
  });

  it.each(PAGES)('and so does the next field of $page', async ({ open }) => {
    const field = await open();
    // The first one was in view.
    const before = layOutField(field, { ...LIST, top: 100, height: 48 });
    await keyboard.open(field);
    await new Promise((r) => { setTimeout(r, 150); });
    expect(before).not.toHaveBeenCalled();

    const scrollTo = layOutField(field, { ...LIST, top: 640, height: 48 });
    await act(async () => { field.focus(); });
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);
    expect(scrollTo.mock.calls).toEqual([[{ y: 640 + 48 + AIR - FREE, animated: true }]]);
  });
});

describe('iOS makes the room by itself, and these pages stay as they were', { timeout: 30_000 }, () => {
  it.each(PAGES)('$page', async ({ open, end }) => {
    keyboard = fakeKeyboard('ios');
    const field = await open();
    // Screen's own, from before (useRevealFocusedField).
    expect(keyboard.heard()).toEqual({ keyboardDidShow: 1, keyboardDidHide: 1, keyboardWillHide: 1 });
    const scrollTo = layOutField(field, { ...LIST, top: 600, height: 48 });
    await keyboard.open(field);
    await act(async () => { field.focus(); });
    await typeInto(field, '1');
    await new Promise((r) => { setTimeout(r, 150); });
    expect(roomAtTheEnd(listOf(field))).toBe(end);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
