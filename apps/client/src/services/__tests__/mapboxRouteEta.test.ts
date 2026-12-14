import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRouteETA } from '../mapbox.service';

// TG-71: the minutes to the dropoff go through the stops still pending.

const DRIVER = { lat: 23.1353, lng: -82.3597 };
const STOP = { lat: 23.1267, lng: -82.3497 };
const DROPOFF = { lat: 23.1434, lng: -82.3808 };

/** The points of each request, as Mapbox gets them. */
const asked: string[] = [];

beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const points = /driving\/([^?]+)/.exec(url)![1]!;
    asked.push(points);
    const viaStop = points.split(';').length > 2;
    return {
      ok: true,
      json: async () => ({ routes: [{ duration: viaStop ? 1500 : 600, distance: viaStop ? 4900 : 2700, legs: viaStop ? [{ duration: 250 }, { duration: 1250 }] : [{ duration: 600 }] }] }),
    };
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getRouteETA', () => {
  it('a stop added without moving is asked for, not answered from the route without it', async () => {
    expect(await getRouteETA(DRIVER, DROPOFF)).toEqual({ durationMinutes: 10, distanceKm: 2.7, nextStopMinutes: null });
    expect(await getRouteETA(DRIVER, DROPOFF, [STOP])).toEqual({ durationMinutes: 25, distanceKm: 4.9, nextStopMinutes: 4 });
    expect(asked).toEqual([
      '-82.3597,23.1353;-82.3808,23.1434',
      '-82.3597,23.1353;-82.3497,23.1267;-82.3808,23.1434',
    ]);

    // The same question again, from the same place: no new request.
    await getRouteETA(DRIVER, DROPOFF, [STOP]);
    expect(asked).toHaveLength(2);
  });

  it('keeps an unknown first leg null instead of using the whole trip duration', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ routes: [{ duration: 1200, distance: 5500 }] }),
    })));
    expect(await getRouteETA({ lat: 23.14, lng: -82.36 }, DROPOFF, [STOP])).toEqual({
      durationMinutes: 20, distanceKm: 5.5, nextStopMinutes: null,
    });
  });

  it('preserves a first leg shorter than a minute as zero', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ routes: [{ duration: 610, distance: 5500, legs: [{ duration: 40 }, { duration: 570 }] }] }),
    })));
    expect(await getRouteETA({ lat: 23.15, lng: -82.36 }, DROPOFF, [STOP])).toEqual({
      durationMinutes: 11, distanceKm: 5.5, nextStopMinutes: 0,
    });
  });

});
