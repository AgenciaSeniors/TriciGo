import { describe, expect, it } from 'vitest';
import { etaViaStops, stopsKey, straightLineViaStopsM } from '../routeViaStops';

const capitolio = { latitude: 23.1352, longitude: -82.3599 };
const plaza = { latitude: 23.121, longitude: -82.3826 };
const lineaYG = { latitude: 23.143, longitude: -82.393 };

describe('routeViaStops (TG-87)', () => {
  it('the Mapbox ETA goes through the stops only while the trip is in progress', () => {
    expect(etaViaStops('in_progress', [plaza])).toEqual([{ lat: plaza.latitude, lng: plaza.longitude }]);
    for (const status of ['accepted', 'driver_en_route', 'arrived_at_pickup', 'arrived_at_destination', 'completed', null]) {
      expect(etaViaStops(status, [plaza])).toEqual([]);
    }
    expect(etaViaStops('in_progress', null)).toEqual([]);
  });

  it('a list of stops has a key that changes with any stop', () => {
    expect(stopsKey([])).toBe('');
    expect(stopsKey(null)).toBe('');
    expect(stopsKey([plaza])).not.toBe(stopsKey([]));
    expect(stopsKey([plaza, capitolio])).not.toBe(stopsKey([capitolio, plaza]));
  });

  it('the straight line through a stop is longer than the direct one', () => {
    const direct = straightLineViaStopsM(capitolio, [], lineaYG);
    const viaPlaza = straightLineViaStopsM(capitolio, [plaza], lineaYG);
    expect(Math.round(direct)).toBe(3494);
    expect(Math.round(viaPlaza)).toBe(5475);
  });
});
