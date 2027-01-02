// TG-418. Hold one HTTP response while another changes the report on screen.
import { act } from 'react';
import { beforeEach, expect, it } from 'vitest';
import {
  getButton, getByText, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import DriverLostItemScreen from '../../../app/trip/lost-item/[id]';
import { useAuthStore } from '@/stores/auth.store';

const t0 = '2026-12-01T10:00:00+00:00';
const t1 = '2026-12-01T10:01:00+00:00';
const t2 = '2026-12-01T10:02:00+00:00';
const report = {
  id: '00000000-0000-4000-8000-0000000002a2',
  ride_id: '00000000-0000-4000-8000-0000000002a1',
  category: 'keys',
  description: 'Llavero de prueba',
  status: 'reported',
  driver_found: null,
  created_at: t0,
  updated_at: t0,
};
const found = { ...report, status: 'found', driver_found: true, updated_at: t1 };
const label = (key: string) => tr('lost_found.' + key, { ns: 'driver' });
const focus = async () => { await act(async () => refocusScreens()); };
const answer = async () => press(getButton(label('found_item')));

function hold() {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  return { gate, release: async () => { await act(async () => release()); } };
}

beforeEach(() => {
  setSearchParams({ id: report.ride_id });
  useAuthStore.setState({ user: { id: '00000000-0000-4000-8000-0000000002c1' } as never });
});

async function open() {
  const backend = installFakeSupabase();
  const replies = {
    rows: [report] as object[],
    fail: false,
    read: undefined as Promise<void> | undefined,
    write: undefined as Promise<void> | undefined,
    count: (method: string) => backend.requests.filter(req => req.method === method).length,
  };
  backend.onPath('/rest/v1/lost_items', async req => {
    if (req.method === 'PATCH') {
      await replies.write;
      return restRowsResponse(req, [found]);
    }
    const { rows, fail, read } = replies;
    await read;
    return fail
      ? json({ code: 'PGRST000', message: 'unavailable' }, { status: 503 })
      : restRowsResponse(req, rows);
  });
  await renderScreen(DriverLostItemScreen);
  await waitFor(() => getByText(report.description));
  return replies;
}

async function answerDuringRead(rows: object[]) {
  const replies = await open();
  const pending = hold();
  replies.rows = rows;
  replies.read = pending.gate;
  await focus();
  await waitFor(() => expect(replies.count('GET')).toBe(2));
  await answer();
  await waitFor(() => getByText(label('status_found')));
  await pending.release();
}

it('keeps a newer return arrangement when the older answer arrives last', async () => {
  const replies = await open();
  const pending = hold();
  replies.write = pending.gate;
  await answer();
  await waitFor(() => expect(replies.count('PATCH')).toBe(1));
  replies.rows = [{ ...found, status: 'return_arranged', updated_at: t2 }];
  await focus();
  await waitFor(() => getByText(label('status_return_arranged')));
  await pending.release();
  expect(screenText()).toContain(label('status_return_arranged'));
  expect(queryAllButtons(label('arrange_return'))).toHaveLength(0);
});

it('accepts a later support closure from a read started before the answer', async () => {
  await answerDuringRead([{ ...found, status: 'closed', updated_at: t2 }]);
  expect(screenText()).toContain(label('status_closed'));
  expect(queryAllButtons(label('arrange_return'))).toHaveLength(0);
});

it('ignores a pre-answer snapshot from a read started before the answer', async () => {
  await answerDuringRead([report]);
  expect(screenText()).toContain(label('status_found'));
  getButton(label('arrange_return'));
});

it('ignores an empty read started before the confirmed answer', async () => {
  await answerDuringRead([]);
  expect(screenText()).toContain(label('status_found'));
});

it('keeps the confirmed answer and both answer buttons hidden after a failed focus read', async () => {
  const replies = await open();
  await answer();
  await waitFor(() => getByText(label('status_found')));
  expect(replies.count('GET')).toBe(1);
  replies.fail = true;
  await focus();
  expect(replies.count('GET')).toBe(2);
  expect(screenText()).toContain(label('status_found'));
  expect(screenText()).not.toContain(label('load_error'));
  for (const key of ['found_item', 'not_found_item']) {
    expect(queryAllButtons(label(key))).toHaveLength(0);
  }
});

it('clears drafts for a newer report and ignores a late answer for the previous one', async () => {
  const replies = await open();
  const pending = hold();
  replies.write = pending.gate;
  const field = () => getField(label('response_placeholder'));
  await typeInto(field(), 'Primer borrador');
  await answer();
  await waitFor(() => expect(replies.count('PATCH')).toBe(1));
  const newer = {
    ...report, id: '00000000-0000-4000-8000-0000000002d2',
    description: 'Otra llave', created_at: t2, updated_at: t2,
  };
  replies.rows = [newer];
  await focus();
  await waitFor(() => getByText(newer.description));
  expect(field().value).toBe('');
  await pending.release();
  expect(screenText()).toContain(newer.description);
  expect(field().value).toBe('');
});

it('advances but never regresses at equal update times', async () => {
  const replies = await open();
  replies.rows = [{ ...found, updated_at: t0 }];
  await focus();
  await waitFor(() => getByText(label('status_found')));
  replies.rows = [report];
  await focus();
  expect(replies.count('GET')).toBe(3);
  expect(screenText()).toContain(label('status_found'));
});

it('keeps the latest details even when the status and millisecond match', async () => {
  const replies = await open();
  const latest = {
    ...report, description: 'Llavero con cinta azul', updated_at: '2026-12-01T10:00:00.000002+00:00',
  };
  replies.rows = [latest];
  await focus();
  await waitFor(() => getByText(latest.description));
  replies.rows = [{ ...report, updated_at: '2026-12-01T10:00:00.000001+00:00' }];
  await focus();
  expect(replies.count('GET')).toBe(3);
  expect(screenText()).toContain(latest.description);
});
