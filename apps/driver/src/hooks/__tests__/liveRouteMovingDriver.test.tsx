// TG-89: the way round the bay takes two answers, longer than the time between two positions of a
// driver. The line has to arrive anyway, and an answer for another leg must not be drawn.
import { act, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';

type Answer = (route: { coordinates: [number, number][]; distance_m: number; duration_s: number } | null) => void;
const asked = vi.hoisted(() => [] as { via: { lat: number }[]; to: { lat: number }; service: string; answer: (r: never) => void }[]);
vi.mock('@tricigo/api', async (original) => ({
  ...(await original<object>()),
  fetchVehicleRoute: (points: { lat: number }[], service: string) => new Promise((answer) => { asked.push({ via: points.slice(1, -1), to: points.at(-1)!, service, answer }); }),
}));

import { useLiveDriverRoute } from '@/hooks/useLiveDriverRoute';

const PICKUP = { latitude: 23.1352, longitude: -82.3597 };
const DROPOFF = { latitude: 23.15072, longitude: -82.35621 };
const at = (i: number) => ({ latitude: 23.12 + i / 10_000, longitude: -82.35 });
const line = (lat: number) => ({ coordinates: [[23.12, -82.35], [lat, -82.36]] as [number, number][], distance_m: 9000, duration_s: 900 });

let drawn: unknown;
let move: (i: number) => Promise<void>;
let goTo: (target: typeof PICKUP) => Promise<void>;
let ride: (service: string) => Promise<void>;
let stopAt: (stops: (typeof PICKUP)[]) => Promise<void>;
let gps: (on: boolean) => Promise<void>;
const reply = (i: number, lat: number) => act(async () => (asked[i]!.answer as unknown as Answer)(line(lat)));

function Probe() {
  const [i, setI] = useState(0);
  const [target, setTarget] = useState(PICKUP);
  move = (n) => act(async () => setI(n));
  const [service, setService] = useState('triciclo_basico');
  ride = (s) => act(async () => setService(s));
  goTo = (t) => act(async () => setTarget(t));
  const [stops, setStops] = useState<(typeof PICKUP)[]>([]);
  stopAt = (s) => act(async () => setStops(s));
  const [located, setLocated] = useState(true);
  gps = (on) => act(async () => setLocated(on));
  drawn = useLiveDriverRoute(located ? at(i) : null, target, true, stops, service);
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

it('another leg asks at once, and the late answer of the first is not drawn', async () => {
  await goTo(DROPOFF);
  expect(asked.map((a) => a.to.lat)).toEqual([PICKUP.latitude, DROPOFF.latitude]);
  await reply(1, 23.16);
  await reply(0, 23.14);
  expect(JSON.stringify(drawn)).toContain('23.16');
  expect(JSON.stringify(drawn)).not.toContain('23.14');
});

it("another vehicle asks at once, without moving: a car's line goes through the tunnel", async () => {
  await ride('auto_standard');
  await reply(1, 23.14);
  await ride('triciclo_basico');
  expect(asked.map((a) => a.service)).toEqual(['triciclo_basico', 'auto_standard', 'triciclo_basico']);
  await reply(2, 23.12);
  expect(JSON.stringify(drawn)).not.toContain('23.14');
});

it('back to the first vehicle, its late first answer does not replace the new one', async () => {
  await ride('auto_standard');
  await ride('triciclo_basico');
  expect(asked).toHaveLength(3);
  await reply(2, 23.12);
  await reply(0, 23.14);
  expect(JSON.stringify(drawn)).toContain('23.12');
  expect(JSON.stringify(drawn)).not.toContain('23.14');
});

// Codex on #2076, seventh round: the change came while there was no position, and the old answer was drawn.
const STOP = { latitude: 23.127, longitude: -82.355 };
describe.each([
  ['the target', () => goTo(DROPOFF), { to: DROPOFF.latitude, via: [] as number[], service: 'triciclo_basico' }],
  ['a stop', () => stopAt([STOP]), { to: PICKUP.latitude, via: [STOP.latitude], service: 'triciclo_basico' }],
  ['the vehicle', () => ride('auto_standard'), { to: PICKUP.latitude, via: [] as number[], service: 'auto_standard' }],
])('%s changes without a position', (_what, change, now) => {
  it.each([['on its way', false], ['already drawn', true]])('with the first line %s', async (_when, answered) => {
    if (answered) await reply(0, 23.14);
    await gps(false);
    await change();
    expect(drawn).toBeNull();
    if (!answered) await reply(0, 23.14);
    expect(drawn).toBeNull();
    expect(asked).toHaveLength(1);

    await gps(true);
    expect(asked).toHaveLength(2);
    expect({ to: asked[1]!.to.lat, via: asked[1]!.via.map((p) => p.lat), service: asked[1]!.service }).toEqual(now);
    await act(async () => (asked[1]!.answer as unknown as Answer)(null));
    expect(drawn).toBeNull();
  });
});

it('losing the position alone keeps the request and draws its answer', async () => {
  await gps(false);
  await gps(true);
  await reply(0, 23.14);
  expect(asked).toHaveLength(1);
  expect(JSON.stringify(drawn)).toContain('23.14');
});
