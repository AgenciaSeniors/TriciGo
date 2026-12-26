// Edit profile (app/profile/edit.tsx): a photo the picker cannot read.
//
// Sentry keeps what goes to the console as breadcrumbs, and on Android the picker's message names
// the file. The screen may log only the error's code (cross-review of PR 1348, TG53-05).
import { beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import EditProfileScreen from '../../../app/profile/edit';

const LABEL = '[ProfileEdit] Image pick failed:';

beforeEach(() => {
  installFakeSupabase();
  useAuthStore.getState().setUser({ id: 'user-1', full_name: 'Ana Pérez' } as never);
});

it('says the photo could not be opened and logs the code, not the path of the file', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(ImagePicker.launchImageLibraryAsync).mockImplementationOnce(() =>
    Promise.reject(
      Object.assign(new Error("Failed to read a file 'file:///cache/ana.jpg"), { code: 'ERR_FAILED_TO_READ_FILE' }),
    ),
  );
  await renderScreen(EditProfileScreen);

  await press(getByText(tr('profile.change_photo')));
  const gallery = vi.mocked(Alert.alert).mock.calls.at(-1)?.[2]?.find((b) => b.text === tr('profile.choose_photo'));
  await act(async () => {
    gallery!.onPress!();
  });

  await waitFor(() => expect(vi.mocked(Alert.alert).mock.calls.at(-1)?.[1]).toBe(tr('errors.photo_unreadable')), 2000);
  const calls = log.mock.calls.filter((c) => c[0] === LABEL);
  log.mockRestore();
  expect(calls).toEqual([[LABEL, 'ERR_FAILED_TO_READ_FILE']]);
});

// Seen on the emulator (P20): it was 72 by 18 to the touch.
it('"Cambiar foto" is a button as tall as a finger', async () => {
  await renderScreen(EditProfileScreen);
  const button = getButton(tr('profile.change_photo'));
  expect(parseFloat(getComputedStyle(button).minHeight)).toBeGreaterThanOrEqual(44);
});
