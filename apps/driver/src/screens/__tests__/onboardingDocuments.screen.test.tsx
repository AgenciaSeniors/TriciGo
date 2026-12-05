// ============================================================
// Driver onboarding, documents step (app/onboarding/documents.tsx): a photo the
// picker cannot use.
//
// Sentry TRICIGO-MOBILE-14: on iPhone, a photo kept in iCloud that the phone could
// not download made expo-image-picker reject with "Failed to read picked image".
// The tile's picker runs from a tap that nobody awaits, so the rejection went
// nowhere: the picker closed and the tile stayed as it was. One driver tried 19
// times. Now the tile says what happened.
//
// On Android the same throw also left the camera-recovery marker set, and the next
// launch reported a process death that never happened (TRICIGO-MOBILE-1B).
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { act } from 'react';
import { useAuthStore } from '@/stores/auth.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import DocumentsScreen from '../../../app/onboarding/documents';

const MARKER_KEY = '@tricigo/pending-picker-flow';
// Under the 5 s test timeout, so a screen that never shows the error fails its assertion
// instead of timing out and leaving the next test a half-cleaned screen.
const WAIT_MS = 2000;

// What expo-image-picker 55 throws on iOS for a photo in iCloud, as Sentry recorded it.
function iCloudPhotoError(): Error {
  const err = new Error(
    'Failed to read picked image\n→ Caused by: No se puede cargar una representación del tipo public.jpeg',
  );
  (err as Error & { code: string }).code = 'ERR_FAILED_TO_READ_IMAGE';
  return err;
}

beforeEach(() => {
  const backend = installFakeSupabase();
  // The screen marks the documents already on the server as uploaded: none yet.
  backend.onPath('/rest/v1/driver_documents', (req) => emptyRestResponse(req));
  useOnboardingStore.getState().reset();
  useOnboardingStore.setState({ driverProfileId: 'profile-1' });
  useAuthStore.getState().setUser({ id: 'user-1', full_name: 'Ana Pérez' } as never);
});

/**
 * Taps the national ID tile and picks "Foto / Galería" in the upload-method dialog.
 * The dialog's texts are `defaultValue`s, with no key in the locale files.
 */
async function pickNationalIdFromGallery() {
  await press(getButton(tr('onboarding.national_id', { ns: 'driver' })));
  const dialog = vi.mocked(Alert.alert).mock.calls.at(-1);
  expect(dialog?.[0]).toBe('Método de subida');
  const gallery = dialog?.[2]?.find((b) => b.text === 'Foto / Galería');
  expect(gallery?.onPress).toBeTypeOf('function');
  await act(async () => {
    gallery!.onPress!();
  });
}

describe('onboarding documents: the picker cannot use the photo', () => {
  it('says the photo could not be opened, and how to get it, for a photo in iCloud', async () => {
    vi.mocked(ImagePicker.launchImageLibraryAsync).mockImplementationOnce(() => Promise.reject(iCloudPhotoError()));
    await renderScreen(DocumentsScreen);

    await pickNationalIdFromGallery();

    await waitFor(() => expect(screenText()).toContain(tr('errors.photo_unreadable')), WAIT_MS);
    expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledTimes(1);
  });

  it('says the picker failed for any other picker error', async () => {
    vi.mocked(ImagePicker.launchImageLibraryAsync).mockImplementationOnce(() =>
      Promise.reject(new Error('Failed to parse PhotoPicker result')),
    );
    await renderScreen(DocumentsScreen);

    await pickNationalIdFromGallery();

    await waitFor(() => expect(screenText()).toContain(tr('errors.photo_picker_failed')), WAIT_MS);
    expect(screenText()).not.toContain(tr('errors.photo_unreadable'));
  });

  it('clears the camera-recovery marker when the picker throws', async () => {
    let markerDuringLaunch: string | null = null;
    vi.mocked(ImagePicker.launchImageLibraryAsync).mockImplementationOnce(async () => {
      markerDuringLaunch = await AsyncStorage.getItem(MARKER_KEY);
      throw iCloudPhotoError();
    });
    await renderScreen(DocumentsScreen);

    await pickNationalIdFromGallery();

    await waitFor(() => expect(screenText()).toContain(tr('errors.photo_unreadable')), WAIT_MS);
    // Marked while the picker was open (the screen tests run as Android)…
    expect(JSON.parse(markerDuringLaunch ?? 'null')).toMatchObject({
      flow: 'onboarding-doc',
      meta: { docType: 'national_id' },
    });
    // …and cleared after it threw, so the next launch does not report a process death.
    expect(await AsyncStorage.getItem(MARKER_KEY)).toBeNull();
  });

  it('a picker the person cancels shows no error', async () => {
    await renderScreen(DocumentsScreen);

    await pickNationalIdFromGallery();
    await waitFor(() => expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledTimes(1), WAIT_MS);

    expect(screenText()).not.toContain(tr('errors.photo_picker_failed'));
    expect(screenText()).not.toContain(tr('errors.photo_unreadable'));
    expect(await AsyncStorage.getItem(MARKER_KEY)).toBeNull();
  });
});
