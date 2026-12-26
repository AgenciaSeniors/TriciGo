// ============================================================
// "Eliminar cuenta" in the driver's settings (TG-150).
//
// On Android the button did nothing since April: it asked `if (Alert.prompt)`, and React Native has that
// function on Android too, only empty. Google Play wants the account to be deletable inside the app. The
// typed confirmation is now a sheet of ours, the same on both systems. These tests run as Android.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as AppleAuthentication from 'expo-apple-authentication';
import { router } from 'expo-router';
import { getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { bufferLocation, getBufferCount, newClientEventId } from '@/services/locationBuffer';
import SettingsScreen from '../../../app/profile/settings';
import '@/lib/chatOutbox';

vi.mock('@/hooks/useNotifications', () => ({ resolveExpoPushToken: vi.fn(), registerPushTokenForUser: vi.fn() }));
vi.mock('../../../modules/driver-overlay', () => ({ default: { canDrawOverlays: () => true }, isDriverOverlayAvailable: false }));
vi.mock('@/lib/overlayPrompt', () => ({ isXiaomiPhone: () => false, openXiaomiPermissions: async () => undefined }));

let backend: FakeSupabase;
const deletions = () => backend.requests.filter((r) => r.path.startsWith('/functions/v1/delete-account'));

/** The sheet's own button: the last one with that name, over the one that opened it. */
const confirmButton = () => {
  const all = Array.from(document.querySelectorAll<HTMLElement>('[role="button"],button'))
    .filter((b) => b.textContent?.trim() === tr('profile.delete_account'));
  expect(all).toHaveLength(2);
  return all[1]!;
};

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', () => json([]));
  backend.onPath('/auth/v1/', () => json({}));
  backend.onFunction('delete-account', () => json({ success: true }));
  await backend.signIn({ id: '11111111-1111-4111-8111-111111111111' });
  useAuthStore.setState({
    user: { id: '11111111-1111-4111-8111-111111111111', role: 'driver' } as never,
    isAuthenticated: true,
    isLoading: false,
  });
});

async function openSheet() {
  await renderScreen(SettingsScreen);
  await press(getButton(tr('profile.delete_account')));
}

describe('deleting the driver account', () => {
  it('asks to type the word, and sends nothing until it is there', async () => {
    await openSheet();
    expect(screenText()).toContain(tr('profile.delete_account_confirm_msg'));
    expect(isDisabled(confirmButton())).toBe(true);

    await typeInto(getField(tr('profile.delete_account_type')), 'elimina');
    expect(isDisabled(confirmButton())).toBe(true);
    expect(deletions()).toHaveLength(0);
  });

  it('deletes once, even with two taps, and goes to the login', async () => {
    await openSheet();
    await typeInto(getField(tr('profile.delete_account_type')), ' eliminar ');
    const confirm = confirmButton();
    confirm.click();
    confirm.click();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(auth)/login'), 3000);
    expect(deletions()).toHaveLength(1);
    expect(deletions()[0]!.body).toEqual({});
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('a refusal of the server stays on screen, and the account stays', async () => {
    const reason = 'Tienes un viaje en curso. Termínalo antes de eliminar tu cuenta.';
    backend.onFunction('delete-account', () => json({ error: 'deletion_active_ride', message: reason }, { status: 409 }));
    await openSheet();
    await typeInto(getField(tr('profile.delete_account_type')), 'ELIMINAR');
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(reason), 3000);
    expect(router.replace).not.toHaveBeenCalled();
  });

  // TG-477: the trip points that could not go out are where this person was.
  it('takes its trip points off the phone, and keeps them when the server refuses', async () => {
    const driverId = '22222222-2222-4222-8222-222222222477';
    await backend.signIn({ id: '11111111-1111-4111-8111-111111111111' });
    useDriverStore.setState({ profile: { id: driverId, user_id: '11111111-1111-4111-8111-111111111111' } as never });
    bufferLocation({
      latitude: 23.13, longitude: -82.35, heading: null, speed: null, accuracy: 5, timestamp: Date.now(),
      rideId: '33333333-3333-4333-8333-333333333477', driverId, clientEventId: newClientEventId(),
    });
    backend.onFunction('delete-account', () => json({ error: 'deletion_debt', message: 'Tienes una deuda.' }, { status: 409 }));
    await openSheet();
    await typeInto(getField(tr('profile.delete_account_type')), 'ELIMINAR');
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain('Tienes una deuda.'), 3000);
    expect(getBufferCount()).toBe(1);

    backend.onFunction('delete-account', () => json({ success: true }));
    await press(confirmButton());
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(auth)/login'), 3000);
    expect(getBufferCount()).toBe(0);
  });

  // Codex, chat-queue-everywhere-v3 (B3): the session can end before the answer to the deletion arrives.
  it('takes them off too when the sign-out came first, and leaves those of another account', async () => {
    const me = { id: '44444444-4444-4444-8444-444444444477', user_id: '11111111-1111-4111-8111-111111111111' };
    const other = { id: '55555555-5555-4555-8555-555555555477', user_id: '66666666-6666-4666-8666-666666666477' };
    const point = (driverId: string) => ({
      latitude: 23.13, longitude: -82.35, heading: null, speed: null, accuracy: 5, timestamp: Date.now(),
      rideId: '33333333-3333-4333-8333-333333333477', driverId, clientEventId: newClientEventId(),
    });
    await backend.signIn({ id: me.user_id });
    useDriverStore.setState({ profile: other as never });
    useDriverStore.setState({ profile: me as never });
    bufferLocation(point(other.id));
    bufferLocation(point(me.id));
    const kept = async () => (JSON.parse((await AsyncStorage.getItem('@tricigo/location-buffer')) ?? '[]') as { driverId: string }[]).map((p) => p.driverId);
    backend.onFunction('delete-account', () => {
      useDriverStore.getState().reset(); // what SIGNED_OUT does (useAuthInit)
      return json({ success: true });
    });
    await openSheet();
    await typeInto(getField(tr('profile.delete_account_type')), 'ELIMINAR');
    await press(confirmButton());
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(auth)/login'), 3000);
    expect(getBufferCount()).toBe(1);
    expect(await kept()).toEqual([other.id]);
    // The background task can still have one of theirs on its way.
    bufferLocation(point(me.id));
    expect(getBufferCount()).toBe(1);
  });

  // Codex, chat-queue-everywhere-v4 (B1): the account was deleted and what the phone kept of it stayed.
  it.each([
    { reads: 'fail for a moment', ms: 100, deleted: true, ids: ['7', '8'] },
    { reads: 'keep failing', ms: 60_000, deleted: false, ids: ['9', 'a'] },
  ])('the reads of the session $reads: messages and trip points go away only with the account', async ({ ms, deleted, ids }) => {
    const me = '11111111-1111-4111-8111-111111111111';
    const other = '66666666-6666-4666-8666-666666666477';
    const [mine, theirs] = ids.map((n) => `${n}7777777-7777-4777-8777-777777777477`) as [string, string];
    const message = (senderId: string) => ['@tricigo/chat_outgoing_queue', senderId, 'ride-1', 'local-1'].join(':');
    await AsyncStorage.multiSet([me, other].map((senderId) => [
      message(senderId),
      JSON.stringify({ localId: 'local-1', rideId: 'ride-1', senderId, body: 'Ya llego', queuedAt: 1 }),
    ] as [string, string]));
    useDriverStore.setState({ profile: { id: theirs, user_id: other } as never });
    useDriverStore.setState({ profile: { id: mine, user_id: me } as never });
    const before = getBufferCount();
    for (const driverId of [theirs, mine]) {
      bufferLocation({
        latitude: 23.13, longitude: -82.35, heading: null, speed: null, accuracy: 5, timestamp: Date.now(),
        rideId: '33333333-3333-4333-8333-333333333477', driverId, clientEventId: newClientEventId(),
      });
    }
    expect(getBufferCount()).toBe(before + 2);
    await openSheet();
    await typeInto(getField(tr('profile.delete_account_type')), 'ELIMINAR');
    backend.failSessionReads(ms);
    await press(confirmButton());
    if (deleted) await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(auth)/login'), 5000);
    else await waitFor(() => expect(screenText()).toContain(tr('profile.delete_account_error')), 5000);

    expect(deletions()).toHaveLength(deleted ? 1 : 0);
    expect(getBufferCount()).toBe(before + (deleted ? 1 : 2));
    const kept = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith('@tricigo/chat_outgoing_queue:'));
    expect(kept.sort()).toEqual((deleted ? [other] : [me, other]).map(message));
    if (deleted) {
      const points = JSON.parse((await AsyncStorage.getItem('@tricigo/location-buffer')) ?? '[]') as { driverId: string }[];
      expect(points.map((p) => p.driverId)).toContain(theirs);
      expect(points.map((p) => p.driverId)).not.toContain(mine);
    }
  });

  it('cancelling sends nothing and forgets the word', async () => {
    await openSheet();
    await typeInto(getField(tr('profile.delete_account_type')), 'ELIMINAR');
    expect(isDisabled(confirmButton())).toBe(false);
    await press(getButton(tr('cancel')));

    // jsdom never ends the closing animation, so the sheet is still drawn.
    expect(isDisabled(confirmButton())).toBe(true);
    expect(deletions()).toHaveLength(0);
  });
});

// Apple wants its permission revoked when the account is deleted: the server needs a code of Apple's sheet.
describe('deleting a driver account that signs in with Apple', () => {
  beforeEach(async () => {
    await backend.signIn({ id: '11111111-1111-4111-8111-111111111111', providers: ['phone', 'apple'] });
  });
  async function confirmWord() {
    await openSheet();
    await typeInto(getField(tr('profile.delete_account_type')), 'ELIMINAR');
    await press(confirmButton());
  }
  const answerAlert = async (style: string) => {
    const buttons = vi.mocked(Alert.alert).mock.calls.at(-1)![2] as { style?: string; onPress: () => void }[];
    await act(async () => buttons.find((b) => b.style === style)!.onPress());
  };

  it('sends the code of the Apple sheet, with no other question', async () => {
    backend.onFunction('delete-account', () => json({ success: true, apple: 'revoked' }));
    vi.mocked(AppleAuthentication.isAvailableAsync).mockResolvedValueOnce(true);
    vi.mocked(AppleAuthentication.signInAsync).mockResolvedValueOnce({ authorizationCode: 'c.0.abc' } as never);
    await confirmWord();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(auth)/login'), 3000);
    expect(deletions()[0]!.body).toEqual({ apple: { code: 'c.0.abc', app: 'driver' } });
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('says how to remove TriciGo from Apple when the server could not, or does not know how yet', async () => {
    vi.mocked(AppleAuthentication.isAvailableAsync).mockResolvedValueOnce(true);
    vi.mocked(AppleAuthentication.signInAsync).mockResolvedValueOnce({ authorizationCode: 'c.0.abc' } as never);
    await confirmWord();
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith(tr('profile.apple_revoke_title'), tr('profile.apple_revoke_after')), 3000);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(auth)/login'), 3000);
    expect(deletions()).toHaveLength(1);
  });

  it('with the Apple sheet closed, says how to remove TriciGo there, and stopping keeps the account', async () => {
    vi.mocked(AppleAuthentication.isAvailableAsync).mockResolvedValueOnce(true);
    await confirmWord();
    await waitFor(
      () => expect(Alert.alert).toHaveBeenCalledWith(tr('profile.apple_revoke_title'), tr('profile.apple_revoke_msg'), expect.any(Array), expect.any(Object)),
      3000,
    );
    await answerAlert('cancel');
    await waitFor(() => expect(isDisabled(confirmButton())).toBe(false), 3000);
    expect(deletions()).toHaveLength(0);
    expect(router.replace).not.toHaveBeenCalled();

    await press(confirmButton());
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(2), 3000);
    await answerAlert('destructive');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(auth)/login'), 3000);
    expect(deletions()).toHaveLength(1);
    expect(deletions()[0]!.body).toEqual({});
  });
});
