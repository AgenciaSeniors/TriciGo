// ============================================================
// Forms of the driver with a list of their own, with the keyboard of an Android phone open (TG-479).
//
// Seen on the emulator at 360 dp: in the sign-up, "Código de invitación" was covered whole while the
// driver typed it, with no way to bring it up, and "Siguiente" stayed under the keyboard in the two
// steps. In "Recargar" the amount was cut on tapping it, and "Pagar con tarjeta" was under it: there
// the button is under the list and not at its end (TG-491), so the list gets shorter instead of longer.
//
// The sign-up is also where an influencer's code is typed.
// ============================================================

import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { fakeKeyboard, KEYBOARD_HEIGHT, layOutField, layoutChanged, listOf, NAVIGATION_BAR, pagesWithTheirOwnList, roomAtTheEnd, type FakeKeyboard } from '@tricigo/screen-test/android-keyboard';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { SCREEN_HEADER_TOP } from '@tricigo/theme';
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
/** In the personal data, "Aplicar código" too: 13 + 16 + 8 + 40 points under the code, and air. */
const APPLY = 90;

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

/**
 * Each page, a field of it, the button at its end, what the list starts and ends with (keyboard closed)
 * and what shows under the field.
 */
const PAGES = [
  { page: 'the personal data of the sign-up', file: 'app/onboarding/personal-info.tsx', open: personalInfo, button: 'Siguiente', start: 0, end: 40 + NAVIGATION_BAR, under: APPLY },
  { page: 'the vehicle of the sign-up', file: 'app/onboarding/vehicle-info.tsx', open: vehicleInfo, button: 'Siguiente', start: 0, end: 40 + NAVIGATION_BAR, under: AIR },
  { page: '"Enviar regalo"', file: 'app/wallet/gift.tsx', open: gift, button: tr('gift.send'), start: 0, end: NAVIGATION_BAR, under: AIR },
];

/** "Recargar" keeps its button in view under the list, and has its own checks below. */
const RECHARGE = 'app/wallet/recharge.tsx';
/** Looked at elsewhere: a sheet that asks for it only on iOS (cancelTripSheet.screen.test.tsx, TG-150). */
const IOS_ONLY = ['src/components/trip/CancelTripSheet.tsx'];

// A page not in the list above is not looked at with its own padding.
it('every page of the app with a list of its own is here', () => {
  keyboard = fakeKeyboard();
  expect(pagesWithTheirOwnList(resolve(__dirname, '../../..'))).toEqual([RECHARGE, ...PAGES.map(({ file }) => file), ...IOS_ONLY].sort());
});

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

  it.each(PAGES)('the field of $page comes up over it', async ({ open, start, under }) => {
    const field = await open();
    const scrollTo = layOutField(field, { ...LIST, top: 600, height: 48 });
    await keyboard.open(field);
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);
    expect(scrollTo.mock.calls).toEqual([[{ y: start + 600 + 48 + under - FREE, animated: true }]]);
  });

  it.each(PAGES)('and so does the next field of $page', async ({ open, start, under }) => {
    const field = await open();
    // The first one was in view.
    const before = layOutField(field, { ...LIST, top: 100, height: 48 });
    await keyboard.open(field);
    await new Promise((r) => { setTimeout(r, 150); });
    expect(before).not.toHaveBeenCalled();

    const scrollTo = layOutField(field, { ...LIST, top: 640, height: 48 });
    await act(async () => { field.focus(); });
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);
    expect(scrollTo.mock.calls).toEqual([[{ y: start + 640 + 48 + under - FREE, animated: true }]]);
  });
});

describe('"Recargar", with "Pagar con tarjeta" under the list (TG-491)', { timeout: 30_000 }, () => {
  /** The list ends over the button, and the view of both ends over the keyboard: nothing of it is covered. */
  const SHORT_LIST = { listTop: 80, listHeight: 300 };
  const START = SCREEN_HEADER_TOP;
  const pay = () => getButton(tr('wallet.pay_with_card', { ns: 'driver' }));
  const frameOf = (list: Element) => list.parentElement as HTMLElement;

  it('on Android the button and the end of the list stay over the keyboard, and go back', async () => {
    keyboard = fakeKeyboard();
    const field = await recharge();
    const list = listOf(field);
    expect(list.contains(pay())).toBe(false);
    expect(frameOf(list).contains(pay())).toBe(true);
    expect(frameOf(list).style.paddingBottom).toBe('');
    await keyboard.open(field);
    expect(frameOf(list).style.paddingBottom).toBe(`${KEYBOARD_HEIGHT}px`);
    // One piece makes the room. With the other one too, the form ended in an empty stretch.
    expect(roomAtTheEnd(list)).toBe(16);
    await keyboard.close();
    expect(frameOf(list).style.paddingBottom).toBe('');
  });

  it.each(['android', 'ios'] as const)('the amount comes up over the button on %s', async (os) => {
    keyboard = fakeKeyboard(os);
    const field = await recharge();
    const scrollTo = layOutField(field, { ...SHORT_LIST, top: 600, height: 48 });
    await keyboard.open(field);
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);
    expect(scrollTo.mock.calls).toEqual([[{ y: START + 600 + 48 + AIR - SHORT_LIST.listHeight, animated: true }]]);
  });

  it('on Android an amount in view does not move the page, and coming back to it once it is not does', async () => {
    keyboard = fakeKeyboard();
    const field = await recharge();
    const before = layOutField(field, { ...SHORT_LIST, top: 100, height: 48 });
    await keyboard.open(field);
    await new Promise((r) => { setTimeout(r, 150); });
    expect(before).not.toHaveBeenCalled();

    const scrollTo = layOutField(field, { ...SHORT_LIST, top: 640, height: 48 });
    await act(async () => { field.focus(); });
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);
    expect(scrollTo.mock.calls).toEqual([[{ y: START + 640 + 48 + AIR - SHORT_LIST.listHeight, animated: true }]]);
  });
});

describe('the personal data of the sign-up, on Android', { timeout: 30_000 }, () => {
  beforeEach(() => { keyboard = fakeKeyboard(); });

  it('"Aplicar código" comes up too when it appears under the code being typed', async () => {
    const field = await personalInfo();
    const scrollTo = layOutField(field, { ...LIST, top: 600, height: 24 });
    await keyboard.open(field);
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);

    await typeInto(field, 'MOTORENKO');
    expect(listOf(field).contains(getButton(tr('profile.referral_apply')))).toBe(true);
    scrollTo.mockClear();
    await layoutChanged(field);
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);
    const endOfTheRoom = scrollTo.mock.calls[0]![0].y + FREE;
    expect(endOfTheRoom).toBeGreaterThanOrEqual(600 + 24 + 13 + 16 + 8 + 40);
  });

  it('"Siguiente" with an error above goes to it, and the keyboard does not bring the page back', async () => {
    const PHONE = tr('onboarding.phone', { ns: 'driver' });
    useAuthStore.getState().setUser({ ...DRIVER, phone: null } as unknown as User);
    useOnboardingStore.getState().setPersonalInfo({
      full_name: 'Conductor Prueba', phone: '123', email: 'conductor@example.com', identity_number: '00010100000',
      province: 'la_habana', municipality: 'playa', address: 'Calle 23', has_criminal_record: false, criminal_record_details: '',
    });
    const code = await personalInfo();
    await keyboard.open(code);
    const phone = getField(PHONE);
    // The page as it is left at its end: the phone starts 300 points down, and its block 280.
    const scrollTo = layOutField(phone, { ...LIST, top: 300, height: 48 });
    for (let node = phone.parentElement; node && node !== listOf(phone); node = node.parentElement) {
      (node as unknown as { measureLayout: unknown }).measureLayout = (_to: unknown, ok: (...n: number[]) => void) => ok(16, 280, 328, 80);
    }
    await press(getButton('Siguiente'));
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);
    expect(document.activeElement).toBe(phone);
    await new Promise((r) => { setTimeout(r, 200); });
    expect(scrollTo.mock.calls).toEqual([[{ y: 280 - 24, animated: true }]]);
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

// The window that asks for the SMS code of the sign-up, for a driver who came in with Google or Apple.
// It is a Modal over the page, and nothing moved it: «Cambiar número» stayed under the keyboard.
describe('Android, the window of the SMS code of the sign-up', { timeout: 30_000 }, () => {
  /** The view that keeps its content over the keyboard, around the list of the window. */
  const frameOf = (field: Element) => listOf(field).parentElement as HTMLElement;

  it('leaves the keyboard its room, and everything in it can be reached', async () => {
    keyboard = fakeKeyboard();
    useAuthStore.getState().setUser({ ...DRIVER, phone: null } as unknown as User);
    useOnboardingStore.getState().setPersonalInfo({
      full_name: 'Conductor Prueba', phone: '', email: '', identity_number: '85010112345',
      province: 'La Habana', municipality: 'Playa', address: 'Calle 23', has_criminal_record: false, criminal_record_details: '',
    });
    backend.onFunction('send-sms-otp', () => json({ success: true }));
    await renderScreen(PersonalInfoScreen);
    await typeInto(getField('5XXXXXXX o 6XXXXXXX'), '50000044');
    await press(getButton('Siguiente'));
    const code = await waitFor(() => getField('000000'), 3000);

    const list = listOf(code);
    for (const name of [tr('auth.verify'), tr('auth.change_number')]) expect(list.contains(getButton(name))).toBe(true);
    expect(frameOf(code).style.paddingBottom).toBe('');
    await keyboard.open(code);
    expect(frameOf(code).style.paddingBottom).toBe(`${KEYBOARD_HEIGHT}px`);
    // The bar under the screen, which the keyboard does not count.
    expect(parseFloat(getComputedStyle(list.firstElementChild!).paddingBottom)).toBe(24 + NAVIGATION_BAR);
    await keyboard.close();
    expect(frameOf(code).style.paddingBottom).toBe('');
  });
});
