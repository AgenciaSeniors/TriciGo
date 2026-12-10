import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRouteETA } from '../mapbox.service';

// TG-87: on the way to the dropoff, the Mapbox minutes go through the ride's
// stops still ahead, in order. A cached answer for the direct trip is not
// reused for one through a stop.

const capitolio = { lat: 23.1352, lng: -82.3599 };
const parqueCentral = { lat: 23.137, lng: -82.359 };
const malecon = { lat: 23.1445, lng: -82.3667 };
const lineaYG = { lat: 23.143, lng: -82.393 };

function answer(durationS: number, distanceM: number) {
  return { ok: true, json: async () => ({ routes: [{ duration: durationS, distance: distanceM }] }) };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getRouteETA', () => {
  it('goes through the stops, in order, before the destination', async () => {
    const fetchMock = vi.fn(async () => answer(14 * 60, 5_500));
    vi.stubGlobal('fetch', fetchMock);

    const eta = await getRouteETA(capitolio, lineaYG, [parqueCentral, malecon]);

    const url = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(url).toContain(
      `/driving/${capitolio.lng},${capitolio.lat};${parqueCentral.lng},${parqueCentral.lat};${malecon.lng},${malecon.lat};${lineaYG.lng},${lineaYG.lat}?`,
    );
    expect(eta).toEqual({ durationMinutes: 14, distanceKm: 5.5 });
  });

  it('does not reuse the direct trip for a trip through a stop', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(answer(10 * 60, 4_400))
      .mockResolvedValueOnce(answer(14 * 60, 5_500));
    vi.stubGlobal('fetch', fetchMock);

    const origin = { lat: 23.2, lng: -82.4 }; // not in the cache from the test above
    expect(await getRouteETA(origin, lineaYG)).toEqual({ durationMinutes: 10, distanceKm: 4.4 });
    expect(await getRouteETA(origin, lineaYG, [parqueCentral])).toEqual({ durationMinutes: 14, distanceKm: 5.5 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
