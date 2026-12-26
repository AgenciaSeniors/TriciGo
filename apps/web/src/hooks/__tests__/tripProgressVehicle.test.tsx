// TG-89: what is left of the ride (minutes, kilometres and bar) is measured on the way its vehicle
// can go. Support can change the vehicle during the ride: nothing measured for the other one stays.
import { act, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';

const asked = vi.hoisted(() => [] as { points: number; service: unknown }[]);
vi.mock('@tricigo/api', async (original) => ({
  ...(await original<object>()),
  fetchVehicleRoute: async (points: unknown[], service: unknown) => {
    asked.push({ points: points.length, service });
    return { coordinates: [], distance_m: service === 'auto_standard' ? 7000 : 17800, duration_s: service === 'auto_standard' ? 600 : 2400 };
  },
}));

import { useTripProgress } from '@/hooks/useTripProgress';

const PICKUP = { latitude: 23.15941, longitude: -82.32786 };
const DROPOFF = { latitude: 23.13933, longitude: -82.38238 };
const DRIVER = { lat: 23.158, lng: -82.33 };

it('is measured for the vehicle of the ride, and again when support changes it', async () => {
  let shown!: ReturnType<typeof useTripProgress>;
  let ride!: (service: string) => void;
  await renderScreen(() => {
    const [service, setService] = useState('triciclo_basico');
    ride = setService;
    shown = useTripProgress({ status: 'in_progress', driverId: 'd', driver: DRIVER, stale: false, pickup: PICKUP, dropoff: DROPOFF, stops: [], service });
    return null;
  });
  await waitFor(() => expect(shown.left).toMatchObject({ min: 40, distanceM: 17800 }));
  expect(asked).toEqual([{ points: 2, service: 'triciclo_basico' }, { points: 2, service: 'triciclo_basico' }]);

  await act(async () => ride('auto_standard'));
  await waitFor(() => expect(shown.left).toMatchObject({ min: 10, distanceM: 7000 }));
});
