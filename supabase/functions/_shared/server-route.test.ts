import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CUBA_SEARCH_BBOX, haversineDistance, plausibleRoute,
} from '../../../packages/utils/src/geo';
import { RIDE_CONFIG } from '../../../packages/utils/src/ride-config';
import { isPointInCuba, MAX_STRAIGHT_LINE_M, measureRoute, plausible, straightLineM } from './server-route';

const CAPITOLIO = { lat: 23.1352, lng: -82.3597 };
const NACIONAL = { lat: 23.1426, lng: -82.3809 };
const geo = (p: { lat: number; lng: number }) => ({ latitude: p.lat, longitude: p.lng });
const LINE = haversineDistance(geo(CAPITOLIO), geo(NACIONAL));

let urls: string[] = [];
/** One answer per router: a route, a status, 'down', or 'silent' (it never answers). */
function routers(answers: { mapbox?: unknown; osrm?: unknown }) {
  urls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    urls.push(url);
    const answer = url.includes('mapbox') ? answers.mapbox : answers.osrm;
    if (answer === 'silent') {
      return new Promise<Response>((_, reject) => { init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)); });
    }
    if (answer === undefined || answer === 'down') throw new TypeError('Network request failed');
    if (typeof answer === 'number') return new Response('{}', { status: answer });
    return new Response(JSON.stringify(answer), { status: 200 });
  }));
}
const road = (distance: unknown, duration: unknown) => ({ routes: [{ distance, duration }] });
let log: string[] = [];
beforeEach(() => { log = []; vi.spyOn(console, 'warn').mockImplementation((...a) => { log.push(a.join(' ')); }); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the route the server measures', () => {
  it('asks Mapbox first and does not ask anybody else', async () => {
    routers({ mapbox: road(3120.6, 402.4), osrm: road(9999, 9999) });
    expect(await measureRoute(CAPITOLIO, NACIONAL, 'tok')).toEqual({ distance_m: 3121, duration_s: 402, source: 'mapbox' });
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('/-82.3597,23.1352;-82.3809,23.1426?');
    expect(urls[0]).toContain('access_token=tok');
    expect(log).toEqual([]);
  });

  it.each([['is down', 'down'], ['answers an error', 500], ['finds no route', { routes: [] }], ['answers without numbers', road('3 km', null)]])(
    'goes to OSRM when Mapbox %s', async (_, mapbox) => {
      routers({ mapbox, osrm: road(3300.2, 410) });
      expect(await measureRoute(CAPITOLIO, NACIONAL, 'tok')).toEqual({ distance_m: 3300, duration_s: 410, source: 'osrm' });
    });

  it('starts at OSRM without a token', async () => {
    routers({ osrm: road(3300, 410) });
    expect((await measureRoute(CAPITOLIO, NACIONAL, ''))?.source).toBe('osrm');
    expect(urls).toHaveLength(1);
  });

  // The straight line across the bay is a third of the road: a price made from it is charged as if
  // it were right.
  it('with no router there is no route, never a guess, and the log says who failed without the token', async () => {
    routers({ mapbox: 401, osrm: 429 });
    expect(await measureRoute(CAPITOLIO, NACIONAL, 'secret-tok')).toBeNull();
    expect(log).toEqual(['[server-route] mapbox gave no route: HTTP 401', '[server-route] osrm gave no route: HTTP 429']);
    routers({ mapbox: { routes: [] }, osrm: 'down' });
    log = [];
    expect(await measureRoute(CAPITOLIO, NACIONAL, 'secret-tok')).toBeNull();
    expect(log).toEqual(['[server-route] mapbox gave no route: no route in the answer', '[server-route] osrm gave no route: TypeError']);
  });

  it('does not wait for a router that never answers', async () => {
    const limit = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const c = new AbortController();
      setTimeout(() => c.abort(new DOMException('x', 'TimeoutError')), 5);
      return c.signal;
    });
    routers({ mapbox: 'silent', osrm: 'silent' });
    expect(await measureRoute(CAPITOLIO, NACIONAL, 'tok')).toBeNull();
    expect(limit.mock.calls).toEqual([[6000], [6000]]);
    expect(log).toEqual(['[server-route] mapbox gave no route: TimeoutError', '[server-route] osrm gave no route: TimeoutError']);
  });

  it.each(['mapbox', 'osrm'])('a road of zero metres of %s between two far points is lifted to the straight line', async (who) => {
    routers({ [who]: road(0, 0) });
    expect(await measureRoute(CAPITOLIO, NACIONAL, who === 'mapbox' ? 'tok' : '')).toMatchObject({ distance_m: Math.round(LINE), source: who });
  });

  it('two points on the same corner are a trip of one metre, not of none', async () => {
    routers({ osrm: road(0, 0) });
    expect(await measureRoute(CAPITOLIO, CAPITOLIO, '')).toEqual({ distance_m: 1, duration_s: 1, source: 'osrm' });
  });
});

describe('the copies of @tricigo/utils', () => {
  it('measure the same straight line', () => {
    expect(straightLineM(CAPITOLIO, NACIONAL)).toBe(LINE);
    expect(MAX_STRAIGHT_LINE_M).toBe(RIDE_CONFIG.MAX_DISTANCE_M);
  });

  it.each([[0, 0], [LINE - 101, 5], [LINE - 99, 5], [LINE, 300], [9000, 900], [100, 5000]])(
    'lift a road of %d m the same way', (distance_m, duration_s) => {
      const { lifted: _lifted, ...theirs } = plausibleRoute({ distance_m, duration_s }, [geo(CAPITOLIO), geo(NACIONAL)]);
      expect(plausible({ distance_m, duration_s }, LINE)).toEqual(theirs);
    });

  it('agree on where Cuba is', () => {
    const { minLat, maxLat, minLng, maxLng } = CUBA_SEARCH_BBOX;
    expect(isPointInCuba({ lat: minLat, lng: minLng }) && isPointInCuba({ lat: maxLat, lng: maxLng })).toBe(true);
    for (const p of [{ lat: minLat - 0.001, lng: -80 }, { lat: maxLat + 0.001, lng: -80 }, { lat: 22, lng: minLng - 0.001 },
      { lat: 22, lng: maxLng + 0.001 }, { lat: '22', lng: -80 }, { lat: Number.NaN, lng: -80 }, {}, null, 'x']) {
      expect(isPointInCuba(p), JSON.stringify(p)).toBe(false);
    }
  });
});
