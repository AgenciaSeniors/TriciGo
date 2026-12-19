import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  flush, getButton, getByText, isDisabled, press, queryAllButtons, renderScreen, waitFor,
} from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useDriverStore } from '@/stores/driver.store';
import TripsScreen from '../../../app/(tabs)/trips';

const output = vi.hoisted(() => ({
  write: vi.fn(async (_path: string, _csv: string) => undefined),
  share: vi.fn(async () => undefined),
}));
vi.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'memory://test/', EncodingType: { UTF8: 'utf8' }, writeAsStringAsync: output.write,
}));
vi.mock('expo-sharing', () => ({ shareAsync: output.share }));

const driverId = '00000000-0000-4000-8000-000000000012';
const path = '/rest/v1/rides';
const label = (key: string) => tr('trips_history.' + key, { ns: 'driver' });
const exportButtons = () => queryAllButtons(label('export_csv'));
let backend: FakeSupabase;

function trip(status: 'completed' | 'canceled') {
  const time = '2026-12-08T12:00:00Z';
  const name = status === 'completed' ? 'Alpha' : 'Bravo';
  return {
    id: name, driver_id: driverId, status, service_type: 'moto_standard', payment_method: 'cash',
    pickup_address: 'Origen ' + name, dropoff_address: 'Destino ' + name, created_at: time,
    completed_at: status === 'completed' ? time : null, canceled_at: status === 'canceled' ? time : null,
    actual_distance_m: 1200, actual_duration_s: 300, ride_pricing_snapshots: [],
  };
}

beforeEach(() => {
  output.write.mockClear();
  output.share.mockClear();
  useDriverStore.getState().setProfile({ id: driverId } as never);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/platform_config', emptyRestResponse);
});

async function changeFilter() {
  backend.onPath(path, () => json([trip('completed')]));
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(/Origen Alpha/));
  await press(getButton(label('filters')));
  let finish!: (response: Response) => void;
  const next = new Promise<Response>(resolve => { finish = resolve; });
  backend.onPath(path, () => next);
  await press(getByText(label('canceled')));
  const statuses = backend.requests.filter(req => req.path.startsWith(path + '?'))
    .map(req => new URLSearchParams(req.path.split('?')[1]).get('status'));
  expect(statuses).toEqual(['in.(completed,disputed)', 'in.(canceled)']);
  expect(backend.requests.every(req => req.method === 'GET')).toBe(true);
  expect(queryAllButtons(/Origen Alpha/)).toHaveLength(0);
  return async (response: Response) => {
    await act(async () => { finish(response); });
    await flush();
  };
}

async function exportCurrentTrip() {
  await waitFor(() => getButton(/Origen Bravo/));
  await press(getButton(label('export_csv')));
  expect(output.write).toHaveBeenCalledTimes(1);
  const csv = output.write.mock.calls[0]![1];
  expect(csv).toContain('Origen Bravo');
  expect(csv).not.toContain('Origen Alpha');
  expect(output.share).toHaveBeenCalledTimes(1);
}

it('exports the canceled trip after the new filter succeeds', async () => {
  const finish = await changeFilter();
  await finish(json([trip('canceled')]));
  await exportCurrentTrip();
});

it('removes export when the new filter matches no trips', async () => {
  const finish = await changeFilter();
  await finish(json([]));
  await waitFor(() => getByText(label('no_results_title')));
  expect(exportButtons()).toHaveLength(0);
});

it('exports only the new result after retrying a failed filter', async () => {
  const finish = await changeFilter();
  await finish(json({ message: 'Unavailable' }, { status: 503 }));
  const retry = await waitFor(() => getButton(tr('common.retry', { ns: 'driver' })));
  backend.onPath(path, () => json([trip('canceled')]));
  await press(retry);
  await exportCurrentTrip();
});

// TG-312: export never serializes rows kept from a previous filter.
it.each(['waiting', 'failed'])(
  'never exports the previous filter while the next read is %s',
  async state => {
    const finish = await changeFilter();
    if (state === 'failed') {
      await finish(json({ message: 'Unavailable' }, { status: 503 }));
      await waitFor(() => getButton(tr('common.retry', { ns: 'driver' })));
    }
    await pressExportIfOffered();
    if (state === 'waiting') await finish(json([]));
    expect(exportedCsvs()).toEqual([]);
    expect(output.share).not.toHaveBeenCalled();
  },
);

function deferred() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(r => { resolve = r; });
  return {
    promise,
    finish: async (response: Response) => { await act(async () => { resolve(response); }); await flush(); },
  };
}

const statusOf = (req: { path: string }) => new URLSearchParams(req.path.split('?')[1]).get('status');
const exportedCsvs = () => output.write.mock.calls.map(([, csv]) => csv);

async function pressExportIfOffered() {
  const button = exportButtons()[0];
  if (button && !isDisabled(button)) await press(button);
}

it('exports only the last filter after quick changes and a late answer from an older one', async () => {
  backend.onPath(path, () => json([trip('completed')]));
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(/Origen Alpha/));
  await press(getButton(label('filters')));
  const canceledRead = deferred();
  const allRead = deferred();
  backend.onPath(path, req => (statusOf(req) === 'in.(canceled)' ? canceledRead.promise : allRead.promise));
  await press(getByText(label('canceled')));
  await press(getByText(label('all_statuses')));
  await pressExportIfOffered();
  expect(exportedCsvs()).toEqual([]);
  await allRead.finish(json([trip('canceled')]));
  await canceledRead.finish(json([{ ...trip('canceled'), id: 'Late', pickup_address: 'Origen Late' }]));
  expect(queryAllButtons(/Origen Late/)).toHaveLength(0);
  await exportCurrentTrip();
  expect(output.write.mock.calls[0]![1]).not.toContain('Origen Late');
});

it('does not export the previous rows while clearing filters is pending', async () => {
  const finish = await changeFilter();
  await finish(json([trip('canceled')]));
  await waitFor(() => getButton(/Origen Bravo/));
  const read = deferred();
  backend.onPath(path, () => read.promise);
  await press(getButton(label('clear_filters')));
  expect(queryAllButtons(/Origen Bravo/)).toHaveLength(0);
  await pressExportIfOffered();
  expect(exportedCsvs()).toEqual([]);
  await read.finish(json([{ ...trip('completed'), id: 'Charlie', pickup_address: 'Origen Charlie' }]));
  await waitFor(() => getButton(/Origen Charlie/));
  await press(getButton(label('export_csv')));
  expect(exportedCsvs()).toHaveLength(1);
  expect(exportedCsvs()[0]).toContain('Origen Charlie');
  expect(exportedCsvs()[0]).not.toContain('Origen Bravo');
});

it('does not export the previous driver rows after the driver changes', async () => {
  backend.onPath(path, () => json([trip('completed')]));
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(/Origen Alpha/));
  const read = deferred();
  backend.onPath(path, () => read.promise);
  const otherDriver = '00000000-0000-4000-8000-000000000099';
  await act(async () => { useDriverStore.getState().setProfile({ id: otherDriver } as never); });
  await flush();
  await pressExportIfOffered();
  expect(exportedCsvs()).toEqual([]);
  await read.finish(json([{ ...trip('completed'), id: 'Delta', driver_id: otherDriver, pickup_address: 'Origen Delta' }]));
  await waitFor(() => getButton(/Origen Delta/));
  await press(getButton(label('export_csv')));
  expect(exportedCsvs()).toHaveLength(1);
  expect(exportedCsvs()[0]).toContain('Origen Delta');
  expect(exportedCsvs()[0]).not.toContain('Origen Alpha');
});

it('does not export while a retry after a failure is pending', async () => {
  const finish = await changeFilter();
  await finish(json({ message: 'Unavailable' }, { status: 503 }));
  const retry = await waitFor(() => getButton(tr('common.retry', { ns: 'driver' })));
  const read = deferred();
  backend.onPath(path, () => read.promise);
  await press(retry);
  await pressExportIfOffered();
  expect(exportedCsvs()).toEqual([]);
  await read.finish(json([trip('canceled')]));
  await exportCurrentTrip();
});
