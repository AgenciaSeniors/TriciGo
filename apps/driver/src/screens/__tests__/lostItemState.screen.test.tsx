// TG-202 and TG-203. The driver's lost-item screen tells a failed read from an
// empty one, never offers to answer a closed report, and starts clean when the
// trip changes under a retained screen.
import { act, useReducer } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getButton, getByText, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import {
  installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import DriverLostItemScreen from '../../../app/trip/lost-item/[id]';

const rideA = '00000000-0000-4000-8000-0000000002a1';
const rideB = '00000000-0000-4000-8000-0000000002b1';
const path = '/rest/v1/lost_items';
const reportA = {
  id: '00000000-0000-4000-8000-0000000002a2',
  ride_id: rideA,
  category: 'keys',
  description: 'Llavero de prueba con cinta azul',
  status: 'reported',
  driver_found: null,
};
const reportB = {
  id: '00000000-0000-4000-8000-0000000002b2',
  ride_id: rideB,
  category: 'phone',
  description: 'Teléfono de prueba con funda verde',
  status: 'reported',
  driver_found: null,
};
const label = (key: string) => tr('lost_found.' + key, { ns: 'driver' });
const loadError = () => label('load_error');
const retry = () => tr('retry', { ns: 'common' });
const answers = ['found_item', 'not_found_item'];
let backend: FakeSupabase;

const unavailable = () => json({ code: 'PGRST000', message: 'unavailable' }, { status: 503 });
const rideOf = (req: FakeRequest) => new URLSearchParams(req.path.split('?')[1]).get('ride_id');
const readsFor = (ride: string) =>
  backend.requests.filter(req => req.method === 'GET' && rideOf(req) === 'eq.' + ride);

function expectAnswerForm(shown: boolean) {
  for (const key of answers) expect(queryAllButtons(label(key)), key).toHaveLength(shown ? 1 : 0);
  const placeholder = label('response_placeholder');
  const fields = Array.from(document.querySelectorAll('input, textarea'))
    .filter(f => f.getAttribute('placeholder') === placeholder);
  expect(fields).toHaveLength(shown ? 1 : 0);
}

function expectOnlyReads() {
  expect(backend.requests.every(req => req.method === 'GET')).toBe(true);
}

beforeEach(() => {
  setSearchParams({ id: rideA });
  backend = installFakeSupabase();
});

describe('first read', () => {
  it('shows the empty message only after a successful empty read', async () => {
    backend.onPath(path, req => restRowsResponse(req, []));
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(label('no_items')));
    expect(screenText()).not.toContain(loadError());
    expect(queryAllButtons(retry())).toHaveLength(0);
    expectOnlyReads();
  });

  it('says the read failed on a 503, and the retry reads this trip again', async () => {
    let fail = true;
    backend.onPath(path, req => (fail ? unavailable() : restRowsResponse(req, [reportA])));
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(loadError()));
    expect(screenText()).not.toContain(label('no_items'));
    expectAnswerForm(false);
    const before = readsFor(rideA).length;
    fail = false;
    await press(getButton(retry()));
    await waitFor(() => getByText(reportA.description));
    expect(readsFor(rideA).length).toBe(before + 1);
    expect(screenText()).not.toContain(loadError());
    expectAnswerForm(true);
    expectOnlyReads();
  });

  it('keeps showing the failure when the retry fails, and a double tap reads once', async () => {
    let release!: () => void;
    let gate: Promise<void> | null = null;
    backend.onPath(path, async () => {
      if (gate) await gate;
      return unavailable();
    });
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(loadError()));
    const before = readsFor(rideA).length;
    gate = new Promise<void>(resolve => { release = resolve; });
    const button = getButton(retry());
    // Both taps land before React draws the loading state.
    await act(async () => { button.click(); button.click(); });
    await waitFor(() => expect(readsFor(rideA).length).toBe(before + 1));
    await act(async () => release());
    await waitFor(() => getByText(loadError()));
    expect(readsFor(rideA).length).toBe(before + 1);
    expect(screenText()).not.toContain(label('no_items'));
    expectOnlyReads();
  });

  it('an unmount during the retry leaves nothing behind', async () => {
    let release!: () => void;
    let gate: Promise<void> | null = null;
    backend.onPath(path, async req => {
      if (gate) await gate;
      return gate ? restRowsResponse(req, [reportA]) : unavailable();
    });
    const screen = await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(loadError()));
    gate = new Promise<void>(resolve => { release = resolve; });
    await press(getButton(retry()));
    await screen.unmount();
    await act(async () => release());
    expect(screenText()).not.toContain(reportA.description);
    expectOnlyReads();
  });

  it.each(['', 'no-es-un-viaje'])('a trip parameter that is not a trip reads nothing (%j)', async id => {
    setSearchParams({ id });
    backend.onPath(path, req => restRowsResponse(req, [reportA]));
    await renderScreen(DriverLostItemScreen);
    expect(backend.requests).toHaveLength(0);
    expect(screenText()).toContain(label('invalid_trip'));
    expect(screenText()).not.toContain(reportA.description);
  });
});

describe('answer form', () => {
  it.each([
    { status: 'closed', found: null },
    { status: 'closed', found: false },
    { status: 'returned', found: null },
    { status: 'returned', found: true },
  ])('is absent for a $status report (driver_found $found)', async ({ status, found }) => {
    backend.onPath(path, req => restRowsResponse(req, [{ ...reportA, status, driver_found: found }]));
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(reportA.description));
    expect(screenText()).toContain(label('status_' + status));
    expectAnswerForm(false);
    expectOnlyReads();
  });

  it.each([
    { status: 'reported', found: null, shown: true },
    { status: 'found', found: true, shown: false },
    { status: 'not_found', found: false, shown: false },
  ])('follows the answer for a $status report', async ({ status, found, shown }) => {
    backend.onPath(path, req => restRowsResponse(req, [{ ...reportA, status, driver_found: found }]));
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(reportA.description));
    expectAnswerForm(shown);
  });
});

describe('a retained screen whose trip changes', () => {
  let refresh: () => void;
  function Host() {
    const [, force] = useReducer((n: number) => n + 1, 0);
    refresh = force;
    return <DriverLostItemScreen />;
  }

  async function openFirstWithDraft() {
    await renderScreen(Host);
    await waitFor(() => getByText(reportA.description));
    await typeInto(getField(label('response_placeholder')), 'Borrador del viaje anterior');
    expect(getField(label('response_placeholder')).value).toBe('Borrador del viaje anterior');
  }

  async function switchTrip() {
    setSearchParams({ id: rideB });
    await act(async () => refresh());
  }

  it('shows nothing of the first trip while the second read is pending', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    backend.onPath(path, async req => {
      if (rideOf(req) === 'eq.' + rideB) { await gate; return restRowsResponse(req, [reportB]); }
      return restRowsResponse(req, [reportA]);
    });
    await openFirstWithDraft();
    await switchTrip();
    await waitFor(() => expect(readsFor(rideB)).toHaveLength(1));
    expect(screenText()).not.toContain(reportA.description);
    expectAnswerForm(false);
    await act(async () => release());
    await waitFor(() => getByText(reportB.description));
    expect(getField(label('response_placeholder')).value).toBe('');
    expectOnlyReads();
  });

  it('a 503 for the second trip shows the failure, not the first report', async () => {
    backend.onPath(path, req => (rideOf(req) === 'eq.' + rideB ? unavailable() : restRowsResponse(req, [reportA])));
    await openFirstWithDraft();
    await switchTrip();
    await waitFor(() => getByText(loadError()));
    expect(screenText()).not.toContain(reportA.description);
    expect(screenText()).not.toContain(label('no_items'));
    expectAnswerForm(false);
    expectOnlyReads();
  });

  it('a closed second report shows no answer form and no draft', async () => {
    backend.onPath(path, req => restRowsResponse(req, [
      rideOf(req) === 'eq.' + rideB ? { ...reportB, status: 'closed' } : reportA,
    ]));
    await openFirstWithDraft();
    await switchTrip();
    await waitFor(() => getByText(reportB.description));
    expectAnswerForm(false);
    expect(screenText()).not.toContain('Borrador del viaje anterior');
  });

  it('a reported second report starts with an empty draft', async () => {
    backend.onPath(path, req => restRowsResponse(req, [rideOf(req) === 'eq.' + rideB ? reportB : reportA]));
    await openFirstWithDraft();
    await switchTrip();
    await waitFor(() => getByText(reportB.description));
    expect(getField(label('response_placeholder')).value).toBe('');
    expect(screenText()).not.toContain(reportA.description);
  });

  it('a late first response never replaces the second trip', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    backend.onPath(path, async req => {
      if (rideOf(req) === 'eq.' + rideA) { await gate; return restRowsResponse(req, [reportA]); }
      return restRowsResponse(req, [reportB]);
    });
    await renderScreen(Host);
    await waitFor(() => expect(readsFor(rideA)).toHaveLength(1));
    await switchTrip();
    await waitFor(() => getByText(reportB.description));
    await act(async () => release());
    await waitFor(() => expect(readsFor(rideA)).toHaveLength(1));
    expect(screenText()).toContain(reportB.description);
    expect(screenText()).not.toContain(reportA.description);
    expectOnlyReads();
  });
});
