// TG-202 and TG-203. The driver's lost-item screen tells a failed read from an
// empty one, never offers to answer a closed report, and starts clean when the
// trip changes under a retained screen.
import { act, useReducer } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton, getByText, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { Alert } from 'react-native';
import { refocusScreens, router, setSearchParams } from '@tricigo/screen-test/expo-router';
import {
  installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import DriverLostItemScreen, { answerLostItem } from '../../../app/trip/lost-item/[id]';
import type { LostItem } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';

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
const back = () => tr('back', { ns: 'common' });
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

  it('keeps Back while the retry read is pending, and Back leaves the screen', async () => {
    let release!: () => void;
    let gate: Promise<void> | null = null;
    backend.onPath(path, async req => {
      if (gate) await gate;
      return gate ? restRowsResponse(req, [reportA]) : unavailable();
    });
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(loadError()));
    expect(queryAllButtons(back())).toHaveLength(1);
    const before = readsFor(rideA).length;
    gate = new Promise<void>(resolve => { release = resolve; });
    await press(getButton(retry()));
    await waitFor(() => expect(readsFor(rideA).length).toBe(before + 1));
    expect(screenText()).not.toContain(loadError());
    expect(queryAllButtons(back())).toHaveLength(1);
    router.back.mockClear();
    await press(getButton(back()));
    expect(router.back).toHaveBeenCalledOnce();
    await act(async () => release());
    expectOnlyReads();
  });

  it('keeps Back during the first read', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    backend.onPath(path, async req => { await gate; return restRowsResponse(req, []); });
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => expect(readsFor(rideA)).toHaveLength(1));
    expect(queryAllButtons(back())).toHaveLength(1);
    await act(async () => release());
    await waitFor(() => getByText(label('no_items')));
    expect(queryAllButtons(back())).toHaveLength(1);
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

// The screen draws the answer form only for a report that takes an answer, and
// the press handler closes over that same report, so no tap reaches the answer
// for a closed one. The answer itself refuses it, whatever the caller drew.
describe('the answer to a report', () => {
  const driverUserId = '00000000-0000-4000-8000-0000000002c1';
  const asReport = (status: string, found: boolean | null) =>
    ({ ...reportA, status, driver_found: found }) as unknown as LostItem;
  const writes = () => backend.requests.filter(req => req.method !== 'GET');

  it.each([
    { status: 'closed', found: null },
    { status: 'closed', found: false },
    { status: 'returned', found: null },
    { status: 'returned', found: true },
  ])('writes nothing for a $status report (driver_found $found)', async ({ status, found }) => {
    backend.onPath(path, req => restRowsResponse(req, [asReport(status, found)]));
    for (const answer of [true, false]) {
      await expect(answerLostItem(asReport(status, found), driverUserId, answer, 'Respuesta de prueba')).resolves.toBeNull();
    }
    expect(writes()).toHaveLength(0);
  });

  it('writes once for a report that takes an answer, as a control', async () => {
    backend.onPath(path, req => restRowsResponse(req, [{ ...reportA, status: 'found', driver_found: true }]));
    const updated = await answerLostItem(asReport('reported', null), driverUserId, true, ' Lo tengo ');
    expect(updated?.status).toBe('found');
    expect(writes().map(req => req.method)).toEqual(['PATCH']);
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

describe('a report support changes while the screen stays mounted', () => {
  it('reads the report again on focus and drops the form once it is closed', async () => {
    let status = 'reported';
    backend.onPath(path, req => restRowsResponse(req, [{ ...reportA, status }]));
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(reportA.description));
    expectAnswerForm(true);
    const before = readsFor(rideA).length;
    status = 'closed';
    await act(async () => refocusScreens());
    await waitFor(() => getByText(label('status_closed')));
    expect(readsFor(rideA).length).toBe(before + 1);
    expectAnswerForm(false);
    expectOnlyReads();
  });

  it('a failed refresh keeps the report on screen', async () => {
    let fail = false;
    backend.onPath(path, req => (fail ? unavailable() : restRowsResponse(req, [reportA])));
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(reportA.description));
    const before = readsFor(rideA).length;
    fail = true;
    await act(async () => refocusScreens());
    await waitFor(() => expect(readsFor(rideA).length).toBe(before + 1));
    await act(async () => undefined);
    expect(screenText()).toContain(reportA.description);
    expect(screenText()).not.toContain(loadError());
  });

  it('a refresh that answers after a newer one never replaces it', async () => {
    let release!: () => void;
    let gate: Promise<void> | null = null;
    let status = 'reported';
    backend.onPath(path, async req => {
      const g = gate;
      const answer = { ...reportA, status };
      if (g) await g;
      return restRowsResponse(req, [answer]);
    });
    const screen = await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(reportA.description));
    // An old read, held back, that still sees the report open.
    gate = new Promise<void>(resolve => { release = resolve; });
    await act(async () => refocusScreens());
    await waitFor(() => expect(readsFor(rideA)).toHaveLength(2));
    // A second focus while it is pending reads nothing more.
    await act(async () => refocusScreens());
    expect(readsFor(rideA)).toHaveLength(2);
    await act(async () => release());
    gate = null;
    status = 'closed';
    await act(async () => refocusScreens());
    await waitFor(() => getByText(label('status_closed')));
    expectAnswerForm(false);
    await screen.unmount();
  });
});

describe('a write that fails after the trip changed', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { id: '00000000-0000-4000-8000-0000000002c1' } as never });
  });
  let refresh: () => void;
  function Host() {
    const [, force] = useReducer((n: number) => n + 1, 0);
    refresh = force;
    return <DriverLostItemScreen />;
  }

  it('shows no alert on the next trip', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    backend.onPath(path, async req => {
      if (req.method === 'PATCH') {
        await gate;
        return json({ code: 'P0001', message: 'Error de prueba del viaje anterior' }, { status: 400 });
      }
      return restRowsResponse(req, [rideOf(req) === 'eq.' + rideB ? reportB : reportA]);
    });
    await renderScreen(Host);
    await waitFor(() => getByText(reportA.description));
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(label('found_item')));
    await waitFor(() => expect(backend.requests.some(req => req.method === 'PATCH')).toBe(true));
    setSearchParams({ id: rideB });
    await act(async () => refresh());
    await waitFor(() => getByText(reportB.description));
    await act(async () => release());
    await act(async () => undefined);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(screenText()).not.toContain('Error de prueba del viaje anterior');
  });

  it('still alerts on the same trip, as a control', async () => {
    backend.onPath(path, req => (req.method === 'PATCH'
      ? json({ code: 'P0001', message: 'Error de prueba' }, { status: 400 })
      : restRowsResponse(req, [reportA])));
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(reportA.description));
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(label('found_item')));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledOnce());
  });
});

// Cross-review of #1593: a write response that started before a newer read
// must not put back the state that read replaced. Support closes the report
// while the driver's write is on its way; the refresh shows it closed, and the
// late write response arrives after.
describe('a write response that arrives after a newer read', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { id: '00000000-0000-4000-8000-0000000002c1' } as never });
  });

  const cases = [
    {
      name: 'found',
      start: { status: 'reported', driver_found: null },
      written: { status: 'found', driver_found: true },
      button: 'found_item',
      gone: ['arrange_return', 'mark_returned', 'found_item', 'not_found_item'],
    },
    {
      name: 'arrange return',
      start: { status: 'found', driver_found: true },
      written: { status: 'return_arranged', driver_found: true },
      button: 'arrange_return',
      gone: ['arrange_return', 'mark_returned'],
    },
    {
      name: 'mark returned',
      start: { status: 'return_arranged', driver_found: true },
      written: { status: 'returned', driver_found: true },
      button: 'mark_returned',
      gone: ['arrange_return', 'mark_returned'],
    },
  ];

  it.each(cases)('$name: the closed report stays closed', async ({ start, written, button, gone }) => {
    let server: Record<string, unknown> = { ...reportA, ...start };
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    backend.onPath(path, async req => {
      if (req.method === 'PATCH') {
        server = { ...server, ...written };
        const answer = server;
        await gate;
        return restRowsResponse(req, [answer]);
      }
      return restRowsResponse(req, [server]);
    });
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(reportA.description));
    await press(getButton(label(button)));
    await waitFor(() => expect(backend.requests.some(req => req.method === 'PATCH')).toBe(true));
    // Support closes the report; the refresh shows it closed.
    server = { ...server, status: 'closed' };
    await act(async () => refocusScreens());
    await waitFor(() => getByText(label('status_closed')));
    await act(async () => release());
    await act(async () => undefined);
    await act(async () => undefined);
    expect(screenText()).toContain(label('status_closed'));
    expect(screenText()).not.toContain(label('status_' + written.status));
    for (const key of gone) expect(queryAllButtons(label(key)), key).toHaveLength(0);
  });

  it('in the normal order, the write shows and the next refresh shows support\'s change', async () => {
    let server: Record<string, unknown> = { ...reportA };
    backend.onPath(path, req => {
      if (req.method === 'PATCH') server = { ...server, status: 'found', driver_found: true };
      return restRowsResponse(req, [server]);
    });
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(reportA.description));
    await press(getButton(label('found_item')));
    await waitFor(() => expect(queryAllButtons(label('arrange_return'))).toHaveLength(1));
    server = { ...server, status: 'closed' };
    await act(async () => refocusScreens());
    await waitFor(() => getByText(label('status_closed')));
    expect(queryAllButtons(label('arrange_return'))).toHaveLength(0);
  });
});

// Cross-review of #1593, round 2: a read that started after the write was sent
// but before its response can carry the state before the write. Once the write
// response is on screen, that read must not put the old state back; the
// screen reads again and ends on what the server has.
describe('a read that started before the write response arrived', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { id: '00000000-0000-4000-8000-0000000002c1' } as never });
  });

  const cases = [
    {
      name: 'found',
      start: { status: 'reported', driver_found: null },
      written: { status: 'found', driver_found: true },
      button: 'found_item',
    },
    {
      name: 'arrange return',
      start: { status: 'found', driver_found: true },
      written: { status: 'return_arranged', driver_found: true },
      button: 'arrange_return',
    },
    {
      name: 'mark returned',
      start: { status: 'return_arranged', driver_found: true },
      written: { status: 'returned', driver_found: true },
      button: 'mark_returned',
    },
  ];

  function heldBackend(start: Record<string, unknown>, written: Record<string, unknown>) {
    const state = { server: { ...reportA, ...start } as Record<string, unknown> };
    let releasePatch!: () => void;
    const patchGate = new Promise<void>(resolve => { releasePatch = resolve; });
    let releaseGet!: () => void;
    let getGate: Promise<void> | null = null;
    backend.onPath(path, async req => {
      if (req.method === 'PATCH') {
        // The write is applied on the server only when released.
        await patchGate;
        state.server = { ...state.server, ...written };
        return restRowsResponse(req, [state.server]);
      }
      const answer = state.server;
      const g = getGate;
      if (g) await g;
      return restRowsResponse(req, [answer]);
    });
    return {
      state,
      releasePatch: () => releasePatch(),
      holdGets: () => { getGate = new Promise<void>(resolve => { releaseGet = resolve; }); },
      releaseGets: () => { const r = releaseGet; getGate = null; r(); },
    };
  }

  it.each(cases)('$name: the written state stays after the old read answers', async ({ start, written, button }) => {
    const b = heldBackend(start, written);
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(reportA.description));
    await press(getButton(label(button)));
    await waitFor(() => expect(backend.requests.some(req => req.method === 'PATCH')).toBe(true));
    // A refocus read starts and captures the state before the write.
    b.holdGets();
    const before = readsFor(rideA).length;
    await act(async () => refocusScreens());
    await waitFor(() => expect(readsFor(rideA).length).toBe(before + 1));
    // The write completes and shows.
    await act(async () => b.releasePatch());
    await waitFor(() => getByText(label('status_' + written.status)));
    // The old read answers last.
    await act(async () => b.releaseGets());
    await act(async () => undefined);
    await act(async () => undefined);
    expect(screenText()).toContain(label('status_' + written.status));
    expect(screenText()).not.toContain(label('status_' + start.status));
    expect(queryAllButtons(label(button)), button).toHaveLength(0);
    // The dropped read is followed by one fresh read, which shows the same.
    await waitFor(() => expect(readsFor(rideA).length).toBe(before + 2));
    await act(async () => undefined);
    expect(screenText()).toContain(label('status_' + written.status));
    expect(queryAllButtons(label(button)), button).toHaveLength(0);
  });

  it('a dropped read that saw the report closed: the next read shows it closed', async () => {
    const state = { server: { ...reportA } as Record<string, unknown> };
    let releasePatch!: () => void;
    const patchGate = new Promise<void>(resolve => { releasePatch = resolve; });
    let releaseGet!: () => void;
    let getGate: Promise<void> | null = null;
    backend.onPath(path, async req => {
      if (req.method === 'PATCH') {
        const answer = { ...state.server, status: 'found', driver_found: true };
        state.server = answer;
        await patchGate;
        return restRowsResponse(req, [answer]);
      }
      const answer = state.server;
      const g = getGate;
      if (g) await g;
      return restRowsResponse(req, [answer]);
    });
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(reportA.description));
    await press(getButton(label('found_item')));
    await waitFor(() => expect(backend.requests.some(req => req.method === 'PATCH')).toBe(true));
    // Support closes the report; a refocus read sees it closed and is held.
    state.server = { ...state.server, status: 'closed' };
    getGate = new Promise<void>(resolve => { releaseGet = resolve; });
    const before = readsFor(rideA).length;
    await act(async () => refocusScreens());
    await waitFor(() => expect(readsFor(rideA).length).toBe(before + 1));
    await act(async () => releasePatch());
    await waitFor(() => getByText(label('status_found')));
    getGate = null;
    await act(async () => releaseGet());
    await waitFor(() => getByText(label('status_closed')));
    expect(screenText()).not.toContain(label('status_found'));
    expect(queryAllButtons(label('arrange_return'))).toHaveLength(0);
  });
});
