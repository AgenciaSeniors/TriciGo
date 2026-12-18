import { act } from 'react';
import { Alert } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { driverService } from '@tricigo/api';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { DriverProfile } from '@tricigo/types';
import { useDriverStore } from '@/stores/driver.store';
import Documents from '../../../app/profile/documents';

vi.mock('expo-document-picker', () => ({
  getDocumentAsync: async () => ({ canceled: false, assets: [{
    uri: 'file:///qa.pdf', name: 'qa.pdf', mimeType: 'application/pdf',
  }] }),
}));
vi.mock('@/lib/compressDocument', () => ({
  compressDocument: async (uri: string) => ({ uri, wasCompressed: false }),
}));

afterEach(() => { vi.restoreAllMocks(); });

const reupload = () => tr('verification.reupload', { ns: 'driver' });

async function show(rejectedFirst: boolean, sameVehicle = true) {
  const backend = installFakeSupabase();
  const driver = 'driver-qa';
  useDriverStore.setState({ profile: { id: driver } as DriverProfile });
  const ids = rejectedFirst ? ['B', 'A'] : ['A', 'B'];
  const rows = ids.map((id, index) => ({
    id: 'doc-' + id, driver_id: driver, document_type: 'vehicle_registration',
    vehicle_id: sameVehicle ? 'B' : id, file_name: id + '.pdf', mime_type: 'application/pdf',
    is_verified: id === 'A', rejection_reason: id === 'B' ? 'QA-B' : null,
    uploaded_at: index === 0 ? '2026-12-17T12:00:00Z' : '2026-12-15T12:00:00Z',
  }));
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/driver_documents', (req) => restRowsResponse(req, rows));
  await renderScreen(Documents);
  await waitFor(() => expect(screenText()).toContain('.pdf'));
}

// With one vehicle the latest registration supersedes the previous one.
// The separate two-vehicle probes in the TG-12 plan reproduce TG-173.
it('hides a superseded rejection when the new registration is verified', async () => {
  await show(false);
  expect(screenText()).toContain('A.pdf');
  expect(screenText()).not.toContain('B.pdf');
  expect(screenText()).not.toContain('QA-B');
  expect(queryAllButtons(reupload())).toHaveLength(0);
});

it('offers a correction for the newest rejected registration', async () => {
  await show(true);
  expect(screenText()).toContain('B.pdf');
  expect(screenText()).not.toContain('A.pdf');
  expect(screenText()).toContain('QA-B');
  expect(queryAllButtons(reupload())).toHaveLength(1);
});

async function selectPdf() {
  const upload = vi.spyOn(driverService, 'uploadDocument').mockResolvedValue({} as Awaited<ReturnType<typeof driverService.uploadDocument>>);
  const dialog = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
  await press(getButton(reupload()));
  const pdf = dialog.mock.calls.at(-1)?.[2]?.find(b => b.text?.includes('PDF'));
  expect(pdf?.onPress).toBeTypeOf('function');
  await act(async () => { await pdf?.onPress?.(); });
  expect(upload).toHaveBeenCalledTimes(1);
  return upload.mock.calls[0]!;
}

it('sends the selected PDF once as a registration for the current driver', async () => {
  await show(true);
  const args = await selectPdf();
  expect(args.slice(0, 5)).toEqual(['driver-qa', 'vehicle_registration', 'file:///qa.pdf', 'qa.pdf', 'application/pdf']);
});
