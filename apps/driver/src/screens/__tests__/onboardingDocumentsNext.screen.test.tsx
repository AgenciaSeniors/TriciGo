// ============================================================
// Driver onboarding, documents step (app/onboarding/documents.tsx): the disabled
// "Siguiente" button says which required documents are still missing (TG-100).
// The screen is always dark, so the reason uses the dark disabled colours.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { buttonDisabledColors } from '@tricigo/ui/Button';
import { getButton, isDisabled, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import DocumentsScreen from '../../../app/onboarding/documents';

// The screen imports it for PDF uploads; these tests never pick a file.
vi.mock('expo-document-picker', () => ({ getDocumentAsync: vi.fn() }));

const WAIT_MS = 2000;
const NEXT = () => tr('next');
const live = () => document.querySelector('[aria-live="polite"]')?.textContent ?? '';
const label = (key: string) => tr(`onboarding.${key}`, { ns: 'driver' });
const missing = (...keys: string[]) =>
  tr('onboarding.docs_missing', { ns: 'driver', docs: keys.map(label).join(', ') });

let backend: FakeSupabase;

/** driver_documents rows for the given document types, as the server returns them. */
function rows(types: string[]) {
  return types.map((type) => ({
    id: `doc-${type}`,
    driver_id: 'profile-1',
    document_type: type,
    file_name: `${type}.jpg`,
    mime_type: 'image/jpeg',
    uploaded_at: '2026-12-01T12:00:00Z',
  }));
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/driver_documents', (req) => emptyRestResponse(req));
  useOnboardingStore.getState().reset();
  useOnboardingStore.setState({ driverProfileId: 'profile-1' });
  useAuthStore.getState().setUser({ id: 'user-1', full_name: 'Ana Pérez' } as never);
});

describe('onboarding documents: the disabled Next button says what is missing', () => {
  it('names every required document while none is uploaded, not the optional one', async () => {
    await renderScreen(DocumentsScreen);
    const reason = missing('national_id', 'selfie', 'drivers_license', 'vehicle_registration', 'vehicle_photo');
    await waitFor(() => expect(live()).toBe(reason), WAIT_MS);

    expect(isDisabled(getButton(NEXT()))).toBe(true);
    expect(live()).not.toContain(label('operating_license'));
    // Always-dark screen: the dark disabled label colour, whatever the phone's theme.
    const text = document.querySelector('[aria-live="polite"] > *') as HTMLElement;
    expect(getComputedStyle(text).color).toBe(hexToRgb(buttonDisabledColors.dark.label));
  });

  it('names only the ones still missing after the server says some are uploaded', async () => {
    backend.onPath('/rest/v1/driver_documents', (req) =>
      restRowsResponse(req, rows(['national_id', 'selfie', 'drivers_license'])),
    );
    await renderScreen(DocumentsScreen);

    await waitFor(() => expect(live()).toBe(missing('vehicle_registration', 'vehicle_photo')), WAIT_MS);
    expect(isDisabled(getButton(NEXT()))).toBe(true);
  });

  it('says it is checking while the server has not answered yet', async () => {
    let answer!: () => void;
    const released = new Promise<void>((resolve) => {
      answer = resolve;
    });
    backend.onPath('/rest/v1/driver_documents', async (req) => {
      await released;
      return restRowsResponse(
        req,
        rows(['national_id', 'selfie', 'drivers_license', 'vehicle_registration', 'vehicle_photo']),
      );
    });
    await renderScreen(DocumentsScreen);
    await waitFor(() => expect(live()).toBe(label('checking_uploaded')), WAIT_MS);

    await act(async () => answer());
    await waitFor(() => expect(isDisabled(getButton(NEXT()))).toBe(false), WAIT_MS);
    expect(live()).toBe('');
  });

  it('does not call a document missing while it uploads', async () => {
    backend.onPath('/rest/v1/driver_documents', (req) =>
      restRowsResponse(req, rows(['national_id', 'selfie', 'drivers_license', 'vehicle_registration'])),
    );
    await renderScreen(DocumentsScreen);
    await waitFor(() => expect(live()).toBe(missing('vehicle_photo')), WAIT_MS);

    await act(async () => useOnboardingStore.getState().setDocumentUploading('vehicle_photo', true));
    expect(live()).toBe(label('docs_still_uploading'));
    expect(isDisabled(getButton(NEXT()))).toBe(true);

    await act(async () => useOnboardingStore.getState().setDocumentUploaded('vehicle_photo'));
    expect(isDisabled(getButton(NEXT()))).toBe(false);
    expect(live()).toBe('');
  });
});

function hexToRgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}
