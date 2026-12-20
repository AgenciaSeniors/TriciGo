// TG-418. Keep server commit, read sampling and HTTP delivery independent.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, getField, press, queryAllButtons, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { networkAttempts } from '@tricigo/screen-test/network';
import type { LostItem } from '@tricigo/types';
import DriverLostItemScreen from '../../../app/trip/lost-item/[id]';
import { useAuthStore } from '@/stores/auth.store';

type Report = Pick<LostItem, 'id' | 'ride_id' | 'driver_id' | 'category' | 'description' | 'status' | 'driver_found' | 'updated_at'>;
const report: Report = {
  id: '00000000-0000-4000-8000-00000000000a',
  ride_id: '00000000-0000-4000-8000-000000000418',
  driver_id: '00000000-0000-4000-8000-000000000419',
  category: 'keys', description: 'Report A', status: 'reported',
  driver_found: null, updated_at: '2026-12-20T10:00:00Z',
};
const found: Report = { ...report, status: 'found', driver_found: true, updated_at: '2026-12-20T10:01:00Z' };
const arranged: Report = { ...found, status: 'return_arranged', updated_at: '2026-12-20T10:02:00Z' };
const returned: Report = { ...arranged, status: 'returned', updated_at: '2026-12-20T10:03:00Z' };
const closed: Report = { ...found, status: 'closed', updated_at: '2026-12-20T10:04:00Z' };
const label = (key: string) => tr('lost_found.' + key, { ns: 'driver' });
const actions = () => ['found_item', 'not_found_item', 'arrange_return', 'mark_returned']
  .filter(key => queryAllButtons(label(key)).length > 0);

beforeEach(() => {
  setSearchParams({ id: report.ride_id });
  useAuthStore.setState({ user: { id: report.driver_id } as never });
});
afterEach(() => {
  vi.restoreAllMocks();
  expect(networkAttempts()).toEqual([]);
});

function gate() {
  let resolve!: () => void;
  const wait = new Promise<void>(done => { resolve = done; });
  return { wait, async release() { await act(async () => resolve()); await flush(); } };
}

async function open(initial = report, saved = found) {
  const backend = installFakeSupabase();
  const state = {
    latest: initial, reads: 0, errors: 0, offline: false,
    // A read can be held before taking the snapshot or after taking it.
    beforeSample: undefined as ReturnType<typeof gate> | undefined,
    afterSample: undefined as ReturnType<typeof gate> | undefined,
    beforeCommit: undefined as ReturnType<typeof gate> | undefined,
    afterCommit: undefined as ReturnType<typeof gate> | undefined,
  };
  backend.onPath('/rest/v1/lost_items', async req => {
    if (req.method === 'PATCH') {
      if (state.beforeCommit) await state.beforeCommit.wait;
      state.latest = saved;
      if (state.afterCommit) await state.afterCommit.wait;
      return restRowsResponse(req, [saved]);
    }
    state.reads++;
    if (state.offline) {
      state.errors++;
      return json({ code: 'PGRST000', message: 'Simulated unavailable' }, { status: 503 });
    }
    if (state.beforeSample) await state.beforeSample.wait;
    const snapshot = state.latest;
    if (state.afterSample) await state.afterSample.wait;
    return restRowsResponse(req, [snapshot]);
  });

  const writes = () => backend.requests.filter(req => req.method === 'PATCH');
  const save = async (action = 'found_item') => {
    await press(getButton(label(action)));
    await flush();
    expect(writes()).toHaveLength(1);
    const request = writes()[0]!;
    expect(new URLSearchParams(request.path.split('?')[1]).get('id')).toBe('eq.' + initial.id);
    expect(request.body).toMatchObject({ status: saved.status });
  };
  const refresh = async () => {
    const count = state.reads;
    await act(async () => refocusScreens());
    await flush();
    expect(state.reads).toBeGreaterThan(count);
  };
  await renderScreen(DriverLostItemScreen);
  await waitFor(() => getByText(initial.description));
  expect(state.reads).toBe(1);
  return { state, save, refresh, writes };
}

const transitions = [
  { action: 'found_item', initial: report, saved: found, next: ['arrange_return'] },
  { action: 'arrange_return', initial: found, saved: arranged, next: ['mark_returned'] },
  { action: 'mark_returned', initial: arranged, saved: returned, next: [] },
];

it.each(transitions)('applies a delayed $action confirmation once', async ({ action, initial, saved, next }) => {
  const { state, save, writes } = await open(initial, saved);
  state.afterCommit = gate();
  await save(action);
  expect(state.latest.status).toBe(saved.status);
  expect(getByText(label('status_' + initial.status))).toBeTruthy();
  await state.afterCommit.release();
  await waitFor(() => getByText(label('status_' + saved.status)));
  expect(actions()).toEqual(next);
  expect(writes()).toHaveLength(1);
});

// The original screen on f60c0ff7 only reads on mount. Run these cases on
// the focus-aware screen per the TG-418 plan, including after its integration.
describe.runIf(process.env.TG418_REPRO === '1')('overlapping report operations', () => {
  it('1. a delayed save reply cannot reopen a newer support closure', async () => {
    const { state, save, refresh, writes } = await open();
    state.afterCommit = gate();
    await save();
    expect(state.latest).toBe(found);
    state.latest = closed;
    await refresh();
    await waitFor(() => getByText(label('status_closed')));
    await state.afterCommit.release();
    expect(writes()).toHaveLength(1);
    expect(actions()).toEqual([]);
    expect(getByText(label('status_closed'))).toBeTruthy();
  });

  it.each(transitions)('2. a second refresh cannot undo $action', async ({ action, initial, saved, next }) => {
    const { state, save, refresh, writes } = await open(initial, saved);
    state.beforeCommit = gate();
    await save(action);
    await refresh();
    state.afterSample = gate();
    await refresh();
    expect(state.reads).toBe(3);
    await state.beforeCommit.release();
    const delayed = state.afterSample;
    state.afterSample = undefined;
    await delayed.release();
    expect(writes()).toHaveLength(1);
    expect(state.latest).toBe(saved);
    expect(actions()).toEqual(next);
    expect(getByText(label('status_' + saved.status))).toBeTruthy();
  });

  it('3. an earlier request can deliver a later closure', async () => {
    const { state, save, refresh, writes } = await open();
    state.beforeSample = gate();
    await refresh();
    await save();
    await waitFor(() => getByText(label('status_found')));
    state.latest = closed;
    const delayed = state.beforeSample;
    state.beforeSample = undefined;
    await delayed.release();
    expect(writes()).toHaveLength(1);
    expect(actions()).toEqual([]);
    expect(getByText(label('status_closed'))).toBeTruthy();
  });

  it.each(['reply', 'return'])('4. a replacement report cannot inherit %s fields', async mode => {
    const { state, refresh, writes } = await open(mode === 'reply' ? report : found);
    const fields = mode === 'reply'
      ? [[label('response_placeholder'), 'Draft A']]
      : [['0', '45'], [label('return_location_label'), 'Place A'], [label('return_notes_label'), 'Note A']];
    const values = () => fields.map(([name]) => getField(name!).value);
    for (const [name, value] of fields) await typeInto(getField(name!), value!);
    await refresh();
    expect(values()).toEqual(fields.map(([, value]) => value));
    state.latest = { ...state.latest, id: '00000000-0000-4000-8000-00000000000b', description: 'Report B' };
    state.afterSample = gate();
    await refresh();
    await state.afterSample.release();
    await waitFor(() => getByText('Report B'));
    expect(writes()).toHaveLength(0);
    expect(values()).toEqual(fields.map(() => ''));
  });

  it('5. a failed reconciliation cannot undo a confirmed save', async () => {
    const { state, save, refresh, writes } = await open();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.beforeCommit = gate();
    await save();
    await refresh();
    state.offline = true;
    await state.beforeCommit.release();
    // A screen without automatic reconciliation can only encounter the
    // failed read on the next focus. Exercise that path explicitly.
    if (state.errors === 0) await refresh();
    await waitFor(() => expect(errors).toHaveBeenCalled(), 14000);
    expect(state.errors).toBeGreaterThan(0);
    expect(state.latest).toBe(found);
    expect(writes()).toHaveLength(1);
    expect(actions()).toEqual(['arrange_return']);
  }, 20000);
});
