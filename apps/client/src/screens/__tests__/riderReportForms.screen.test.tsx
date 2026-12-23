import { act } from 'react';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  getButton, getByText, getField, isDisabled, press, queryAllButtons,
  renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import DisputeForm from '../../../app/ride/dispute/[rideId]';
import LostItemForm from '../../../app/ride/lost-item/[rideId]';

const rider: User = {
  id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Pasajera Prueba',
  phone: null, is_active: true, level: 'bronce', email: null, avatar_url: null,
  preferred_language: 'es', total_rides: 0, total_spent: 0, cancellation_count: 0,
  last_cancellation_at: null, sms_notifications_enabled: false,
  created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z',
};
const rideId = '22222222-2222-4222-8222-222222222222';
const driverProfileId = '33333333-3333-4333-8333-333333333333';
const driverId = '44444444-4444-4444-8444-444444444444';
const dispute = {
  name: 'dispute', Screen: DisputeForm, path: '/rest/v1/ride_disputes',
  choice: 'dispute.reason_wrong_route', draft: '  El viaje terminó en otra calle.  ',
  payload: { opened_by: rider.id, respondent_id: driverId, reason: 'wrong_route', evidence_urls: [] },
};
const lost = {
  name: 'lost_found', Screen: LostItemForm, path: '/rest/v1/lost_items',
  choice: 'lost_found.category_keys', draft: '  Dejé las llaves en el asiento.  ',
  payload: { reporter_id: rider.id, driver_id: driverId, category: 'keys', photo_urls: [] },
};
const label = (key: string) => tr(key, { ns: 'rider' });
let backend: FakeSupabase;

beforeEach(() => {
  useAuthStore.getState().setUser(rider);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/feature_flags', req => restRowsResponse(req, [{ value: true }]));
  backend.onPath('/rest/v1/rides', req => req.method === 'GET'
    ? restRowsResponse(req, [{ customer_id: rider.id, driver_id: driverProfileId }])
    : new Response(null, { status: 204 }));
  backend.onPath('/rest/v1/driver_profiles', req => restRowsResponse(req, [{ user_id: driverId }]));
});

function submissions(path: string) {
  return backend.requests.filter(req => req.method === 'POST' && req.path.split('?')[0] === path)
    .map(req => req.body);
}

async function fill(form: typeof dispute | typeof lost, text = form.draft) {
  setSearchParams(form.name === lost.name ? { rideId, driverId } : { rideId });
  await renderScreen(form.Screen);
  await press(await waitFor(() => getByText(label(form.choice))));
  const field = getField(label(`${form.name}.description_placeholder`));
  await typeInto(field, text);
  return field;
}

it.each([dispute, lost])('keeps the $name draft after a failed insert and submits the edited retry', async form => {
  let finish!: (response: Response) => void;
  const first = new Promise<Response>(resolve => { finish = resolve; });
  backend.onPath(form.path, req => submissions(form.path).length === 1
    ? first
    : json(Object.assign({ id: 'report-1' }, req.body), { status: 201 }));
  const field = await fill(form);
  const send = label(`${form.name}.submit`);
  const success = label(`${form.name}.submitted`);
  await press(getButton(send));
  const pending = getButton(label(`${form.name}.submitting`));
  expect(isDisabled(pending)).toBe(true);
  await press(pending);
  const original = { ...form.payload, ride_id: rideId, description: form.draft.trim() };
  expect(submissions(form.path)).toEqual([expect.objectContaining(original)]);
  expect(screenText()).not.toContain(success);

  await act(async () => finish(json({ message: 'Servicio temporalmente no disponible' }, { status: 503 })));
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
  expect(screenText()).not.toContain(success);
  expect(field.value).toBe(form.draft);
  expect(isDisabled(getButton(send))).toBe(false);
  expect(router.back).not.toHaveBeenCalled();

  const edited = form.draft.trim() + ' Fue ayer.';
  await typeInto(field, edited);
  await press(getButton(send));
  await waitFor(() => expect(screenText()).toContain(success));
  expect(submissions(form.path)).toEqual([
    expect.objectContaining(original),
    expect.objectContaining({ ...original, description: edited }),
  ]);
  expect(queryAllButtons(send)).toHaveLength(0);
  expect(Alert.alert).toHaveBeenCalledTimes(1);
  await press(getButton(label('ride.done')));
  expect(router.back).toHaveBeenCalledTimes(1);
});

it.each([
  { length: 9, limit: 10 },
  { length: 2001, limit: 2000 },
])('rejects $length trimmed dispute characters and accepts exactly $limit', async ({ length, limit }) => {
  backend.onPath(dispute.path, () => json({ id: 'report-1' }, { status: 201 }));
  const field = await fill(dispute, `  ${'a'.repeat(length)}  `);
  const send = label('dispute.submit');
  await press(getButton(send));
  expect(Alert.alert).toHaveBeenCalledWith(label('common.error'), expect.stringContaining(String(limit)));
  expect(submissions(dispute.path)).toHaveLength(0);

  const corrected = 'a'.repeat(limit);
  await typeInto(field, `  ${corrected}  `);
  await press(getButton(send));
  await waitFor(() => expect(screenText()).toContain(label('dispute.submitted')));
  expect(submissions(dispute.path)).toEqual([expect.objectContaining({ description: corrected })]);
});

it('explains an existing active lost-item report and keeps the draft open', async () => {
  backend.onPath(lost.path, () => json({ code: '23505', message: 'Unique constraint violation' }, { status: 409 }));
  const field = await fill(lost);
  await press(getButton(label('lost_found.submit')));
  expect(Alert.alert).toHaveBeenCalledWith(label('common.error'), label('lost_found.already_reported'));
  expect(submissions(lost.path)).toHaveLength(1);
  expect(field.value).toBe(lost.draft);
  expect(screenText()).not.toContain(label('lost_found.submitted'));
  expect(router.back).not.toHaveBeenCalled();
});
