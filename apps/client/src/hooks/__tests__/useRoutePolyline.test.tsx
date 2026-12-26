// TG-89: the line of the trip depends on the vehicle now. What it did before has to stay: a request
// that fails after changing the vehicle does not erase the line of the same trip.
import { act, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';

const router = vi.hoisted(() => ({ route: null as unknown, requests: 0 }));
const reconnected = vi.hoisted(() => new Set<() => void>());
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<object>()),
  fetchMultiStopRoute: async () => { router.requests += 1; return router.route; },
}));
vi.mock('@tricigo/api', async (original) => ({
  ...(await original<object>()),
  onDeviceReconnect: (tell: () => void) => { reconnected.add(tell); return () => reconnected.delete(tell); },
  routeForVehicle: async (base: object | null) => base && { ...base, vehicle_route: { status: 'avoided', place: 'x' } },
}));

import { useRoutePolyline } from '@/hooks/useRoutePolyline';

const HOME = { latitude: 23.1352, longitude: -82.3597 };
const MORRO = { latitude: 23.15072, longitude: -82.35621 };
const GUANABO = { latitude: 23.17, longitude: -82.13 };
const STOPS = [{ latitude: 23.14, longitude: -82.35 }];
const round = { coordinates: [[23.1352, -82.3597], [23.12, -82.32], [23.15, -82.35]], distance_m: 19412, duration_s: 1500 };

it('keeps the line when only the vehicle changed, and another trip is not a way round until its route says so', async () => {
  let shown!: ReturnType<typeof useRoutePolyline>;
  let set!: (p: { service: string; to: typeof MORRO }) => void;
  router.route = round;
  await renderScreen(() => {
    const [p, setP] = useState({ service: 'triciclo_basico', to: MORRO });
    set = setP;
    shown = useRoutePolyline(HOME, p.to, STOPS, p.service);
    return null;
  });
  await waitFor(() => expect(shown).toMatchObject({ distanceM: 19412, goesAround: true }));

  router.route = null; // the network goes
  await act(async () => set({ service: 'moto_standard', to: MORRO }));
  expect(shown).toMatchObject({ distanceM: 19412, goesAround: true });
  expect(shown.coordinates).toHaveLength(3);
  expect(router.requests).toBe(1);

  await act(async () => set({ service: 'moto_standard', to: GUANABO }));
  expect(shown).toMatchObject({ coordinates: null, goesAround: false });
});

it('another vehicle chosen while the first route is on its way does not ask for it again', async () => {
  let shown!: ReturnType<typeof useRoutePolyline>;
  let set!: (service: string) => void;
  let answer!: (route: object | null) => void;
  router.route = new Promise((done) => { answer = done; });
  router.requests = 0;
  await renderScreen(() => {
    const [service, setService] = useState('auto_standard');
    set = setService;
    shown = useRoutePolyline(HOME, MORRO, STOPS, service);
    return null;
  });
  await act(async () => set('moto_standard'));
  await act(async () => answer(round));
  await waitFor(() => expect(shown.distanceM).toBe(19412));
  expect(router.requests).toBe(1);
});

it('a request that never ends is left behind when the signal is back, also after changing the vehicle', async () => {
  let shown!: ReturnType<typeof useRoutePolyline>;
  let set!: (service: string) => void;
  router.route = new Promise(() => {}); // the cut
  router.requests = 0;
  await renderScreen(() => {
    const [service, setService] = useState('auto_standard');
    set = setService;
    shown = useRoutePolyline(HOME, MORRO, STOPS, service);
    return null;
  });
  await act(async () => set('moto_standard'));
  expect(router.requests).toBe(1);
  router.route = round;
  await act(async () => reconnected.forEach((tell) => tell()));
  await waitFor(() => expect(shown).toMatchObject({ distanceM: 19412, goesAround: true }));
  expect(router.requests).toBe(2);
});
