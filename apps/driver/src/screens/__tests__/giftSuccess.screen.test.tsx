// ============================================================
// A gift that went through (TG-457): the mark shows for a moment and the screen
// closes by itself. A touch closes it at once, with reduce motion there is
// nothing to wait for, and the gift is sent once.
// ============================================================

import { act } from 'react';
import { AccessibilityInfo } from 'react-native';
import { router } from 'expo-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { navigation, setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { resetMotionForTests, startMotion, SUCCESS_OVERLAY_MS } from '@tricigo/ui/motion';
import { useAuthStore } from '@/stores/auth.store';
import GiftScreen from '../../../app/wallet/gift';

// The camera and the QR drawing are native.
vi.mock('@/components/GiftQrScanner', () => ({ GiftQrScanner: () => null }));

const USER = '00000000-0000-4000-8000-00000000d001';
const FRIEND = '00000000-0000-4000-8000-00000000d002';
let backend: FakeSupabase;

const sentGifts = () => backend.requests.filter((r) => r.path.includes('/rpc/send_gift'));
const overlay = () => document.body.querySelector<HTMLElement>('[data-testid="success-overlay"]');

async function sendGift(reduceMotion: boolean) {
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduceMotion);
  await act(async () => { startMotion(); });
  await renderScreen(GiftScreen);
  await waitFor(() => expect(screenText()).toContain('Ana Friend'), 3000);
  await typeInto(getField('0'), '100');
  await press(getButton(tr('gift.send')));
}

beforeEach(async () => {
  resetMotionForTests();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance: 14805, held_balance: 0 }]));
  backend.onPath('/rest/v1/rpc/get_or_create_referral_code', () => json('QAMOTO73'));
  backend.onPath('/rest/v1/rpc/find_user_by_gift_code', () => json([{ id: FRIEND, full_name: 'Ana Friend' }]));
  backend.onPath('/rest/v1/rpc/send_gift', () => json('00000000-0000-4000-8000-0000000000aa'));
  useAuthStore.setState({ user: { id: USER } as never });
  await backend.signIn({ id: USER });
  setSearchParams({ code: 'FRIEND01' });
  vi.mocked(router.canGoBack).mockReturnValue(true);
  navigation.isFocused.mockReturnValue(true);
});

afterEach(() => { vi.restoreAllMocks(); resetMotionForTests(); });

describe('driver gift sent', () => {
  it('shows the mark, then closes the screen by itself', async () => {
    await sendGift(false);
    await waitFor(() => expect(overlay()).not.toBeNull(), 2000);
    expect(overlay()!.textContent).toContain(tr('gift.success_title'));
    expect(router.back).not.toHaveBeenCalled();
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1), SUCCESS_OVERLAY_MS + 2000);
    expect(sentGifts()).toHaveLength(1);
  });

  it('a touch closes it at once, and pressing Send again underneath sends nothing', async () => {
    await sendGift(false);
    await waitFor(() => expect(overlay()).not.toBeNull(), 2000);
    await press(queryAllButtons(tr('gift.send'))[0]!);
    await act(async () => { overlay()!.click(); });
    expect(router.back).toHaveBeenCalledTimes(1);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, SUCCESS_OVERLAY_MS + 100)); });
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(sentGifts()).toHaveLength(1);
  });

  it('with reduce motion the screen closes as soon as the gift is sent', async () => {
    await sendGift(true);
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1), 2000);
    expect(overlay()).toBeNull();
    expect(sentGifts()).toHaveLength(1);
  });

  it.each([['with the mark', false], ['with reduce motion', true]])('opened from a gift QR with the app closed, it goes to the wallet (%s)', async (_name, reduceMotion) => {
    vi.mocked(router.canGoBack).mockReturnValue(false);
    await sendGift(reduceMotion);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)/wallet'), SUCCESS_OVERLAY_MS + 2000);
    expect(router.back).not.toHaveBeenCalled();
  });

  it('left open under another screen, it closes nothing and is clean on the way back', async () => {
    await sendGift(false);
    await waitFor(() => expect(overlay()).not.toBeNull(), 2000);
    navigation.isFocused.mockReturnValue(false);
    await waitFor(() => expect(overlay()).toBeNull(), SUCCESS_OVERLAY_MS + 2000);
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    expect((getField('0') as HTMLInputElement).value).toBe('');
    expect(isDisabled(getButton(tr('gift.send')))).toBe(true);
  });

  it('a gift that failed shows no mark and stays on the screen', async () => {
    backend.onPath('/rest/v1/rpc/send_gift', () => json({ code: 'P0001', message: 'Saldo insuficiente' }, { status: 400 }));
    await sendGift(false);
    await waitFor(() => expect(sentGifts().length).toBeGreaterThan(0), 2000);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
    expect(overlay()).toBeNull();
    expect(router.back).not.toHaveBeenCalled();
  });
});
