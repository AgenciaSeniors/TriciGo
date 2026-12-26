// ============================================================
// The lines of the rider's map when a route could not be read (TG-8): asked again until it
// answers, at once when the signal is back, and never the line of another trip meanwhile.
// ============================================================
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';

type P = { latitude: number; longitude: number };
const routing = vi.hoisted(() => ({ asked: [] as Array<{ points: Array<{ lat: number; lng: number }>; open: boolean; answer: (ok: boolean) => void }> }));
vi.mock('@tricigo/utils', async (original) => {
  const ask = (points: Array<{ lat: number; lng: number }>) => new Promise((resolve) => {
    routing.asked.push({ points, open: true, answer: (ok) => resolve(ok ? { coordinates: points.map((p) => [p.lat, p.lng]), distance_m: 3000, duration_s: 600 } : null) });
  });
  return { ...(await original<typeof import('@tricigo/utils')>()), fetchRoute: (a: never, b: never) => ask([a, b]), fetchMultiStopRoute: ask };
});
import { useRoutePolyline } from '@/hooks/useRoutePolyline';
import { useLiveDriverRoute } from '@/hooks/useDriverToPickupRoute';
import { setOnlineStatus } from '@tricigo/api';

const PICKUP = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL = { latitude: 23.1428, longitude: -82.3829 };
const STOP = { latitude: 23.1385, longitude: -82.37 };
const AIRPORT = { latitude: 22.9978, longitude: -82.4076 };
const DRIVER = { latitude: 23.129, longitude: -82.3601 };

const answer = (i: number, ok: boolean) => act(async () => {
  routing.asked[i]!.open = false;
  routing.asked[i]!.answer(ok);
});
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function signalBack() {
  await act(async () => { setOnlineStatus(false); });
  await act(async () => { setOnlineStatus(true); });
}
const ends = (line: P[] | null) => line && [line[0], line.at(-1)];

beforeEach(() => { routing.asked.length = 0; vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('the line of the trip', () => {
  let shown: P[] | null = null;
  let setStops: (s: P[]) => void = () => undefined;
  let goTo: (p: P) => void = () => undefined;
  function Probe() {
    const [stops, set] = useState<P[]>([]);
    const [dropoff, setDropoff] = useState<P>(HOTEL);
    setStops = set;
    goTo = setDropoff;
    shown = useRoutePolyline(PICKUP, dropoff, stops).coordinates;
    return null;
  }

  it('that could not be read is asked again by itself, and stops being asked once it answers', async () => {
    await renderScreen(Probe);
    await answer(0, false);
    expect({ asked: routing.asked.length, line: shown }).toEqual({ asked: 1, line: null });
    await wait(3_000);
    expect(routing.asked).toHaveLength(2);
    await answer(1, true);
    expect(ends(shown)).toEqual([PICKUP, HOTEL]);
    await signalBack();
    await wait(5 * 60_000);
    expect(routing.asked).toHaveLength(2);
  });

  it('is asked again at once when the signal is back', async () => {
    await renderScreen(Probe);
    await answer(0, false);
    await signalBack();
    expect(routing.asked).toHaveLength(2);
  });

  it('a stop whose route failed is taken out again: the line comes back', async () => {
    await renderScreen(Probe);
    await answer(0, true);
    await act(async () => setStops([STOP]));
    await answer(1, false);
    expect(shown).toBeNull();
    await act(async () => setStops([]));
    await answer(routing.asked.length - 1, true);
    expect(ends(shown)).toEqual([PICKUP, HOTEL]);
  });

  it('that does not exist is not asked for ever: each ask is up to three services', async () => {
    await renderScreen(Probe);
    for (let s = 0; s < 600; s += 1) {
      if (routing.asked.at(-1)!.open) await answer(routing.asked.length - 1, false);
      await wait(1_000);
    }
    expect(routing.asked.length).toBeLessThanOrEqual(9);
  });

  it('of another destination: the one before is not drawn to it, and its late answer changes nothing', async () => {
    await renderScreen(Probe);
    await act(async () => goTo(AIRPORT));
    await answer(0, true);
    expect(shown).toBeNull();
    await answer(1, true);
    expect(ends(shown)).toEqual([PICKUP, AIRPORT]);
  });
});

describe('the driver\'s way to the pickup', () => {
  let shown: { coordinates: P[] } | null = null;
  let hear: (p: P) => void = () => undefined;
  let setStops: (s: P[]) => void = () => undefined;
  function Probe() {
    const [at, setAt] = useState<P>(DRIVER);
    const [stops, set] = useState<P[]>([]);
    hear = setAt;
    setStops = set;
    shown = useLiveDriverRoute(at, PICKUP, true, stops) as never;
    return null;
  }
  /** The driver is heard every second, in the same place. */
  const parked = async (seconds: number) => {
    for (let i = 0; i < seconds; i++) { await act(async () => hear({ ...DRIVER })); await wait(1_000); }
  };

  it('that could not be read is asked again while the driver waits in one place', async () => {
    await renderScreen(Probe);
    await answer(0, false);
    await parked(5);
    expect(routing.asked.length).toBeGreaterThan(1);
    await answer(routing.asked.length - 1, true);
    expect(shown?.coordinates).toBeTruthy();
  });

  it('that does not exist is asked for less and less, also with the driver on the move', async () => {
    await renderScreen(Probe);
    for (let s = 0; s < 120; s += 1) {
      if (routing.asked.at(-1)!.open) await answer(routing.asked.length - 1, false);
      await act(async () => hear({ latitude: DRIVER.latitude - s * 1e-4, longitude: DRIVER.longitude }));
      await wait(1_000);
    }
    // It was forty.
    expect(routing.asked.length).toBeLessThanOrEqual(8);
  });

  it('left open by the cut is asked again when the signal is back, and the old one is not heard', async () => {
    await renderScreen(Probe);
    await signalBack();
    expect(routing.asked).toHaveLength(2);
    await answer(1, true);
    const drawn = shown;
    expect(drawn?.coordinates).toHaveLength(2);
    await answer(0, false);
    expect(shown).toBe(drawn);
  });

  it('that never answers is given up and asked again', async () => {
    await renderScreen(Probe);
    await wait(40_000);
    expect(routing.asked.length).toBeGreaterThan(1);
  });

  it('dropped because the stops changed meanwhile is asked again, with the new stops', async () => {
    await renderScreen(Probe);
    await act(async () => setStops([STOP]));
    await answer(0, true);
    expect(shown?.coordinates ?? null).toBeNull();
    await parked(5);
    expect(routing.asked.at(-1)!.points).toHaveLength(3);
    await answer(routing.asked.length - 1, true);
    expect(shown?.coordinates).toHaveLength(3);
  });
});
