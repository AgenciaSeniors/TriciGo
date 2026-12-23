// TG-89: the line of the trip depends on the vehicle now. What it did before has to stay: a request
// that fails after changing the vehicle does not erase the line of the same trip.
import { act, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';

const router = vi.hoisted(() => ({ route: null as unknown, requests: 0 }));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<object>()),
  fetchMultiStopRoute: async () => { router.requests += 1; return router.route; },
}));
vi.mock('@tricigo/api', async (original) => ({
  ...(await original<object>()),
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
