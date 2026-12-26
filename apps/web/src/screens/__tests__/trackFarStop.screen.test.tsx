// ============================================================
// Web /track/[id]: a stop that makes the trip longer than 50 km is not added,
// and the page says why (TG-397). The limit did not count the stops.
//
// The real page and services over a fake backend. The map is left out and the
// address search gives the stop of each case.
// ============================================================

import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const RIDER_ID = '11111111-1111-4111-8111-111111111111';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/track/33333333-3333-4333-8333-333333333333',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@tricigo/utils', async (original) => ({ ...(await original<object>()), fetchRoute: async () => ({ coordinates: [], distance_m: 2000, duration_s: 540 }) }));

type Stop = { address: string; latitude: number; longitude: number };
const chosen = vi.hoisted(() => ({ stop: null as unknown }));
vi.mock('@/components/AddressAutocomplete', () => ({
  AddressAutocomplete: (props: { onSelect: (stop: Stop) => void }) => (
    <button type="button" onClick={() => props.onSelect(chosen.stop as Stop)}>Elegir la parada</button>
  ),
}));
vi.mock('@/app/track/[id]/StopPickerMap', () => ({
  StopPickerMap: (props: { onConfirm: (stop: Stop) => void; onClose: () => void }) => (
    <div>
      <button type="button" onClick={() => props.onConfirm(chosen.stop as Stop)}>Usar este punto</button>
      <button type="button" onClick={props.onClose}>Cerrar el mapa</button>
    </div>
  ),
}));

import TrackRidePage from '@/app/track/[id]/page';

vi.setConfig({ testTimeout: 20_000 });

const TOO_FAR = 'Con las paradas, el viaje mide más de 50 km, el máximo que hacemos. Quita una parada o elige otra más cercana.';
let backend: FakeSupabase;
let ride: Record<string, unknown>;

beforeEach(async () => {
  vi.stubGlobal('alert', vi.fn());
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json([]));
  backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => json({ extra_distance_km: 2, extra_fare_cup: 300, new_total_cup: 1550 }));
  ride = {
    id: RIDE_ID, customer_id: RIDER_ID, driver_id: '22222222-2222-4222-8222-222222222222', status: 'in_progress',
    service_type: 'moto_standard', ride_mode: 'passenger', payment_method: 'cash',
    pickup_address: 'Capitolio, Centro Habana', dropoff_address: 'Hotel Nacional, Vedado',
    pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1437, dropoff_lng: -82.3816,
    estimated_fare_cup: 1250, estimated_fare_trc: 1250, discount_amount_cup: 0, estimated_distance_m: 2600,
    estimated_duration_s: 1380, surge_multiplier: 1, created_at: new Date().toISOString(), canceled_at: null,
    share_token: null, is_scheduled: false, scheduled_at: null,
  };
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride]));
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function choose(stop: Stop) {
  chosen.stop = stop;
  await renderScreen(TrackRidePage);
  await press(await waitFor(() => getButton('Agregar parada')));
  await press(getButton('Elegir la parada'));
}

it('says by the field why a far stop cannot be added, and leaves the field open to choose another', async () => {
  await choose({ address: 'Varadero', latitude: 23.1557, longitude: -81.2442 });
  await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toBe(TOO_FAR));
  expect(screenText()).not.toContain('Varadero');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(backend.requests.some((r) => r.path.includes('estimate_waypoint_surcharge_preview'))).toBe(false);

  chosen.stop = { address: 'Parque Trillo', latitude: 23.1267, longitude: -82.3697 };
  await press(getButton('Elegir la parada'));
  await waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Parque Trillo'));
  expect(screenText()).not.toContain(TOO_FAR);
  expect(window.alert).not.toHaveBeenCalled();
});

it('forgets the reason when the field is closed', async () => {
  await choose({ address: 'Varadero', latitude: 23.1557, longitude: -81.2442 });
  await waitFor(() => expect(screenText()).toContain(TOO_FAR));
  await press(getButton('Cancelar'));
  await press(getButton('Agregar parada'));
  expect(screenText()).not.toContain(TOO_FAR);
});

it('still asks to confirm a near stop', async () => {
  await choose({ address: 'Parque Trillo', latitude: 23.1267, longitude: -82.3697 });
  await waitFor(() => expect(screenText()).toContain('Parque Trillo'));
  expect(window.alert).not.toHaveBeenCalled();
});

// 00834: the server used to save the stop without its surcharge, and the driver drove it for free.
it('says why the company does not pay the stop, and keeps it on screen without adding it', async () => {
  const refusal = 'No se puede agregar la parada. Con ella, el viaje cuesta 7425 CUP y la empresa paga hasta 3000 CUP por viaje.';
  backend.onPath('/rest/v1/ride_waypoints', () => json({ code: 'P0001', message: refusal, details: 'corporate_over_ride_cap', hint: null }, { status: 400 }));
  await choose({ address: 'Parque Trillo', latitude: 23.1267, longitude: -82.3697 });
  await press(await waitFor(() => getButton('Confirmar parada')));
  await waitFor(() => expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe(refusal));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Parque Trillo');
  expect(document.querySelectorAll('.track-stops li')).toHaveLength(0);
  expect(window.alert).not.toHaveBeenCalled();
  expect(isDisabled(getButton('Confirmar parada'))).toBe(false);
});

// The list of stops loads on its own and can come after the preview (review of #2038, B1). To the
// Cojímar stop alone the ride is 18 km. With the Guanabo stop it already had, 52 km.
describe('a stop the ride already had, unknown to the page when the new one was chosen', () => {
  const COJIMAR = { address: 'Cojímar', latitude: 23.1597, longitude: -82.296 };
  const GUANABO = { id: 'aaaaaaaa-0000-4000-8000-000000000001', address: 'Guanabo', sort_order: 1, arrived_at: null, departed_at: null, latitude: 23.1716, longitude: -82.1287 };
  const inserts = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/ride_waypoints'));
  let answerStops: (response: Response) => void;

  beforeEach(() => {
    const answer = new Promise<Response>((resolve) => { answerStops = resolve; });
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', async () => (await answer).clone());
  });

  const confirm = () => getButton('Confirmar parada');
  async function chooseCojimar() {
    await choose(COJIMAR);
    await waitFor(confirm);
  }
  async function expectRefused() {
    await waitFor(() => expect(screenText()).toContain(TOO_FAR));
    expect(inserts()).toHaveLength(0);
    // The stop chosen is still there, to change it.
    expect(isDisabled(confirm())).toBe(false);
    expect(screenText()).toContain('Cojímar');
  }

  it('is counted when it loads before confirming', async () => {
    await chooseCojimar();
    await act(async () => { answerStops(json([GUANABO])); });
    await press(confirm());
    await expectRefused();
  });

  it('is waited for when it has not loaded yet', async () => {
    await chooseCojimar();
    await press(confirm());
    expect(inserts()).toHaveLength(0);
    await act(async () => { answerStops(json([GUANABO])); });
    await expectRefused();
  });

  it('adds nothing while the stops cannot be read', async () => {
    await chooseCojimar();
    await act(async () => { answerStops(json({ message: 'boom' }, { status: 500 })); });
    await press(confirm());
    await waitFor(() => expect(screenText()).toContain('No se pudo agregar la parada. Intenta de nuevo.'));
    expect(inserts()).toHaveLength(0);
  });

  it('does not get in the way of a stop that fits', async () => {
    backend.onPath('/rest/v1/ride_waypoints', (req) => json({ ...(req.body as object), id: 'aaaaaaaa-0000-4000-8000-000000000002' }, { status: 201 }));
    await chooseCojimar();
    await act(async () => { answerStops(json([])); });
    await press(confirm());
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]!.body).toMatchObject({ sort_order: 1, address: 'Cojímar' });
    expect(window.alert).not.toHaveBeenCalled();
  });
});

// Review of #2065: a stop is charged, so it is added once.
describe('a stop is added once', () => {
  const TRILLO = { address: 'Parque Trillo', latitude: 23.1267, longitude: -82.3697 };
  const FAILED = 'No se pudo agregar la parada. Intenta de nuevo.';
  let saved: Array<Record<string, unknown>>;
  let down: boolean;
  const inserts = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/ride_waypoints'));
  const save = (body: unknown) => {
    const row = { id: `aaaaaaaa-0000-4000-8000-00000000001${saved.length}`, ...(body as Record<string, unknown>), arrived_at: null, departed_at: null, latitude: TRILLO.latitude, longitude: TRILLO.longitude };
    saved.push(row);
    return row;
  };
  // The ride reads its stops on this path too.
  const onInsert = (answer: (body: unknown) => Response) =>
    backend.onPath('/rest/v1/ride_waypoints', (req) => (req.method === 'POST' ? answer(req.body) : json(saved)));
  beforeEach(() => {
    saved = [];
    down = false;
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => { if (down) throw new TypeError('Failed to fetch'); return json(saved); });
    onInsert((body) => json(save(body), { status: 201 }));
  });

  it('with two taps before the button is drawn as busy', async () => {
    await choose(TRILLO);
    const confirm = await waitFor(() => getButton('Confirmar parada'));
    await act(async () => { confirm.click(); confirm.click(); });
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(inserts()).toHaveLength(1);
  });

  it('when the answer of the first try is lost and the person tries again', async () => {
    // The network goes with the answer: the page cannot look either.
    onInsert((body) => { save(body); down = true; throw new TypeError('Failed to fetch'); });
    await choose(TRILLO);
    await press(await waitFor(() => getButton('Confirmar parada')));
    await waitFor(() => expect(screenText()).toContain(FAILED));
    down = false;
    await press(getButton('Confirmar parada'));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(inserts()).toHaveLength(1);
    expect(screenText()).toContain('Parque Trillo');
  });

  // Review of #2065: a try that is saved after the next one looked for it was added again.
  it('when the first try is saved between the look of the second one and its insert', async () => {
    let late: (() => void) | null = null;
    onInsert((body) => { late = () => { save(body); }; throw new TypeError('Failed to fetch'); });
    await choose(TRILLO);
    await press(await waitFor(() => getButton('Confirmar parada')));
    await waitFor(() => expect(screenText()).toContain(FAILED));
    // The server, as it is: a row with the same id is refused (ride_waypoints_pkey).
    onInsert((body) => {
      late?.();
      late = null;
      if (saved.some((row) => row.id === (body as { id?: string }).id)) return json({ code: '23505', message: 'duplicate key value violates unique constraint "ride_waypoints_pkey"' }, { status: 409 });
      return json(save(body), { status: 201 });
    });
    await press(getButton('Confirmar parada'));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(saved).toHaveLength(1);
    expect(new Set(inserts().map((r) => (r.body as { id: string }).id)).size).toBe(1);
  });

  it('shows it, and asks nothing, when the look after a lost answer finds it', async () => {
    onInsert((body) => { save(body); throw new TypeError('Failed to fetch'); });
    await choose(TRILLO);
    await press(await waitFor(() => getButton('Confirmar parada')));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(inserts()).toHaveLength(1);
    expect(screenText()).toContain('Parque Trillo');
    expect(screenText()).not.toContain(FAILED);
  });

  // Review of #2065: the look of the failed try came after the stop was added, and took it off the page.
  it('stays on the page when an older look at the stops answers after it was added', async () => {
    let answerOldLook: ((response: Response) => void) | undefined;
    let failed = false;
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => {
      if (!failed || answerOldLook) return json(saved);
      return new Promise<Response>((resolve) => { answerOldLook = resolve; });
    });
    onInsert(() => { failed = true; throw new TypeError('Failed to fetch'); });
    await choose(TRILLO);
    await press(await waitFor(() => getButton('Confirmar parada')));
    await waitFor(() => { expect(screenText()).toContain(FAILED); expect(answerOldLook).toBeDefined(); });
    onInsert((body) => json(save(body), { status: 201 }));
    await press(getButton('Confirmar parada'));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    await waitFor(() => expect(document.querySelectorAll('.track-stops li')).toHaveLength(1));
    await act(async () => { answerOldLook!(json([])); await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    expect(document.querySelectorAll('.track-stops li')).toHaveLength(1);
    expect(screenText()).toContain('Parque Trillo');
    expect(saved).toHaveLength(1);
  });

  it('is on the page even when the look after it fails', async () => {
    onInsert((body) => { const row = save(body); down = true; return json(row, { status: 201 }); });
    await choose(TRILLO);
    await press(await waitFor(() => getButton('Confirmar parada')));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect([...document.querySelectorAll('.track-stops li')].map((li) => li.textContent)).toEqual([expect.stringContaining('Parque Trillo')]);
  });

  it('another stop, chosen after one that failed, is another one', async () => {
    onInsert(() => { throw new TypeError('Failed to fetch'); });
    await choose(TRILLO);
    await press(await waitFor(() => getButton('Confirmar parada')));
    await waitFor(() => expect(screenText()).toContain(FAILED));
    await press([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === 'Cancelar')!);
    await press(getButton('Agregar parada'));
    await press(getButton('Elegir la parada'));
    await press(await waitFor(() => getButton('Confirmar parada')));
    await waitFor(() => expect(inserts()).toHaveLength(2));
    const [first, second] = inserts().map((r) => (r.body as { id: string }).id);
    expect(first).not.toBe(second);
  });

  it('and one that never arrived is sent again', async () => {
    onInsert(() => { throw new TypeError('Failed to fetch'); });
    await choose(TRILLO);
    await press(await waitFor(() => getButton('Confirmar parada')));
    await waitFor(() => expect(screenText()).toContain(FAILED));
    onInsert((body) => json(save(body), { status: 201 }));
    await press(getButton('Confirmar parada'));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(saved).toHaveLength(1);
  });
});

describe('the cost of a stop that comes late', () => {
  const TRILLO = { address: 'Parque Trillo', latitude: 23.1267, longitude: -82.3697 };
  let answerCost: (response: Response) => void;
  beforeEach(() => {
    const answer = new Promise<Response>((resolve) => { answerCost = resolve; });
    backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', async () => (await answer).clone());
  });
  const inserts = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/ride_waypoints'));
  const late = async (response: Response) => {
    await act(async () => { answerCost(response); await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(inserts()).toHaveLength(0);
  };
  const COST = () => json({ extra_distance_km: 2, extra_fare_cup: 300, new_total_cup: 1550 });

  it.each([
    ['its cost', COST],
    ['an error', () => json({ message: 'boom' }, { status: 500 })],
  ])('opens nothing when the ride has ended: %s', async (_what, response) => {
    await choose(TRILLO);
    await waitFor(() => expect(screenText()).toContain('Calculando costo adicional'));
    ride.status = 'completed';
    // Back to the tab: the page reads the ride again.
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screenText()).not.toContain('Calculando costo adicional'));
    await late(response());
  });

  it('opens nothing when the person gave the stop up', async () => {
    await choose(TRILLO);
    await waitFor(() => expect(screenText()).toContain('Calculando costo adicional'));
    await press(getButton('Cancelar'));
    await late(COST());
  });

  // Review of #2128, third round, R1: the search was left for the map, and the cost of the stop left behind closed it.
  it('leaves the map open when it was opened meanwhile, and asks nothing when it is closed', async () => {
    await choose(TRILLO);
    await waitFor(() => expect(screenText()).toContain('Calculando costo adicional'));
    await press(getButton('Marcar en el mapa'));
    await late(COST());
    await press(getButton('Cerrar el mapa'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(screenText()).not.toContain('Calculando costo adicional');
  });

  it.each([
    ['the field', async () => { await press(getButton('Elegir la parada')); await press(getButton('Marcar en el mapa')); }],
    ['the map', async () => { await press(getButton('Marcar en el mapa')); await press(getButton('Usar este punto')); }],
  ])('opens nothing after the map is canceled, for a stop chosen in %s', async (_where, leave) => {
    chosen.stop = TRILLO;
    await renderScreen(TrackRidePage);
    await press(await waitFor(() => getButton('Agregar parada')));
    await leave();
    await press(getButton('Cerrar el mapa'));
    expect(screenText()).not.toContain('Calculando costo adicional');
    await late(COST());
  });
});

// Review of #2128, fourth round, R1: «Cancelar», Escape and the backdrop did nothing for up to 30 s.
describe('while the cost of a stop is asked for again', () => {
  const TRILLO = { address: 'Parque Trillo', latitude: 23.1267, longitude: -82.3697 };
  let answerRetry: ((response: Response) => void) | undefined;
  beforeEach(async () => {
    answerRetry = undefined;
    let asked = 0;
    backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => {
      asked += 1;
      return asked === 1 ? json({ message: 'boom' }, { status: 400 }) : new Promise<Response>((resolve) => { answerRetry = resolve; });
    });
    await choose(TRILLO);
    await press(await waitFor(() => getButton('Reintentar')));
    await waitFor(() => expect(answerRetry).toBeDefined());
  });
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

  it.each([
    ['Cancelar', async () => { await press([...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Cancelar')!); }],
    ['Escape', async () => { await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }); }],
    ['a tap outside', async () => { await act(async () => { dialog()!.parentElement!.click(); }); }],
  ])('%s closes it, and the late cost opens nothing', async (_how, close) => {
    expect(isDisabled(getButton('Confirmar parada'))).toBe(true);
    await close();
    expect(dialog()).toBeNull();
    await act(async () => { answerRetry!(json({ extra_distance_km: 2, extra_fare_cup: 300, new_total_cup: 1550 })); await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    expect(dialog()).toBeNull();
    expect(screenText()).not.toContain('Calculando costo adicional');
    expect(isDisabled(getButton('Agregar parada'))).toBe(false);
  });
});

it('the focus stays in the dialog while the stop is sent', async () => {
  let answer!: (response: Response) => void;
  backend.onPath('/rest/v1/ride_waypoints', (req) => (req.method === 'POST' ? new Promise<Response>((resolve) => { answer = resolve; }) : json([])));
  await choose({ address: 'Parque Trillo', latitude: 23.1267, longitude: -82.3697 });
  await press(await waitFor(() => getButton('Confirmar parada')));
  await waitFor(() => expect(answer).toBeDefined());
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog.querySelectorAll('button:not(:disabled)')).toHaveLength(0);
  for (const shiftKey of [false, true]) {
    (document.activeElement as HTMLElement | null)?.blur();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
    await act(async () => { document.dispatchEvent(tab); });
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(dialog);
  }
  await act(async () => { answer(json({ id: 'x' }, { status: 201 })); });
});

// TG-353, cross-review r9 (R1): the minutes a stop adds count from the ones the trip shows. A car trip
// of 6000 m (914 s) that support moved to a triciclo keeps its 914 s, and with a 1 km stop the server
// sets the triciclo's minutes for 7000 m (26): 10 more, not the 4 of the triciclo's own 6000 m.
describe('the minutes a stop adds', () => {
  function rideWith(durationS: number, extraKm = 1) {
    backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => json({ extra_distance_km: extraKm, extra_fare_cup: extraKm > 0 ? 300 : 0, new_total_cup: 1550 }));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{
      id: RIDE_ID, customer_id: RIDER_ID, driver_id: '22222222-2222-4222-8222-222222222222', status: 'in_progress',
      service_type: 'triciclo_basico', ride_mode: 'passenger', payment_method: 'cash',
      pickup_address: 'Capitolio, Centro Habana', dropoff_address: 'Hotel Nacional, Vedado',
      pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1437, dropoff_lng: -82.3816,
      estimated_fare_cup: 1250, estimated_fare_trc: 1250, discount_amount_cup: 0, estimated_distance_m: 6000,
      estimated_duration_s: durationS, surge_multiplier: 1, created_at: new Date().toISOString(), canceled_at: null,
      share_token: null, is_scheduled: false, scheduled_at: null,
    }]));
  }

  it('count from the minutes stored after a service change', async () => {
    rideWith(914);
    await choose({ address: 'Parque Trillo', latitude: 23.1267, longitude: -82.3697 });
    await waitFor(() => expect(screenText()).toContain('+10 min'));
  });

  it('count from the vehicle minutes the trip already has', async () => {
    rideWith(1320);
    await choose({ address: 'Parque Trillo', latitude: 23.1267, longitude: -82.3697 });
    await waitFor(() => expect(screenText()).toContain('+4 min'));
  });

  it('add nothing for a stop on the way, which keeps the stored minutes (cross-review r10, R1)', async () => {
    rideWith(914, 0);
    await choose({ address: 'Parque Trillo', latitude: 23.1267, longitude: -82.3697 });
    await waitFor(() => expect(screenText()).toContain('Parque Trillo'));
    await waitFor(() => expect(screenText()).toContain('+0 min'));
  });
});

// TG-89 (review of #2128, B1): without the server's answer, the page priced a stop across the bay in a
// straight line. That is the tunnel, which a motorcycle may not take: 1,271 CUP for one that costs 17,481.
describe('a stop across the bay whose cost the server does not answer', () => {
  const CASABLANCA = { address: 'Casablanca', latitude: 23.1436, longitude: -82.3419 };
  const NO_COST = 'No pudimos calcular ahora cuánto cuesta la parada.';
  const dialog = () => document.querySelector('[role="dialog"]')?.textContent ?? '';

  it('has no amount, and has the real one when it is asked for again', async () => {
    backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, [{ per_km_rate_cup: 237 }]));
    backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => json({ message: 'down' }, { status: 503 }));
    await choose(CASABLANCA);
    await waitFor(() => expect(dialog()).toContain(NO_COST));
    expect(dialog()).not.toContain('CUP');
    expect(isDisabled(getButton('Confirmar parada'))).toBe(true);

    backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => json({ extra_distance_km: 29.4, extra_fare_cup: 17481, new_total_cup: 18731 }));
    await press(getButton('Reintentar'));
    await waitFor(() => expect(dialog()).toContain('17,481 CUP'));
    expect(dialog()).not.toContain(NO_COST);
    expect(isDisabled(getButton('Confirmar parada'))).toBe(false);
  });
});

// Third round, B1: the page made its own sum with the stops it knew. While the one at El Morro was
// loading, it said 163 CUP for a stop at the Cathedral that adds 3,085.
it('has no price while neither the stops nor the cost come, and the server\'s when it answers', async () => {
  Object.assign(ride, { service_type: 'triciclo_basico', pickup_lat: 23.14555, pickup_lng: -82.35868, dropoff_lat: 23.115, dropoff_lng: -82.35 });
  const dialog = () => document.querySelector('[role="dialog"]')?.textContent ?? '';
  const inserts = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/ride_waypoints'));
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => new Promise<Response>(() => {}));
  backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, [{ per_km_rate_cup: 295 }]));
  backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => json({ message: 'down' }, { status: 503 }));
  await choose({ address: 'Catedral', latitude: 23.14118, longitude: -82.35193 });
  await waitFor(() => expect(dialog()).toContain('Catedral'));
  expect(dialog()).toContain('No pudimos calcular ahora cuánto cuesta la parada.');
  expect(dialog()).not.toContain('CUP');
  expect(isDisabled(getButton('Confirmar parada'))).toBe(true);
  await press(getButton('Confirmar parada'));
  expect(inserts()).toHaveLength(0);

  backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => json({ extra_distance_km: 5.2, extra_fare_cup: 3085, new_total_cup: 19000 }));
  await press(getButton('Reintentar'));
  await waitFor(() => expect(dialog()).toContain('3,085 CUP'));
  expect(isDisabled(getButton('Confirmar parada'))).toBe(false);
});
