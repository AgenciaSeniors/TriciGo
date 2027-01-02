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
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { getButton, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { i18n } from '@tricigo/i18n';
import { driverService } from '@tricigo/api';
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

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  // The screen marks the documents already on the server as uploaded: none yet.
  backend.onPath('/rest/v1/driver_documents', (req) => emptyRestResponse(req));
  useOnboardingStore.getState().reset();
  useOnboardingStore.setState({ driverProfileId: 'profile-1' });
  useAuthStore.getState().setUser({ id: 'user-1', full_name: 'Ana Pérez' } as never);
});

async function chooseUploadOption(label: string) {
  const dialog = vi.mocked(Alert.alert).mock.calls.at(-1);
  const button = dialog?.[2]?.find((item) => item.text === label);
  expect(button?.onPress).toBeTypeOf('function');
  await act(async () => {
    // Dispatch the tap without waiting for a deferred upload to finish.
    void button!.onPress!();
  });
}

async function pickNationalId(source: 'gallery' | 'camera' | 'pdf') {
  await press(getButton(tr('onboarding.national_id', { ns: 'driver' })));
  if (source === 'pdf') {
    await chooseUploadOption(tr('onboarding.upload_pdf', { ns: 'driver' }));
    return;
  }
  await chooseUploadOption(tr('onboarding.upload_photo', { ns: 'driver' }));
  await chooseUploadOption(tr(source === 'camera' ? 'onboarding.take_photo' : 'onboarding.pick_from_gallery', { ns: 'driver' }));
}
const pickNationalIdFromGallery = () => pickNationalId('gallery');

/** Every required document is on the server, but the answer waits until the returned function runs. */
function slowServerWithEveryDocument(): () => void {
  let answer!: () => void;
  const released = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const rows = ['national_id', 'selfie', 'drivers_license', 'vehicle_registration', 'vehicle_photo'].map((type) => ({
    id: `doc-${type}`,
    driver_id: 'profile-1',
    document_type: type,
    file_name: `${type}.jpg`,
    mime_type: 'image/jpeg',
    uploaded_at: '2026-12-01T12:00:00Z',
  }));
  backend.onPath('/rest/v1/driver_documents', async (req) => {
    await released;
    return restRowsResponse(req, rows);
  });
  return answer;
}
const nationalId = () => useOnboardingStore.getState().documents.find((d) => d.document_type === 'national_id')!;

describe('onboarding documents: required files and camera', { timeout: 30_000 }, () => {
  it('explains why Next is disabled and offers the rear camera for identity documents', async () => {
    await renderScreen(DocumentsScreen);
    expect(isDisabled(getButton(tr('next')))).toBe(true);
    // TG-100: the reason sits under the disabled button and names the documents.
    expect(screenText()).toContain('Falta subir: Carné de identidad, Selfie de verificación, Licencia de conducción, Matrícula del vehículo, Foto del vehículo.');

    await pickNationalId('camera');
    await waitFor(() => expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith(
      expect.objectContaining({ cameraType: ImagePicker.CameraType.back }),
    ), WAIT_MS);
    expect(ImagePicker.launchImageLibraryAsync).not.toHaveBeenCalled();
  });
});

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

// Cross-review of PR 1348 (TG53-01): the tiles take taps while the documents on the server are still
// loading, and hydration skips a draft that holds an error. A failed pick kept in the draft left a
// document that was already uploaded as missing, with "Siguiente" disabled.
describe('onboarding documents: a failed pick while the uploaded ones are loading', () => {
  it('a photo that cannot be read keeps its notice and the document counts as uploaded', async () => {
    const answer = slowServerWithEveryDocument();
    vi.mocked(ImagePicker.launchImageLibraryAsync).mockImplementationOnce(() => Promise.reject(iCloudPhotoError()));
    await renderScreen(DocumentsScreen);
    await pickNationalIdFromGallery();
    await waitFor(() => expect(screenText()).toContain(tr('errors.photo_unreadable')), WAIT_MS);
    expect(isDisabled(getButton(tr('next')))).toBe(true);

    answer();

    await waitFor(() => expect(isDisabled(getButton(tr('next')))).toBe(false), WAIT_MS);
    expect(nationalId().uploaded).toBe(true);
    expect(screenText()).toContain(tr('errors.photo_unreadable'));
  });

  it('a file picker that fails does not hide the uploaded document either', async () => {
    const answer = slowServerWithEveryDocument();
    vi.mocked(DocumentPicker.getDocumentAsync).mockImplementationOnce(() => Promise.reject(new Error('No file app')));
    await renderScreen(DocumentsScreen);
    await pickNationalId('pdf');
    await waitFor(() => expect(screenText()).toContain('No file app'), WAIT_MS);

    answer();

    await waitFor(() => expect(isDisabled(getButton(tr('next')))).toBe(false), WAIT_MS);
    expect(screenText()).toContain('No file app');
  });

  it('the notice goes away once a photo is accepted', async () => {
    vi.mocked(ImagePicker.launchImageLibraryAsync)
      .mockImplementationOnce(() => Promise.reject(iCloudPhotoError()))
      .mockImplementationOnce(
        async () => ({ canceled: false, assets: [{ uri: 'file:///photo.jpg', width: 10, height: 10 }] }) as never,
      );
    await renderScreen(DocumentsScreen);
    await pickNationalIdFromGallery();
    await waitFor(() => expect(screenText()).toContain(tr('errors.photo_unreadable')), WAIT_MS);

    await pickNationalIdFromGallery();

    await waitFor(() => expect(nationalId().uri).not.toBe(''), WAIT_MS);
    await waitFor(() => expect(screenText()).not.toContain(tr('errors.photo_unreadable')), WAIT_MS);
  });
});

// Cross-review of PR 1348, round 2: the tile takes taps while its document uploads, so a pick can fail
// first and the upload after it. The tile has to show the last thing that went wrong.
describe('onboarding documents: an upload that fails after a failed pick', () => {
  it('shows the upload failure, not the earlier pick failure', async () => {
    let failUpload!: (err: Error) => void;
    const upload = vi.spyOn(driverService, 'uploadDocument').mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          failUpload = reject;
        }),
    );
    vi.mocked(ImagePicker.launchImageLibraryAsync).mockImplementationOnce(
      async () => ({ canceled: false, assets: [{ uri: 'file:///photo.jpg', width: 10, height: 10 }] }) as never,
    );
    vi.mocked(DocumentPicker.getDocumentAsync).mockImplementationOnce(() => Promise.reject(new Error('No file app')));
    await renderScreen(DocumentsScreen);
    await pickNationalIdFromGallery();
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1), WAIT_MS);
    await pickNationalId('pdf');
    await waitFor(() => expect(screenText()).toContain('No file app'), WAIT_MS);

    await act(async () => failUpload(new Error('connection lost')));

    await waitFor(() => expect(screenText()).toContain(tr('onboarding.error_upload_failed', { ns: 'driver' })), WAIT_MS);
    expect(screenText()).not.toContain('No file app');
    upload.mockRestore();
  });
});

// Cross-review of PR 1348 (TG53-05): Sentry keeps what goes to the console as breadcrumbs, and on
// Android the picker's message names the file. Only the error's code may be logged.
describe('onboarding documents: what a failed pick writes to the console', () => {
  const unreadableFile = () =>
    Object.assign(new Error("Failed to read a file 'file:///cache/carnet-ana.jpg"), { code: 'ERR_FAILED_TO_READ_FILE' });

  it.each([
    ['gallery', () => vi.mocked(ImagePicker.launchImageLibraryAsync).mockImplementationOnce(() => Promise.reject(unreadableFile())), '[Documents] Photo pick failed:'],
    ['pdf', () => vi.mocked(DocumentPicker.getDocumentAsync).mockImplementationOnce(() => Promise.reject(unreadableFile())), '[Documents] Document pick failed:'],
  ] as const)('%s: the code, not the path of the file', async (option, failPick, label) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    failPick();
    await renderScreen(DocumentsScreen);

    await pickNationalId(option);

    await waitFor(() => expect(log.mock.calls.some((c) => c[0] === label)).toBe(true), WAIT_MS);
    const calls = log.mock.calls.filter((c) => c[0] === label);
    log.mockRestore();
    expect(calls).toEqual([[label, 'national_id', 'ERR_FAILED_TO_READ_FILE']]);
  });

  it("an error with a code no picker has is logged as 'unknown'", async () => {
    const label = '[Documents] Photo pick failed:';
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(ImagePicker.launchImageLibraryAsync).mockImplementationOnce(() =>
      Promise.reject(Object.assign(new Error('carnet-ana'), { code: 'ERR_CARNET_ANA' })),
    );
    await renderScreen(DocumentsScreen);

    await pickNationalIdFromGallery();

    await waitFor(() => expect(screenText()).toContain(tr('errors.photo_picker_failed')), WAIT_MS);
    const calls = log.mock.calls.filter((c) => c[0] === label);
    log.mockRestore();
    expect(calls).toEqual([[label, 'national_id', 'unknown']]);
  });
});

// TG-357, review R1: a file storage-upload refuses for its size or its format cannot go through
// by sending it again, so the tile says how to fix the file, in the app's language. Only a
// failure of the connection (a 502 without a body) asks to check it.
describe('onboarding documents: storage-upload refuses the file', () => {
  const TEXTS = {
    es: {
      too_large: 'El archivo pesa más de 15 MB. Elige uno más liviano o toma una foto nueva.',
      unsupported: 'No podemos subir ese tipo de archivo. Elige una foto (JPG, PNG, WEBP o HEIC) o un PDF.',
      connection: 'No pudimos subir el archivo. Revisa tu conexión e inténtalo de nuevo.',
    },
    en: {
      too_large: 'The file is larger than 15 MB. Choose a smaller one or take a new photo.',
      unsupported: "We can't upload that type of file. Choose a photo (JPG, PNG, WEBP or HEIC) or a PDF.",
      connection: "We couldn't upload the file. Check your connection and try again.",
    },
    pt: {
      too_large: 'O arquivo tem mais de 15 MB. Escolha um menor ou tire uma foto nova.',
      unsupported: 'Não conseguimos enviar esse tipo de arquivo. Escolha uma foto (JPG, PNG, WEBP ou HEIC) ou um PDF.',
      connection: 'Não conseguimos enviar o arquivo. Verifique sua conexão e tente de novo.',
    },
  } as const;
  const ANSWERS = {
    too_large: () => new Response(JSON.stringify({ error: 'file_too_large' }), { status: 413, headers: { 'Content-Type': 'application/json' } }),
    unsupported: () => new Response(JSON.stringify({ error: 'unsupported_media_type' }), { status: 415, headers: { 'Content-Type': 'application/json' } }),
    connection: () => new Response('Bad Gateway', { status: 502 }),
  } as const;

  for (const lng of ['es', 'en', 'pt'] as const) {
    for (const kind of ['too_large', 'unsupported', 'connection'] as const) {
      it(`${lng}: ${kind}`, async () => {
        // The labels are found in Spanish; the answer waits until the app is in `lng`.
        let answer!: () => void;
        const gate = new Promise<void>((resolve) => { answer = resolve; });
        backend.onFunction('storage-upload', async () => { await gate; return ANSWERS[kind](); });
        vi.mocked(DocumentPicker.getDocumentAsync).mockImplementationOnce(async () => ({
          canceled: false,
          assets: [{ uri: 'file:///carnet.pdf', name: 'carnet.pdf', mimeType: 'application/pdf', size: 16 * 1024 * 1024 }],
        }) as never);
        await renderScreen(DocumentsScreen);
        await pickNationalId('pdf');
        await act(async () => { await i18n.changeLanguage(lng); });
        await act(async () => answer());
        await waitFor(() => expect(screenText()).toContain(TEXTS[lng][kind]), 8000);
        expect(screenText()).not.toContain('non-2xx');
        await act(async () => { await i18n.changeLanguage('es'); });
      }, 20000);
    }
  }
});
