import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, press, queryAllButtons, queryAllByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import type { LostItem, User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import RideDetailScreen from '../../../app/ride/[id]';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));

const rider: User = {
  id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Pasajera de prueba',
  phone: null, is_active: true, level: 'bronce', email: null, avatar_url: null,
  preferred_language: 'es', total_rides: 0, total_spent: 0, cancellation_count: 0,
  last_cancellation_at: null, sms_notifications_enabled: false,
  created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z',
};
const ride = {
  id: '33333333-3333-4333-8333-333333333333', customer_id: rider.id,
  ride_mode: 'passenger', status: 'completed', service_type: 'triciclo_basico',
  pickup_address: 'Origen de prueba', dropoff_address: 'Destino de prueba',
  created_at: '2026-12-10T17:00:00Z', completed_at: '2026-12-10T17:32:00Z',
  payment_method: 'cash', estimated_fare_cup: 1000, final_fare_cup: 1000,
  estimated_distance_m: 2000, estimated_duration_s: 800,
};

const reports = '/rest/v1/lost_items';
const location = 'Recepción de prueba';
const action = tr('ride.lost_item', { ns: 'rider' });
const label = (key: string) => tr(`lost_found.${key}`, { ns: 'rider' });
let backend: FakeSupabase;

beforeEach(() => {
  setSearchParams({ id: ride.id });
  useAuthStore.getState().setUser(rider);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', req => restRowsResponse(req, [ride]));
});

function answer(status: LostItem['status'], found: boolean | null, place: string | null) {
  backend.onPath(reports, req => restRowsResponse(req, [{
    ride_id: ride.id, reporter_id: rider.id, category: 'keys', status,
    driver_found: found, return_location: place,
  }]));
}

function reads() {
  return backend.requests.filter(req => req.path.startsWith(reports));
}

async function openDetail() {
  const screen = await renderScreen(RideDetailScreen);
  await waitFor(() => getByText(ride.dropoff_address));
  const request = reads().at(-1);
  expect(request?.method).toBe('GET');
  const query = new URLSearchParams(request?.path.split('?')[1]);
  expect(query.get('ride_id')).toBe(`eq.${ride.id}`);
  expect(query.get('order')).toBe('created_at.desc');
  expect(query.get('limit')).toBe('1');
  return screen;
}

function expectReport(status: LostItem['status']) {
  expect(getByText(label('title'))).toBeTruthy();
  expect(getByText(label('category_keys'))).toBeTruthy();
  expect(getByText(label(`status_${status}`))).toBeTruthy();
  expect(queryAllButtons(action)).toHaveLength(0);
}

it.each([
  ['reported', null], ['driver_notified', null], ['not_found', false], ['closed', null],
] as const)('shows a %s report without offering a duplicate or a pickup point', async (status, found) => {
  // Even a leftover location cannot authorize displaying an unconfirmed handover.
  answer(status, found, location);
  await openDetail();
  expectReport(status);
  expect(screenText()).not.toContain(location);
  expect(queryAllByText(label('return_location'))).toHaveLength(0);
});

it('shows a found item without a return location until one is arranged', async () => {
  answer('found', true, null);
  await openDetail();
  expectReport('found');
  expect(queryAllByText(label('return_location'))).toHaveLength(0);
});

it.each(['return_arranged', 'returned'] as const)('shows the confirmed return point when %s', async status => {
  answer(status, true, location);
  await openDetail();
  expectReport(status);
  expect(getByText(label('return_location'))).toBeTruthy();
  expect(getByText(location)).toBeTruthy();
});

it('offers the report action after a successful empty lookup', async () => {
  backend.onPath(reports, req => restRowsResponse(req, []));
  await openDetail();
  expect(getButton(action)).toBeTruthy();
  expect(queryAllByText(label('title'))).toHaveLength(0);
});

it('retrieves an existing report when reopening after a temporary failure', async () => {
  backend.onPath(reports, () => json({ message: 'Sin conexión' }, { status: 503 }));
  const screen = await openDetail();
  await screen.unmount();
  answer('return_arranged', true, location);
  await openDetail();
  expect(reads()).toHaveLength(2);
  expectReport('return_arranged');
  expect(getByText(location)).toBeTruthy();
});

// TG-214 and TG-215: a failed read is not "no report", and the report of the
// same ride is read again when the detail comes back into focus.
const unavailable = () => json({ message: 'Sin conexión' }, { status: 503 });
const readFailed = () => label('read_failed');
const retry = tr('retry', { ns: 'common' });

function writes() {
  return backend.requests.filter(req => req.method !== 'GET' && req.method !== 'HEAD' && !req.path.startsWith('/rest/v1/rpc/'));
}

function expectReadOfThisRide(request: (typeof backend.requests)[number] | undefined) {
  expect(request?.method).toBe('GET');
  const query = new URLSearchParams(request?.path.split('?')[1]);
  expect(query.get('ride_id')).toBe(`eq.${ride.id}`);
}

async function refocus() {
  await act(async () => { refocusScreens(); });
  await flush();
}

it('says the report could not be checked after a failed read, without offering to report', async () => {
  backend.onPath(reports, unavailable);
  await openDetail();
  expect(queryAllButtons(action)).toHaveLength(0);
  expect(queryAllByText(label('title'))).toHaveLength(0);
  expect(getByText(readFailed())).toBeTruthy();
  expect(getButton(retry)).toBeTruthy();
  expect(screenText()).not.toMatch(/503|lost_items/);
});

it('retries only the read of this ride and offers to report after an empty answer', async () => {
  backend.onPath(reports, unavailable);
  await openDetail();
  const before = writes().length;
  backend.onPath(reports, req => restRowsResponse(req, []));
  await press(getButton(retry));
  await waitFor(() => getButton(action));
  expect(reads()).toHaveLength(2);
  expectReadOfThisRide(reads().at(-1));
  expect(writes()).toHaveLength(before);
  expect(queryAllByText(readFailed())).toHaveLength(0);
});

it('shows the existing report and its return place when the retry finds one', async () => {
  backend.onPath(reports, unavailable);
  await openDetail();
  answer('return_arranged', true, location);
  await press(getButton(retry));
  await waitFor(() => getByText(label('status_return_arranged')));
  expectReport('return_arranged');
  expect(getByText(location)).toBeTruthy();
  expect(queryAllByText(readFailed())).toHaveLength(0);
});

it('keeps saying it could not check when the retry fails again', async () => {
  backend.onPath(reports, unavailable);
  await openDetail();
  await press(getButton(retry));
  await waitFor(() => expect(reads()).toHaveLength(2));
  await flush();
  expect(getByText(readFailed())).toBeTruthy();
  expect(queryAllButtons(action)).toHaveLength(0);
});

it('reads the report of the same ride again on focus and shows the arranged return', async () => {
  answer('driver_notified', null, null);
  await openDetail();
  expectReport('driver_notified');
  expect(reads()).toHaveLength(1);
  answer('return_arranged', true, location);
  await refocus();
  await waitFor(() => getByText(label('status_return_arranged')));
  expect(reads()).toHaveLength(2);
  expectReadOfThisRide(reads().at(-1));
  expect(queryAllByText(label('status_driver_notified'))).toHaveLength(0);
  expect(getByText(label('return_location'))).toBeTruthy();
  expect(getByText(location)).toBeTruthy();
});

it('never lets a late answer of an older read replace a newer one', async () => {
  answer('driver_notified', null, null);
  await openDetail();
  let release: (() => void) | undefined;
  backend.onPath(reports, req => new Promise<Response>(resolve => {
    release = () => resolve(restRowsResponse(req, [{
      ride_id: ride.id, reporter_id: rider.id, category: 'keys', status: 'found',
      driver_found: true, return_location: null,
    }]));
  }));
  await refocus();
  expect(reads()).toHaveLength(2);
  answer('return_arranged', true, location);
  await refocus();
  await waitFor(() => getByText(label('status_return_arranged')));
  release?.();
  await flush();
  await flush();
  expect(queryAllByText(label('status_found'))).toHaveLength(0);
  expect(getByText(label('status_return_arranged'))).toBeTruthy();
  expect(getByText(location)).toBeTruthy();
});

it('keeps the known report when a focus read fails', async () => {
  answer('return_arranged', true, location);
  await openDetail();
  backend.onPath(reports, unavailable);
  await refocus();
  await waitFor(() => expect(reads()).toHaveLength(2));
  await flush();
  expectReport('return_arranged');
  expect(getByText(location)).toBeTruthy();
});
