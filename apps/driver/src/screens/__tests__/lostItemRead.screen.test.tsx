// TG-12, section 9. Observe the driver's actions without submitting any response.
import { act } from 'react';
import { beforeEach, expect, it } from 'vitest';
import { getByText, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP } from '@tricigo/utils';
import DriverLostItemScreen from '../../../app/trip/lost-item/[id]';

const rideId = '00000000-0000-4000-8000-000000000052';
const path = '/rest/v1/lost_items';
const report = {
  id: '00000000-0000-4000-8000-000000000053',
  ride_id: rideId,
  category: 'keys',
  description: 'Llavero de prueba con cinta azul',
  status: 'reported',
  driver_found: null,
};
const label = (key: string) => tr('lost_found.' + key, { ns: 'driver' });
const actions = ['found_item', 'not_found_item', 'arrange_return', 'mark_returned'];
let backend: FakeSupabase;

beforeEach(() => {
  setSearchParams({ id: rideId });
  backend = installFakeSupabase();
});

function expectActions(expected: string[]) {
  for (const key of actions) {
    expect(queryAllButtons(label(key)), key).toHaveLength(expected.includes(key) ? 1 : 0);
  }
  expect(backend.requests.map(req => req.method)).toEqual(['GET']);
}

it('waits for the latest report for this trip before showing the empty state', async () => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  backend.onPath(path, async req => {
    await pending;
    return restRowsResponse(req, []);
  });
  await renderScreen(DriverLostItemScreen);
  await waitFor(() => expect(backend.requests).toHaveLength(1));
  const params = new URLSearchParams(backend.requests[0]!.path.split('?')[1]);
  expect(params.get('ride_id')).toBe('eq.' + rideId);
  expect(params.get('order')).toBe('created_at.desc');
  expect(params.get('limit')).toBe('1');
  expect(screenText()).not.toContain(label('no_items'));
  await act(async () => release());
  await waitFor(() => getByText(label('no_items')));
  expectActions([]);
});

it.each([
  { status: 'reported', found: null, buttons: ['found_item', 'not_found_item'] },
  { status: 'not_found', found: false, buttons: [] },
  { status: 'found', found: true, buttons: ['arrange_return'] },
  { status: 'returned', found: true, buttons: [] },
  { status: 'closed', found: false, buttons: [] },
])('shows the report and applicable actions for $status', async ({ status, found, buttons }) => {
  backend.onPath(path, req => restRowsResponse(req, [{ ...report, status, driver_found: found }]));
  await renderScreen(DriverLostItemScreen);
  await waitFor(() => getByText(report.description));
  expect(screenText()).toContain(label('status_' + status));
  expectActions(buttons);
});

it.each([0, 125])('shows the agreed location and only a positive return fee (%i CUP)', async fee => {
  const location = 'Punto de encuentro de prueba';
  backend.onPath(path, req => restRowsResponse(req, [{
    ...report, status: 'return_arranged', driver_found: true, return_location: location, return_fee_cup: fee,
  }]));
  await renderScreen(DriverLostItemScreen);
  await waitFor(() => getByText(location));
  expect(screenText()).toContain(label('status_return_arranged'));
  expect(screenText().includes(label('return_fee_label'))).toBe(fee > 0);
  if (fee > 0) expect(screenText()).toContain(formatCUP(fee));
  expectActions(['mark_returned']);
});
