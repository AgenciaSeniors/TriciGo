import { act } from 'react';
import { Alert } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { driverService } from '@tricigo/api';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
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

const picker = vi.hoisted(() => ({ start: vi.fn(), recover: vi.fn() }));
vi.mock('@/lib/ensurePickerPermission', () => ({ ensurePickerPermission: async () => true }));
vi.mock('@/lib/cameraRecovery', () => ({
  launchPickerWithRecovery: picker.start, consumeRecoveredPickerAsset: picker.recover,
}));
const image = { uri: 'file:///qa.jpg', mimeType: 'image/jpeg' };
beforeEach(() => {
  picker.start.mockReset().mockResolvedValue({ canceled: false, assets: [image] });
  picker.recover.mockReset().mockResolvedValue(null);
});

async function show(rejectedFirst: boolean, sameVehicle = true, type = 'vehicle_registration') {
  const backend = installFakeSupabase();
  const driver = 'driver-qa';
  useDriverStore.setState({ profile: { id: driver } as DriverProfile });
  const ids = rejectedFirst ? ['B', 'A'] : ['A', 'B'];
  const rows = ids.map((id, index) => ({
    id: 'doc-' + id, driver_id: driver, document_type: type,
    vehicle_id: sameVehicle ? 'B' : id, file_name: id + '.pdf', mime_type: 'application/pdf',
    is_verified: id === 'A', rejection_reason: id === 'B' ? 'QA-B' : null,
    uploaded_at: index === 0 ? '2026-12-17T12:00:00Z' : '2026-12-15T12:00:00Z',
  }));
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/driver_documents', (req) => restRowsResponse(req, rows));
  const vehicles = (sameVehicle ? ['B'] : ['A', 'B']).map(id => ({
    id, driver_id: driver, type: 'auto', plate_number: 'QA1234' + id, has_plate: true,
  }));
  backend.onPath('/rest/v1/vehicles', req => restRowsResponse(req, vehicles));
  backend.onPath('/rest/v1/selfie_checks', req => restRowsResponse(req, [{
    id: 'check', driver_id: driver, requested_at: '2026-12-16T12:00:00Z', status: 'passed', face_match_score: 0.97,
  }]));
  await renderScreen(Documents);
  await waitFor(() => expect(screenText()).toContain('.pdf'));
  return vehicles;
}

// With one vehicle the latest registration supersedes the previous one.
// The separate two-vehicle probes in the TG-12 plan reproduce TG-173.
it('hides a superseded rejection when the new registration is verified', async () => {
  await show(false);
  expect(screenText()).toContain('97%');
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

const spyUpload = () => vi.spyOn(driverService, 'uploadDocument')
  .mockResolvedValue({} as Awaited<ReturnType<typeof driverService.uploadDocument>>);

for (const type of ['vehicle_registration', 'operating_license', 'vehicle_photo']) {
  it('keeps B rejected even when A has a newer verified ' + type, async () => {
    await show(false, false, type);
    expect(screenText()).toContain('QA-B');
    expect(screenText()).toContain('QA1234B');
    expect(screenText()).toContain('QA1234A');
    expect(queryAllButtons(reupload())).toHaveLength(1);
  });

  it('preserves the selected vehicle through the picker for ' + type, async () => {
    const upload = spyUpload();
    await show(true, false, type);
    const dialog = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    await press(getButton(reupload()));
    const photo = dialog.mock.calls.at(-1)?.[2]?.[0];
    expect(photo?.onPress).toBeTypeOf('function');
    await act(async () => { await Promise.all([photo?.onPress?.(), photo?.onPress?.()]); });
    expect(picker.start.mock.calls[0]?.[1]).toMatchObject({ docType: type, driverId: 'driver-qa', vehicleId: 'B' });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]?.[5]).toBe('B');
  });

  if (type !== 'vehicle_photo') it('uploads the ' + type + ' PDF only to B', async () => {
    await show(true, false, type);
    expect((await selectPdf())[5]).toBe('B');
  });
}

for (const target of [undefined, 'B', 'removed']) {
  it('validates recovered vehicle ' + String(target), async () => {
    const upload = spyUpload();
    vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    picker.recover.mockResolvedValueOnce({
      asset: image, meta: { docType: 'vehicle_registration', ...(target && { driverId: 'driver-qa', vehicleId: target }) },
    });
    await show(true, false);
    await act(async () => {});
    if (target === 'B') {
      await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
      expect(upload.mock.calls[0]?.[5]).toBe('B');
    } else expect(upload).not.toHaveBeenCalled();
  });
}

it('never redirects a PDF if B disappears after opening the alert', async () => {
  const upload = spyUpload();
  const vehicles = await show(true, false);
  const dialog = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
  await press(getButton(reupload()));
  const pdf = dialog.mock.calls.at(-1)?.[2]?.find(b => b.text?.includes('PDF'));
  vehicles.pop();
  await act(async () => { await pdf?.onPress?.(); });
  expect(upload).not.toHaveBeenCalled();
  // Android cuts the title of an alert at two lines: the sentence goes in its text.
  expect(dialog.mock.calls.at(-1)?.slice(0, 2)).toEqual([
    tr('verification.vehicle_unavailable_title', { ns: 'driver' }), tr('verification.vehicle_unavailable', { ns: 'driver' }),
  ]);
});

it('keeps personal documents driver-wide and independent from vehicle rows', async () => {
  await show(true, false, 'national_id');
  expect(screenText()).not.toContain('A.pdf');
  expect(screenText()).not.toContain('QA1234B');
  expect((await selectPdf())[5]).toBeUndefined();
});

it('drops the old alert after the driver changes', async () => {
  const upload = spyUpload();
  await show(true, false);
  const dialog = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
  await press(getButton(reupload()));
  const pdf = dialog.mock.calls.at(-1)?.[2]?.find(b => b.text?.includes('PDF'));
  await act(async () => { useDriverStore.setState({ profile: { id: 'other-driver' } as DriverProfile }); });
  await act(async () => { await pdf?.onPress?.(); });
  expect(upload).not.toHaveBeenCalled();
});

/** Two registrations: the verified one of B, in use, and the rejected one of a vehicle deleted before. */
async function showWithDeletedVehicle(vehiclesAnswer: 'read' | 'fails') {
  const backend = installFakeSupabase();
  useDriverStore.setState({ profile: { id: 'driver-qa' } as DriverProfile });
  const row = (id: string, verified: boolean, day: string) => ({
    id: 'doc-' + id, driver_id: 'driver-qa', document_type: 'vehicle_registration', vehicle_id: id,
    file_name: id + '.pdf', mime_type: 'application/pdf', is_verified: verified,
    rejection_reason: verified ? null : 'QA-' + id, uploaded_at: day + 'T12:00:00Z',
  });
  let answer = vehiclesAnswer;
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/driver_documents', req => restRowsResponse(req, [row('B', true, '2026-12-17'), row('old', false, '2026-12-10')]));
  backend.onPath('/rest/v1/vehicles', req => answer === 'fails'
    ? new Response(JSON.stringify({ code: 'XX000', message: 'boom' }), { status: 500 })
    : restRowsResponse(req, [{ id: 'B', driver_id: 'driver-qa', type: 'auto', plate_number: 'QA1234B', has_plate: true }]));
  await renderScreen(Documents);
  await waitFor(() => expect(screenText()).toContain('B.pdf'));
  return { answerWith: (next: 'read' | 'fails') => { answer = next; } };
}

it('leaves out the rejection of a vehicle the driver deleted', async () => {
  await showWithDeletedVehicle('read');
  expect(screenText()).toContain('QA1234B');
  expect(screenText()).not.toContain('old.pdf');
  expect(screenText()).not.toContain('QA-old');
  expect(queryAllButtons(tr('vehicles.title', { ns: 'driver' }))).toHaveLength(0);
});

it('still offers to send a document again when the vehicles cannot be read', async () => {
  const upload = spyUpload();
  const vehicles = await showWithDeletedVehicle('fails');
  expect(screenText()).toContain(tr('verification.vehicle_not_loaded', { ns: 'driver' }));
  expect(screenText()).not.toContain(tr('verification.vehicle_unavailable', { ns: 'driver' }));
  expect(queryAllButtons(tr('vehicles.title', { ns: 'driver' }))).toHaveLength(0);
  const dialog = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
  await press(getButton(reupload()));
  // The vehicle is checked right before the upload: this one was deleted.
  vehicles.answerWith('read');
  const pdf = dialog.mock.calls.at(-1)?.[2]?.find(b => b.text?.includes('PDF'));
  await act(async () => { await pdf?.onPress?.(); });
  expect(upload).not.toHaveBeenCalled();
  await waitFor(() => expect(screenText()).not.toContain('old.pdf'));
});

// TG-481: the last list of vehicles is kept when a later read fails, and it does not have a vehicle added since.
it('shows the rejected document of a vehicle added after the last read of the vehicles', async () => {
  const backend = installFakeSupabase();
  useDriverStore.setState({ profile: { id: 'driver-qa' } as DriverProfile });
  const row = (vehicle: string, reason: string | null) => ({
    id: 'doc-' + vehicle, driver_id: 'driver-qa', document_type: 'vehicle_registration', vehicle_id: vehicle,
    file_name: vehicle + '.pdf', mime_type: 'application/pdf', is_verified: !reason, rejection_reason: reason,
    uploaded_at: '2026-12-17T12:00:00Z',
  });
  const car = (id: string) => ({ id, driver_id: 'driver-qa', type: 'auto', plate_number: 'QA1234' + id, has_plate: true });
  let rows = [row('B', null), row('old', 'QA-old')];
  let fleet: ReturnType<typeof car>[] | null = [car('B')];
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/driver_documents', req => restRowsResponse(req, rows));
  backend.onPath('/rest/v1/vehicles', req => fleet ? restRowsResponse(req, fleet)
    : new Response(JSON.stringify({ code: 'XX000', message: 'boom' }), { status: 500 }));
  await renderScreen(Documents);
  await waitFor(() => expect(screenText()).toContain('B.pdf'));
  expect(screenText()).not.toContain('QA-old');

  rows = [...rows, row('C', 'QA-C')];
  fleet = null;
  await act(async () => { refocusScreens(); });
  await waitFor(() => expect(screenText()).toContain('QA-C'));
  // The vehicle deleted before is known to be gone, and the one read keeps its name.
  expect(screenText()).not.toContain('QA-old');
  expect(screenText()).toContain('QA1234B');
  expect(screenText()).toContain(tr('verification.vehicle_not_loaded', { ns: 'driver' }));
  expect(screenText()).not.toContain(tr('verification.vehicle_unavailable', { ns: 'driver' }));

  // It can be sent again: the vehicles are read right before the upload.
  fleet = [car('B'), car('C')];
  expect((await selectPdf())[5]).toBe('C');
  await waitFor(() => expect(screenText()).toContain('QA1234C'));
  expect(screenText()).not.toContain('QA-old');
});

// TG-390: seen on the emulator. The dialog said "Could not query the database for the schema cache. Retrying."
it('says in our words that a document could not be sent again with the server down', async () => {
  await show(true);
  vi.spyOn(driverService, 'uploadDocument').mockRejectedValue(
    { code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.', details: null, hint: null },
  );
  const dialog = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
  await press(getButton(reupload()));
  const pdf = dialog.mock.calls.at(-1)?.[2]?.find(b => b.text?.includes('PDF'));
  await act(async () => { await pdf?.onPress?.(); });
  await waitFor(() => expect(dialog).toHaveBeenCalledTimes(2));
  expect(dialog.mock.calls.at(-1)?.[1]).toBe(tr('errors.server'));
  expect(queryAllButtons(reupload())).toHaveLength(1);
});
