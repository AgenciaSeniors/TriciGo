// TG-89: the trip's line, asked for a vehicle, then for another and for the first again: the late
// answer of the first request does not replace the last one (Codex on #2076, the driver's map).
import { act, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';

const asked = vi.hoisted(() => [] as ((route: object) => void)[]);
vi.mock('@tricigo/api', () => ({ fetchVehicleRoute: () => new Promise((answer) => { asked.push(answer); }) }));

import { usePlannedRoute, type RideRoute } from '../useRideRoutes';

const POINTS = [{ latitude: 23.13, longitude: -82.38 }, { latitude: 23.15, longitude: -82.35 }];
const by = (lat: number) => ({ coordinates: [[23.13, -82.38], [lat, -82.36], [23.15, -82.35]], distance_m: 9000, duration_s: 900 });

it('keeps the answer of the last request', async () => {
  let shown!: RideRoute | null;
  let ride!: (service: string) => void;
  await renderScreen(() => {
    const [service, setService] = useState('triciclo_basico');
    ride = setService;
    shown = usePlannedRoute(POINTS, true, service);
    return null;
  });
  await act(async () => ride('auto_standard'));
  await act(async () => ride('triciclo_basico'));
  expect(asked).toHaveLength(3);
  await act(async () => asked[2]!(by(23.12)));
  await act(async () => asked[0]!(by(23.14)));
  expect(JSON.stringify(shown)).toContain('23.12');
  expect(JSON.stringify(shown)).not.toContain('23.14');
});
