// TG-89: the way round the bay takes two answers, longer than the time between two positions of a
// driver. The line has to arrive anyway, and an answer for another leg must not be drawn.
import { act, useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';

type Answer = (route: { coordinates: [number, number][]; distance_m: number; duration_s: number } | null) => void;
const asked = vi.hoisted(() => [] as { to: { lat: number }; answer: (r: never) => void }[]);
vi.mock('@tricigo/api', async (original) => ({
  ...(await original<object>()),
  fetchVehicleRoute: (points: { lat: number }[]) => new Promise((answer) => { asked.push({ to: points.at(-1)!, answer }); }),
}));

import { useLiveDriverRoute } from '@/hooks/useDriverToPickupRoute';

const PICKUP = { latitude: 23.1352, longitude: -82.3597 };
const DROPOFF = { latitude: 23.15072, longitude: -82.35621 };
const at = (i: number) => ({ latitude: 23.12 + i / 10_000, longitude: -82.35 });
const line = (lat: number) => ({ coordinates: [[23.12, -82.35], [lat, -82.36]] as [number, number][], distance_m: 9000, duration_s: 900 });

let drawn: unknown;
let move: (i: number) => Promise<void>;
let goTo: (target: typeof PICKUP) => Promise<void>;
let ride: (service: string) => Promise<void>;
const reply = (i: number, lat: number) => act(async () => (asked[i]!.answer as unknown as Answer)(line(lat)));

function Probe() {
  const [i, setI] = useState(0);
  const [target, setTarget] = useState(PICKUP);
  move = (n) => act(async () => setI(n));
  const [service, setService] = useState('triciclo_basico');
  goTo = (t) => act(async () => setTarget(t));
  ride = (s) => act(async () => setService(s));
  drawn = useLiveDriverRoute(at(i), target, true, undefined, service);
  return null;
}

beforeEach(async () => {
  asked.length = 0;
  await renderScreen(Probe);
});

it('draws an answer that took longer than several positions, and asks once', async () => {
  for (const i of [1, 2, 3, 4]) await move(i);
  expect(asked).toHaveLength(1);
  await reply(0, 23.14);
  expect(JSON.stringify(drawn)).toContain('23.14');
});

it('the late answer of another leg is not drawn, and the next position asks for the new one', async () => {
  await goTo(DROPOFF);
  await reply(0, 23.14);
  expect(drawn).toBeNull();
  await move(1);
  expect(asked.map((a) => a.to.lat)).toEqual([PICKUP.latitude, DROPOFF.latitude]);
  await reply(1, 23.16);
  expect(JSON.stringify(drawn)).toContain('23.16');
});

it('support changes the vehicle of the ride: the line is asked again for the new one', async () => {
  await reply(0, 23.14);
  await ride('auto_standard');
  expect(asked).toHaveLength(2);
});
