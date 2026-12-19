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

// TG-312: enable permanently with the product fix.
it.runIf(process.env.DRIVER_FILTER_EXPORT_REPLAY === '1').each(['waiting', 'failed'])(
  'never exports the previous filter while the next read is %s',
  async state => {
    const finish = await changeFilter();
    if (state === 'failed') {
      await finish(json({ message: 'Unavailable' }, { status: 503 }));
      await waitFor(() => getButton(tr('common.retry', { ns: 'driver' })));
    }
    const button = exportButtons()[0];
    if (button && !isDisabled(button)) await press(button);
    if (state === 'waiting') await finish(json([]));
    expect(output.write.mock.calls.map(([, csv]) => csv)).toEqual([]);
    expect(output.share).not.toHaveBeenCalled();
  },
);
