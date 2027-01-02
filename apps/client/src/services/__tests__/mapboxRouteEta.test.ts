import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { vehicleTripMinutes } from '@tricigo/utils';
import { routeFixture, routePlace } from '../../../../../packages/utils/src/__tests__/fixtures/vehicleRoutes';
import { getRouteETA } from '../mapbox.service';

const flag = vi.hoisted(() => ({ on: true }));
vi.mock('@tricigo/api', () => ({ isVehicleRoutesOn: async () => flag.on }));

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
      json: async () => ({ routes: [{ duration: viaStop ? 1500 : 600, distance: viaStop ? 4900 : 2700, legs: viaStop ? [{ duration: 250, distance: 900 }, { duration: 1250, distance: 4000 }] : [{ duration: 600, distance: 2700 }] }] }),
    };
  }));
});
afterEach(() => {
  vi.useRealTimers();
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

  // TG-107: with the ride's vehicle, the minutes are that vehicle's over Mapbox's distance,
  // the model the booking card used, not Mapbox's driving time (a car's).
  it('gives the vehicle minutes over the route distance when it knows the vehicle', async () => {
    const triciclo = await getRouteETA(DRIVER, DROPOFF, [STOP], 'triciclo_basico');
    expect(triciclo).toEqual({
      durationMinutes: vehicleTripMinutes(4900, 'triciclo_basico'),
      distanceKm: 4.9,
      nextStopMinutes: vehicleTripMinutes(900, 'triciclo_basico'),
    });
    expect(triciclo?.durationMinutes).not.toBe(25);

    // The same route for a moto is not answered from the triciclo's figure.
    const moto = await getRouteETA(DRIVER, DROPOFF, [STOP], 'moto_standard');
    expect(moto?.durationMinutes).toBe(vehicleTripMinutes(4900, 'moto_standard'));
    expect(moto?.durationMinutes).not.toBe(triciclo?.durationMinutes);
  });

  it('keeps the first leg unknown when Mapbox gives no leg distance', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ routes: [{ duration: 1200, distance: 5500, legs: [{ duration: 300 }, { duration: 900 }] }] }),
    })));
    expect(await getRouteETA({ lat: 23.16, lng: -82.36 }, DROPOFF, [STOP], 'auto_standard')).toEqual({
      durationMinutes: vehicleTripMinutes(5500, 'auto_standard'), distanceKm: 5.5, nextStopMinutes: null,
    });
  });

  // TG-89: the car's minutes through the tunnel are not a tricycle's; useETA has the way round.
  describe('across the bay', () => {
    const car = routeFixture('habana-vieja', 'morro', 'today');
    const urls: string[] = [];
    const eta = (service: 'triciclo_basico' | 'auto_standard') => getRouteETA(routePlace('habana-vieja'), routePlace('morro'), [], service);
    beforeEach(() => {
      vi.resetModules();
      urls.length = 0;
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        urls.push(url);
        return { ok: true, json: async () => ({ routes: [{ duration: car.duration_s, distance: car.distance_m, geometry: { coordinates: car.coordinates.map(([lat, lng]) => [lng, lat]) } }] }) };
      }));
    });

    it('leaves the answer to the way round only while the switch is on', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      flag.on = true;
      expect(await eta('triciclo_basico')).toBeNull();
      await eta('triciclo_basico');
      expect(urls).toHaveLength(1); // the answer is kept too: the screen asks at every position
      flag.on = false;
      vi.setSystemTime(Date.now() + 31_000);
      expect((await eta('triciclo_basico'))?.distanceKm).toBe(3.7);
      expect(urls[1]).toContain('overview=false'); // off, the request is the one of always
    });

    // Codex on #2076, eighth round: a line nobody can check was read as allowed.
    it.each<[string, [number, number][] | undefined, boolean]>([
      ['no line', undefined, false],
      ['a line with a hole', [car.coordinates[0]!, [23.2, -82.345], car.coordinates.at(-1)!], false],
      ['the way round', routeFixture('habana-vieja', 'morro', 'allowed').coordinates, true],
    ])('with %s', async (_name, line, answers) => {
      const { getRouteETA: fresh } = await import('../mapbox.service'); // nothing kept from the case before
      vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ routes: [{
        duration: 900, distance: 14_300, ...(line && { geometry: { coordinates: line.map(([lat, lng]) => [lng, lat]) } }),
      }] }) })));
      const ask = (service: 'triciclo_basico' | 'auto_standard') => fresh(routePlace('habana-vieja'), routePlace('morro'), [], service);
      flag.on = true;
      expect((await ask('triciclo_basico'))?.distanceKm ?? null).toBe(answers ? 14.3 : null);
      expect((await ask('auto_standard'))?.distanceKm).toBe(14.3);
      flag.on = false;
      expect((await ask('triciclo_basico'))?.distanceKm).toBe(14.3);
    });

    it('asks for the line only when it needs it', async () => {
      flag.on = true;
      expect((await eta('auto_standard'))?.distanceKm).toBe(3.7);
      expect(urls[0]).toContain('overview=false');
      await eta('triciclo_basico');
      expect(urls[1]).toContain('overview=full');
      await getRouteETA(DRIVER, DROPOFF, [], 'moto_standard');
      expect(urls[2]).toContain('overview=false');
    });
  });
});
