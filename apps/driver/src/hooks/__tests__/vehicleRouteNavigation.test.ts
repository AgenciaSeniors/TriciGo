// @vitest-environment jsdom
// TG-89: the voice asks for the route of the ride's vehicle, also when it recalculates, and tells the
// banner when that vehicle may not use a stretch. Which route that is: packages/api vehicleRoutes.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GeoPoint } from '@tricigo/utils';

const h = vi.hoisted(() => ({ ask: vi.fn(), speak: vi.fn(), stop: vi.fn(async () => undefined as void) }));
vi.mock('expo-speech', () => ({ speak: h.speak, stop: h.stop }));
vi.mock('@tricigo/api', () => ({ fetchVehicleNavigationRoute: h.ask }));
vi.mock('@tricigo/utils', async () => ({
  ...(await import('../../../../../packages/utils/src/geo')),
  ...(await import('../../../../../packages/utils/src/navigation')),
  ...(await import('../../../../../packages/utils/src/tripLeg')),
}));

import { useInAppNavigation, type UseInAppNavigationReturn } from '../useInAppNavigation';

const at = (lng: number, lat = 23.13): GeoPoint => ({ latitude: lat, longitude: lng });
const step = (type: string, lng: number, distance_m: number) => ({
  distance_m, duration_s: distance_m / 5, name: 'Calle A', maneuver_type: type, maneuver_modifier: '',
  maneuver_location: [23.13, lng], geometry: [],
});
const answer = (vehicle_route?: object) => ({
  coordinates: [[23.13, -82.38], [23.13, -82.378], [23.13, -82.376]], distance_m: 410, duration_s: 82,
  steps: [step('depart', -82.38, 410), step('arrive', -82.376, 0)], ...(vehicle_route ? { vehicle_route } : {}),
});

let root: Root;
let nav: UseInAppNavigationReturn;
let position: GeoPoint | null = at(-82.38);
let voice = false;
let service = 'triciclo_basico';
function Harness() {
  nav = useInAppNavigation(position, voice, service);
  return null;
}
const render = () => act(async () => root.render(createElement(Harness)));

beforeEach(async () => {
  h.ask.mockReset();
  h.speak.mockReset();
  voice = false;
  service = 'triciclo_basico';
  h.stop.mockReset().mockResolvedValue(undefined);
  position = at(-82.38);
  root = createRoot(document.createElement('div'));
  await render();
});
afterEach(async () => { vi.useRealTimers(); await act(async () => root.unmount()); });

it("asks for the vehicle's route through the stops, and again when it recalculates", async () => {
  const notice = { status: 'unavoidable', place: 'Túnel de la bahía' };
  h.ask.mockResolvedValue(answer(notice));
  expect(nav.vehicleRoute).toBeNull();
  await act(async () => { await nav.startNavigation(at(-82.376), [at(-82.378)], { leg: 'dropoff' }); });
  expect(h.ask).toHaveBeenLastCalledWith(
    [{ lat: 23.13, lng: -82.38 }, { lat: 23.13, lng: -82.378 }, { lat: 23.13, lng: -82.376 }], 'triciclo_basico');
  expect(nav.vehicleRoute).toEqual(notice);

  h.ask.mockResolvedValue(answer({ ...notice, status: 'avoided' }));
  position = at(-82.379, 23.1306); // 60 m off the route
  await render();
  expect(h.ask).toHaveBeenCalledTimes(2);
  expect(h.ask.mock.calls[1]![1]).toBe('triciclo_basico');
  expect(nav.vehicleRoute?.status).toBe('avoided');

  await act(async () => { nav.stopNavigation(); });
  expect(nav.vehicleRoute).toBeNull();
});

// Dispatch review of #2076: one lost request guided a tricycle into the tunnel for the rest of the
// leg, because a driver who follows the line never asks for another route.
const avoided = { status: 'avoided', place: 'Túnel de la bahía' };
const unavoidable = { ...avoided, status: 'unavoidable' };
const start = () => act(async () => { await nav.startNavigation(at(-82.376), [], { leg: 'dropoff' }); });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it('keeps the way round when a reroute only finds the forbidden one, and asks again in a while', async () => {
  vi.useFakeTimers();
  h.ask.mockResolvedValue(answer(avoided));
  await start();
  h.ask.mockResolvedValue(answer(unavoidable));
  position = at(-82.379, 23.1306);
  await render();
  expect(h.ask).toHaveBeenCalledTimes(2);
  expect(nav.vehicleRoute).toEqual(avoided);
  expect(nav.isRerouting).toBe(false);

  await pass(10_000);
  position = at(-82.3791, 23.1306);
  await render();
  expect(h.ask).toHaveBeenCalledTimes(2); // not at every fix

  await pass(21_000);
  h.ask.mockResolvedValue({ ...answer(avoided), distance_m: 999 });
  position = at(-82.3792, 23.1306);
  await render();
  expect(h.ask).toHaveBeenCalledTimes(3);
});

it('guided along the forbidden one, asks again on its own, less and less often, until the way round comes', async () => {
  vi.useFakeTimers();
  h.ask.mockResolvedValue(answer(unavoidable));
  await start();
  expect(nav.vehicleRoute).toEqual(unavoidable);
  await pass(30_000);
  expect(h.ask).toHaveBeenCalledTimes(2);
  h.ask.mockResolvedValue(null); // no network
  await pass(59_000);
  expect(h.ask).toHaveBeenCalledTimes(2);
  await pass(1_000);
  expect(h.ask).toHaveBeenCalledTimes(3);
  expect(nav.vehicleRoute).toEqual(unavoidable);
  h.ask.mockResolvedValue(answer(avoided));
  await pass(120_000);
  expect(nav.vehicleRoute).toEqual(avoided);
  await pass(600_000);
  expect(h.ask).toHaveBeenCalledTimes(4);
});

it('the answer of that request does not bring back a navigation that was stopped', async () => {
  vi.useFakeTimers();
  h.ask.mockResolvedValue(answer(unavoidable));
  await start();
  let reply!: (route: object) => void;
  h.ask.mockReturnValue(new Promise((done) => { reply = done; }));
  await pass(30_000);
  await act(async () => { nav.stopNavigation(); });
  await act(async () => { reply(answer(avoided)); });
  expect(nav.isNavigating).toBe(false);
  expect(nav.routeCoordinates).toEqual([]);
  await pass(600_000);
  expect(h.ask).toHaveBeenCalledTimes(2);
});

it("a car's route, or today's without the switch, is never asked for again", async () => {
  vi.useFakeTimers();
  h.ask.mockResolvedValue(answer());
  await start();
  await pass(600_000);
  expect(h.ask).toHaveBeenCalledTimes(1);
});

// Codex on #2076: the banner warned, and the voice still led into the tunnel.
describe('with the voice on, along a stretch this vehicle may not use', () => {
  const tunnel = {
    ...answer(unavoidable),
    steps: [step('depart', -82.38, 205), { ...step('turn', -82.378, 205), name: 'Túnel', maneuver_modifier: 'left' }, step('arrive', -82.376, 0)],
  };
  const said = () => h.speak.mock.calls.map((c) => c[0] as string);
  const drive = async (lng: number, lat?: number) => { position = at(lng, lat); await render(); };
  const silent = () => {
    expect(said()).toEqual([]);
    expect([nav.steps, nav.currentStep, nav.nextStep, nav.nextManeuverDistance_m]).toEqual([[], null, null, null]);
    expect(nav).toMatchObject({ isNavigating: true, vehicleRoute: unavoidable });
    expect(nav.progress?.distanceM).toBeGreaterThan(0);
  };
  beforeEach(async () => { vi.useFakeTimers(); voice = true; await render(); });

  it('no maneuver is said or shown from the start, and the guide comes back with the way round', async () => {
    h.ask.mockResolvedValue(tunnel);
    await start();
    silent();
    for (const lng of [-82.3795, -82.3788, -82.3783, -82.3779]) { await drive(lng); silent(); } // 150, 80 and 30 m before the turn, and past it
    h.ask.mockResolvedValue({ ...tunnel, vehicle_route: avoided });
    await pass(30_000);
    expect(said()[0]).toBe('Dirígete por Calle A');
    expect(nav.currentStep).not.toBeNull();
  });

  it('the same when the route is worked out again on the way', async () => {
    h.ask.mockResolvedValue(answer()); // a route that never met the tunnel
    await start();
    expect(said()).toHaveLength(1);
    h.speak.mockReset();
    h.ask.mockResolvedValue(tunnel);
    await drive(-82.379, 23.1306);
    silent();
    for (const lng of [-82.3788, -82.3783, -82.3779]) { await drive(lng); silent(); }
    h.ask.mockResolvedValue({ ...tunnel, vehicle_route: avoided });
    await pass(30_000);
    expect(said()[0]).toBe('Dirígete por Calle A');
    expect(nav.nextStep).not.toBeNull();
  });

  it('a maneuver that was waiting its turn is dropped when a new stop brings the forbidden route', async () => {
    h.ask.mockResolvedValue({ ...tunnel, vehicle_route: avoided });
    await start();
    h.speak.mockReset();
    let quiet!: () => void;
    h.stop.mockReturnValue(new Promise<void>((done) => { quiet = done; }));
    await drive(-82.3783); // the turn waits for the phrase before it
    h.ask.mockResolvedValue(tunnel);
    await act(async () => { await nav.updateNavWaypoints([at(-82.377)]); });
    expect(nav.vehicleRoute).toEqual(unavoidable);
    await act(async () => { quiet(); });
    silent();
  });

  it('nothing at all is said, neither the welcome nor the arrival; the welcome comes with the guide', async () => {
    h.ask.mockResolvedValue(tunnel);
    await act(async () => { await nav.startNavigation(at(-82.376), [], { leg: 'dropoff', intro: true }); });
    silent();
    h.ask.mockResolvedValue({ ...tunnel, vehicle_route: avoided });
    await pass(30_000);
    expect(said()[0]).toMatch(/TriciGo/);
    await act(async () => { nav.stopNavigation(); });
    h.speak.mockReset();
    h.ask.mockResolvedValue(tunnel);
    position = at(-82.38);
    await render();
    await start();
    for (const lng of [-82.379, -82.378, -82.377, -82.37605]) await drive(lng);
    expect(nav.isNavigating).toBe(false);
    expect(said()).toEqual([]);
  });

  it('through the same places with the way round, the turn is said', async () => {
    h.ask.mockResolvedValue({ ...tunnel, vehicle_route: avoided });
    await start();
    for (const lng of [-82.3788, -82.3783]) await drive(lng);
    expect(said().join(' ')).toMatch(/izquierda/);
  });
});

it('another vehicle asks again, and the old route is not called the one of now until the answer comes', async () => {
  vi.useFakeTimers();
  service = 'auto_standard';
  await render();
  h.ask.mockResolvedValue(answer());
  await start();
  h.ask.mockResolvedValue(null); // no network
  service = 'triciclo_basico';
  await render();
  expect(h.ask).toHaveBeenLastCalledWith(expect.anything(), 'triciclo_basico');
  expect(nav.isStale).toBe(true);
  h.ask.mockResolvedValue(answer(avoided));
  await pass(30_000);
  expect(nav).toMatchObject({ isStale: false, vehicleRoute: avoided });
});

// Codex on #2076, fifth round: with the new route lost, the voice kept turning into the old street,
// announced the old arrival and closed the navigation with the stop still pending.
describe('a stop added on the way, whose route does not come', () => {
  const old = { ...answer(), steps: [step('depart', -82.38, 205), { ...step('turn', -82.378, 205), name: 'Calle Antigua', maneuver_modifier: 'left' }, step('arrive', -82.376, 0)] };
  const said = () => h.speak.mock.calls.map((c) => c[0] as string);
  const drive = async (lng: number) => { position = at(lng); await render(); };
  const addStop = () => act(async () => { await nav.updateNavWaypoints([at(-82.377)]); });
  const quiet = () => {
    expect(said()).toEqual([]);
    expect(nav).toMatchObject({ isNavigating: true, isStale: true, steps: [], currentStep: null, nextStep: null, nextManeuverDistance_m: null, progress: null });
  };
  beforeEach(async () => {
    vi.useFakeTimers();
    voice = true;
    service = 'auto_standard';
    await render();
    h.ask.mockResolvedValue(old);
    await start();
    h.speak.mockReset();
    h.ask.mockResolvedValue(null);
  });

  it('says and shows nothing of the old one up to its end, does not close, and guides again with the new one', async () => {
    await addStop();
    for (const lng of [-82.3788, -82.3783, -82.3779, -82.377, -82.37605]) { await drive(lng); quiet(); }
    await drive(-82.3795);
    h.ask.mockClear();
    h.ask.mockResolvedValue({ ...answer(), distance_m: 999 });
    await pass(30_000);
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(h.ask.mock.calls[0]![0]).toContainEqual({ lat: 23.13, lng: -82.377 });
    expect(nav.isStale).toBe(false);
    expect(nav.currentStep).not.toBeNull();
    expect(said()[0]).toBe('Dirígete por Calle A');
  });

  it('drops the turn that was waiting its turn', async () => {
    let ready!: () => void;
    h.stop.mockReturnValue(new Promise<void>((done) => { ready = done; }));
    await drive(-82.3783);
    await addStop();
    await act(async () => { ready(); });
    quiet();
  });

  it('without a position it does not guide along the old one either, when the position is back', async () => {
    position = null;
    await render();
    await addStop();
    await drive(-82.3783);
    quiet();
    h.ask.mockResolvedValue(answer());
    await pass(30_000);
    expect(nav.isStale).toBe(false);
  });
});
