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

it('a return of «1,500» CUP is arranged for 1500, not for 1', async () => {
  backend.onPath(path, req => restRowsResponse(req, [{ ...reportA, status: 'found', driver_found: true }]));
  await renderScreen(DriverLostItemScreen);
  await waitFor(() => getByText(reportA.description));
  await typeInto(getField('0'), '1,500');
  expect(getField('0').value).toBe('1500');
  await press(getButton(label('arrange_return')));
  const writes = () => backend.requests.filter(req => req.method === 'PATCH');
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0]!.body).toMatchObject({ return_fee_cup: 1500 });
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

// Support can close a report and the passenger open another on the same trip
// (00041 keeps one open report per trip). The drafts belong to one report.
describe('a newer report on the same trip, read on focus', () => {
  const draft = 'Encontré las llaves bajo el asiento';
  const place = 'Parque Central, frente al hotel';
  const reportC = {
    id: '00000000-0000-4000-8000-0000000002d2',
    ride_id: rideA,
    category: 'phone',
    description: 'Teléfono de prueba con funda roja',
    status: 'reported',
    driver_found: null,
  };
  const patches = () => backend.requests.filter(req => req.method === 'PATCH');
  const patchesTo = (id: string) => patches().filter(req => req.path.includes('id=eq.' + id));

  beforeEach(() => {
    useAuthStore.setState({ user: { id: '00000000-0000-4000-8000-0000000002c1' } as never });
  });

  it('starts the newer report with an empty answer and never sends the old draft to it', async () => {
    let rows: object[] = [reportA];
    backend.onPath(path, req => (req.method === 'PATCH'
      ? restRowsResponse(req, [{ ...reportC, status: 'found', driver_found: true }])
      : restRowsResponse(req, rows)));
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(reportA.description));
    await typeInto(getField(label('response_placeholder')), draft);
    rows = [reportC];
    await act(async () => refocusScreens());
    await waitFor(() => getByText(reportC.description));
    expect(getField(label('response_placeholder')).value).toBe('');
    await press(getButton(label('found_item')));
    await waitFor(() => expect(patchesTo(reportC.id)).toHaveLength(1));
    expect(JSON.stringify(patches().map(req => req.body))).not.toContain(draft);
  });

  it('starts the return details empty for the newer report', async () => {
    const foundA = { ...reportA, status: 'found', driver_found: true };
    let rows: object[] = [foundA];
    backend.onPath(path, req => {
      if (req.method !== 'PATCH') return restRowsResponse(req, rows);
      return restRowsResponse(req, [req.path.includes('id=eq.' + reportC.id)
        ? { ...reportC, status: 'found', driver_found: true }
        : foundA]);
    });
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(reportA.description));
    await typeInto(getField(label('return_location_label')), place);
    await typeInto(getField(label('return_notes_label')), draft);
    rows = [reportC];
    await act(async () => refocusScreens());
    await waitFor(() => getByText(reportC.description));
    await press(getButton(label('found_item')));
    await waitFor(() => getField(label('return_location_label')));
    expect(getField(label('return_location_label')).value).toBe('');
    expect(getField(label('return_notes_label')).value).toBe('');
    await press(getButton(label('arrange_return')));
    await waitFor(() => expect(patchesTo(reportC.id)).toHaveLength(2));
    const sent = JSON.stringify(patches().map(req => req.body));
    expect(sent).not.toContain(place);
    expect(sent).not.toContain(draft);
  });

  it('keeps the draft when the same report is read again, as a control', async () => {
    backend.onPath(path, req => restRowsResponse(req, [reportA]));
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(reportA.description));
    await typeInto(getField(label('response_placeholder')), draft);
    const before = readsFor(rideA).length;
    await act(async () => refocusScreens());
    await waitFor(() => expect(readsFor(rideA).length).toBe(before + 1));
    await act(async () => undefined);
    expect(getField(label('response_placeholder')).value).toBe(draft);
  });
});

describe('a late answer to a write after support closed the report', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { id: '00000000-0000-4000-8000-0000000002c1' } as never });
  });

  it('keeps «Cerrado» on screen and offers no return', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let status = 'reported';
    backend.onPath(path, async req => {
      if (req.method === 'PATCH') {
        await gate;
        return restRowsResponse(req, [{ ...reportA, status: 'found', driver_found: true }]);
      }
      return restRowsResponse(req, [{ ...reportA, status }]);
    });
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(reportA.description));
    await press(getButton(label('found_item')));
    await waitFor(() => expect(backend.requests.some(req => req.method === 'PATCH')).toBe(true));
    status = 'closed';
    await act(async () => refocusScreens());
    await waitFor(() => getByText(label('status_closed')));
    await act(async () => release());
    await act(async () => undefined);
    expect(screenText()).toContain(label('status_closed'));
    expect(screenText()).not.toContain(label('status_found'));
    expect(queryAllButtons(label('arrange_return'))).toHaveLength(0);
  });
});

// A write to report A can answer after a read on focus already showed a newer
// report of the same trip. The answer belongs to A: B stays on screen, with
// nothing of A's description, status or actions.
describe('a late answer to a write after a newer report of the trip is shown', () => {
  const reportC = {
    id: '00000000-0000-4000-8000-0000000002e2',
    ride_id: rideA,
    category: 'phone',
    description: 'Teléfono de prueba con funda gris',
    status: 'reported',
    driver_found: null,
  };

  beforeEach(() => {
    useAuthStore.setState({ user: { id: '00000000-0000-4000-8000-0000000002c1' } as never });
  });

  async function writeThenNewerReport(
    startA: object,
    action: string,
    answerA: (req: FakeRequest) => Response,
  ) {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let rows: object[] = [startA];
    backend.onPath(path, async req => {
      if (req.method === 'PATCH') {
        await gate;
        return answerA(req);
      }
      return restRowsResponse(req, rows);
    });
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => getByText(reportA.description));
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(label(action)));
    await waitFor(() => expect(backend.requests.some(req => req.method === 'PATCH')).toBe(true));
    rows = [reportC];
    await act(async () => refocusScreens());
    await waitFor(() => getByText(reportC.description));
    await act(async () => release());
    await act(async () => undefined);
  }

  function expectNewerReportOnly() {
    expect(screenText()).toContain(reportC.description);
    expect(screenText()).not.toContain(reportA.description);
    expectAnswerForm(true);
    for (const key of ['arrange_return', 'mark_returned']) {
      expect(queryAllButtons(label(key)), key).toHaveLength(0);
    }
    for (const key of ['status_found', 'status_return_arranged', 'status_returned']) {
      expect(screenText(), key).not.toContain(label(key));
    }
  }

  const answer = (row: object) => (req: FakeRequest) => restRowsResponse(req, [row]);
  const foundA = { ...reportA, status: 'found', driver_found: true };
  const arrangedA = { ...foundA, status: 'return_arranged', return_location: 'Parque de prueba' };

  it('drops a late answer to «Lo encontré»', async () => {
    await writeThenNewerReport(reportA, 'found_item', answer(foundA));
    expectNewerReportOnly();
  });

  it('drops a late return arrangement', async () => {
    await writeThenNewerReport(foundA, 'arrange_return', answer(arrangedA));
    expectNewerReportOnly();
  });

  it('drops a late «Marcar como devuelto»', async () => {
    await writeThenNewerReport(arrangedA, 'mark_returned', answer({ ...arrangedA, status: 'returned' }));
    expectNewerReportOnly();
  });

  it('shows no alert when the write to the older report fails', async () => {
    await writeThenNewerReport(reportA, 'found_item', () =>
      json({ code: 'P0001', message: 'Error de prueba del reporte anterior' }, { status: 400 }));
    expect(Alert.alert).not.toHaveBeenCalled();
    expectNewerReportOnly();
  });
});
