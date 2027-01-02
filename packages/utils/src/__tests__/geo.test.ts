import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pinConfidence } from '../mapPicker';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  haversineDistance,
  plausibleRoute,
  ROUTE_SNAP_TOLERANCE_M,
  estimateRoadDistance,
  estimateDuration,
  calculateTripDuration,
  vehicleTripMinutes,
  addedTripMinutes,
  SPEED_PROFILES,
  adjustETAForVehicle,
  HAVANA_PRESETS,
  CUBA_CENTER,
  CUBA_DEFAULT_ZOOM,
  cubaZoomFor,
  HAVANA_CENTER,
  MIN_PICK_ZOOM,
  fetchRoute,
  clearRouteCache,
  smoothHeading,
  isPlaceholderAddress,
  HEADING_SMOOTHING_ALPHA,
  dedupeSearchResults,
  searchAddressGoogle,
  searchAddressUnified,
  newSessionToken,
  mapExternalCategoryToTricigo,
  tricigoCategoryEmoji,
  searchPoisSupabase,
  searchStreetsSupabase,
  clearPoiCaches,
  composeStructuredAddress,
  quantizeCell,
  nominatimPoiName,
  joinStructured,
  POI_INCLUSION_THRESHOLD_M,
  parseCornerQuery,
  bareStreetName,
  projectPointOnPolyline,
  projectPointOnPolylineWithin,
  usablePosition,
  type SearchBoxResult,
  type TricigoCategory,
  type StructuredAddress,
} from '../geo';

describe('haversineDistance', () => {
  it('calculates distance between Capitolio and Hotel Nacional (~2.4km)', () => {
    const capitolio = HAVANA_PRESETS.find((p) => p.label === 'Capitolio')!;
    const hotelNacional = HAVANA_PRESETS.find((p) => p.label === 'Hotel Nacional')!;
    const distance = haversineDistance(
      { latitude: capitolio.latitude, longitude: capitolio.longitude },
      { latitude: hotelNacional.latitude, longitude: hotelNacional.longitude },
    );
    // ~2.4 km straight-line distance
    expect(distance).toBeGreaterThan(2000);
    expect(distance).toBeLessThan(3000);
  });

  it('returns 0 for identical points', () => {
    const distance = haversineDistance(HAVANA_CENTER, HAVANA_CENTER);
    expect(distance).toBe(0);
  });

  it('calculates short distance between Parque Central and Capitolio (~200m)', () => {
    const parque = HAVANA_PRESETS.find((p) => p.label === 'Parque Central')!;
    const capitolio = HAVANA_PRESETS.find((p) => p.label === 'Capitolio')!;
    const distance = haversineDistance(
      { latitude: parque.latitude, longitude: parque.longitude },
      { latitude: capitolio.latitude, longitude: capitolio.longitude },
    );
    expect(distance).toBeGreaterThan(50);
    expect(distance).toBeLessThan(500);
  });
});

describe('usablePosition', () => {
  it('keeps a real position', () => {
    expect(usablePosition(23.1357, -82.3666)).toEqual({ latitude: 23.1357, longitude: -82.3666 });
    expect(usablePosition(0, -82.3666)).toEqual({ latitude: 0, longitude: -82.3666 });
  });

  it.each([
    ['0,0, where `?? 0` puts a missing position', 0, 0],
    ['nothing', undefined, undefined],
    ['null', null, null],
    ['one side missing', 23.13, undefined],
    ['NaN', Number.NaN, -82.36],
    ['out of range', 123, -82.36],
    ['text', '23.13', '-82.36'],
  ])('is null for %s', (_label, lat, lng) => {
    expect(usablePosition(lat, lng)).toBeNull();
  });
});

describe('projectPointOnPolylineWithin — a place passed twice (TG-78)', () => {
  const pt = (latitude: number, longitude: number) => ({ latitude, longitude });
  const lengthOf = (line: Array<{ latitude: number; longitude: number }>, upTo = line.length - 1) => {
    let m = 0;
    for (let i = 0; i < upTo; i++) m += haversineDistance(line[i]!, line[i + 1]!);
    return m;
  };
  // Out from A to B and back to A along the same street, ≈ 409 m.
  const A = pt(23.13, -82.38);
  const outAndBack = [A, pt(23.13, -82.379), pt(23.13, -82.378), pt(23.13, -82.379), A];
  const total = lengthOf(outAndBack);

  it('the projection over the whole line puts a point on the way back on the way out', () => {
    expect(projectPointOnPolyline(A, outAndBack).distanceAlongRouteM).toBeCloseTo(0, 0);
  });

  it('from the turnaround on, it is on the way back', () => {
    const back = projectPointOnPolylineWithin(A, outAndBack, { fromM: total / 2 });
    expect(back.distanceAlongRouteM).toBeCloseTo(total, 0);
    const halfway = projectPointOnPolylineWithin(pt(23.13, -82.379), outAndBack, { fromM: total / 2 - 20 });
    expect(halfway.distanceAlongRouteM).toBeCloseTo(total * 0.75, -1);
    expect(halfway.segmentIndex).toBe(2);
  });

  it('without a window it is the whole line; past the end, the last point', () => {
    const p = pt(23.13, -82.3785);
    expect(projectPointOnPolylineWithin(p, outAndBack)).toEqual(projectPointOnPolyline(p, outAndBack));
    const past = projectPointOnPolylineWithin(p, outAndBack, { fromM: total + 50 });
    expect(past.distanceAlongRouteM).toBeCloseTo(total, 6);
    expect(past.projectedPoint).toEqual(A);
  });

  // East along one street, north, west, then south across the first street at -82.378.
  const loop = [pt(23.13, -82.38), pt(23.13, -82.376), pt(23.134, -82.376), pt(23.134, -82.378), pt(23.126, -82.378)];
  // On the first street, 3 m from the crossing and 4.5 m off it: the later pass is closer.
  const nearCrossing = pt(23.13004, -82.37803);

  it('a later pass that is closer, beyond the window, does not count', () => {
    const anywhere = projectPointOnPolyline(nearCrossing, loop);
    expect(anywhere.distanceAlongRouteM).toBeGreaterThan(lengthOf(loop, 3));
    const inWindow = projectPointOnPolylineWithin(nearCrossing, loop, { fromM: 0, toM: lengthOf(loop, 2), nearM: 35 });
    expect(inWindow.segmentIndex).toBe(0);
    expect(inWindow.distanceAlongRouteM).toBeCloseTo(haversineDistance(loop[0]!, pt(23.13, -82.37803)), 0);
  });

  it('around where the vehicle had got to, that pass wins over a nearer later one', () => {
    // The way back is drawn 5.5 m north; the fix is 4.4 m north of the way out.
    const twoLanes = [A, pt(23.13, -82.378), pt(23.13005, -82.378), pt(23.13005, -82.38)];
    const fix = pt(23.13004, -82.3795);
    const anyPass = projectPointOnPolylineWithin(fix, twoLanes, { fromM: 0 });
    expect(anyPass.distanceAlongRouteM).toBeGreaterThan(350);
    const samePass = projectPointOnPolylineWithin(fix, twoLanes, { fromM: 0, lastM: 45 });
    expect(samePass.distanceAlongRouteM).toBeGreaterThan(45);
    expect(samePass.distanceAlongRouteM).toBeLessThan(60);
  });

  it('a point on the stretch just behind went back: it is not on a later pass over the same street', () => {
    // It had got 180 m along the way out and is now at 100 m: 50 m before the window.
    const back = pt(23.13, -82.38 + 100 / 102400);
    const laterPass = projectPointOnPolylineWithin(back, outAndBack, { fromM: 150, nearM: 35 });
    expect(laterPass.distanceAlongRouteM).toBeGreaterThan(300);
    const behind = projectPointOnPolylineWithin(back, outAndBack, { fromM: 150, nearM: 35, lastM: 180 });
    expect(behind.distanceAlongRouteM).toBeCloseTo(150, 0);
    expect(haversineDistance(back, behind.projectedPoint)).toBeGreaterThan(45);
  });

  it('a fix that is not around there is looked for in the window as before', () => {
    const onWestStreet = pt(23.134, -82.377);
    expect(projectPointOnPolylineWithin(onWestStreet, loop, { fromM: 0, nearM: 35, lastM: 50 }))
      .toEqual(projectPointOnPolylineWithin(onWestStreet, loop, { fromM: 0, nearM: 35 }));
  });

  it('a fix far beyond the window (a GPS gap) is looked for further on', () => {
    const onWestStreet = pt(23.134, -82.377);
    const toM = lengthOf(loop, 1) + 50;
    const clamped = projectPointOnPolylineWithin(onWestStreet, loop, { fromM: 0, toM });
    expect(clamped.distanceAlongRouteM).toBeCloseTo(toM, 0);
    const followed = projectPointOnPolylineWithin(onWestStreet, loop, { fromM: 0, toM, nearM: 35 });
    expect(followed.segmentIndex).toBe(2);
    expect(haversineDistance(onWestStreet, followed.projectedPoint)).toBeLessThan(1);
  });
});

describe('estimateRoadDistance', () => {
  it('applies 1.3x urban factor', () => {
    expect(estimateRoadDistance(1000)).toBe(1300);
  });

  it('handles zero', () => {
    expect(estimateRoadDistance(0)).toBe(0);
  });

  it('handles large distances', () => {
    expect(estimateRoadDistance(10000)).toBe(13000);
  });
});

describe('estimateDuration', () => {
  it('estimates triciclo duration (~538s for 1300m at 10km/h)', () => {
    const duration = estimateDuration(1300, 'triciclo_basico');
    // 1300m at 10km/h = 1300 / 2.778 m/s = 468s × 1.15 = 538
    expect(duration).toBe(538);
  });

  it('estimates moto duration (~245s for 1300m at 22km/h)', () => {
    const duration = estimateDuration(1300, 'moto_standard');
    // 1300m at 22km/h = 1300 / 6.111 m/s = 212.7s × 1.15 = 245
    expect(duration).toBe(245);
  });

  it('estimates auto duration (~299s for 1300m at 18km/h)', () => {
    const duration = estimateDuration(1300, 'auto_standard');
    // 1300m at 18km/h = 1300 / 5.0 m/s = 260s × 1.15 = 299
    expect(duration).toBe(299);
  });

  it('returns 0 for zero distance', () => {
    expect(estimateDuration(0, 'triciclo_basico')).toBe(0);
  });
});

describe('calculateTripDuration', () => {
  it('returns 0 for zero distance', () => {
    expect(calculateTripDuration(0, 'moto_standard')).toBe(0);
  });

  it('uses urban speed only for short routes (<8km)', () => {
    // 3000m, moto urban = 21 km/h = 5.833 m/s
    // 3000 / 5.833 = 514.3s × 1.10 = 565.7 → 566
    const duration = calculateTripDuration(3000, 'moto_standard');
    expect(duration).toBe(566);
  });

  it('blends urban + suburban for mid-range routes (8-35km)', () => {
    // 15000m, auto: urban 26 km/h, suburban 35 km/h
    // First 8000m at 7.222 m/s = 1107.7s
    // Next 7000m at 9.722 m/s = 720s
    // Total = 1827.7s × 1.10 = 2010.5 → 2010
    const duration = calculateTripDuration(15000, 'auto_standard');
    expect(duration).toBe(2010);
  });

  it('uses all three tiers for long intercity routes', () => {
    // 100000m, moto: urban 21, suburban 40, intercity 55
    // First 8000m at 5.833 m/s = 1371.4s
    // Next 27000m at 11.111 m/s = 2430s
    // Last 65000m at 15.278 m/s = 4254.5s
    // Total = 8056s × 1.10 = 8861.6 → 8862
    const duration = calculateTripDuration(100000, 'moto_standard');
    expect(duration).toBe(8862);
  });

  it('falls back to suburban speed for triciclo intercity', () => {
    // 50000m, triciclo: urban 18, suburban 20, intercity null → uses 20
    // First 8000m at 5 m/s = 1600s
    // Next 27000m at 5.556 m/s = 4860s
    // Last 15000m at 5.556 m/s = 2700s (fallback to suburban)
    // Total = 9160s × 1.10 = 10076
    const duration = calculateTripDuration(50000, 'triciclo_basico');
    expect(duration).toBe(10076);
  });

  // TG-107: the urban speeds come from 35 completed rides (2026-08-16 to 2026-12-14, test
  // accounts left out): median 16.3 km/h triciclo, 19.0 moto, 23.3 auto. With the 10 % delay,
  // a 4-6 km city trip has to come out at those speeds, within half a km/h.
  it.each([
    ['triciclo_basico', 4000, 16.3],
    ['moto_standard', 4400, 19.0],
    ['auto_standard', 5900, 23.3],
  ] as const)('%s crosses the city at the measured speed', (service, distanceM, measuredKmh) => {
    const kmh = (distanceM / 1000) / (calculateTripDuration(distanceM, service) / 3600);
    expect(Math.abs(kmh - measuredKmh)).toBeLessThan(0.5);
  });

  it('keeps every suburban speed at or above the urban one', () => {
    for (const profile of Object.values(SPEED_PROFILES)) {
      expect(profile.suburban).toBeGreaterThanOrEqual(profile.urban);
    }
  });
});

describe('addedTripMinutes (TG-353)', () => {
  it('is the difference of the two totals with the vehicle speed, not 25 km/h', () => {
    // Cross-review: 4001 m to 8000 m added 10 min in the web preview for every vehicle.
    const triciclo = addedTripMinutes(4001, 3999, 'triciclo_basico');
    const moto = addedTripMinutes(4001, 3999, 'moto_standard');
    expect(triciclo).toBe(vehicleTripMinutes(8000, 'triciclo_basico')! - vehicleTripMinutes(4001, 'triciclo_basico')!);
    expect(moto).toBe(vehicleTripMinutes(8000, 'moto_standard')! - vehicleTripMinutes(4001, 'moto_standard')!);
    expect(triciclo).toBe(15);
    expect(moto).toBe(13);
  });

  it('crosses the 8 km urban tier like the trip does', () => {
    expect(addedTripMinutes(7000, 3000, 'moto_standard')).toBe(
      vehicleTripMinutes(10000, 'moto_standard')! - vehicleTripMinutes(7000, 'moto_standard')!,
    );
  });

  it('is never negative and unknown without a distance', () => {
    expect(addedTripMinutes(5000, 0, 'moto_standard')).toBe(0);
    expect(addedTripMinutes(5000, -300, 'moto_standard')).toBe(0);
    expect(addedTripMinutes(null, 1000, 'moto_standard')).toBeNull();
    expect(addedTripMinutes(5000, Number.NaN, 'moto_standard')).toBeNull();
  });

  it('counts from the minutes the trip shows when it has them (cross-review r9, R1)', () => {
    // A car trip of 6000 m (914 s) moved to a triciclo keeps its 914 s: the stop takes it to the
    // triciclo's minutes for 7000 m, 10 more than the 16 it shows.
    expect(vehicleTripMinutes(7000, 'triciclo_basico')).toBe(26);
    expect(addedTripMinutes(6000, 1000, 'triciclo_basico', 914)).toBe(10);
    expect(addedTripMinutes(6000, 1000, 'triciclo_basico', 1320)).toBe(4);
    // Without stored minutes, or with ones the trip cannot show, the vehicle's.
    expect(addedTripMinutes(6000, 1000, 'triciclo_basico', null)).toBe(
      vehicleTripMinutes(7000, 'triciclo_basico')! - vehicleTripMinutes(6000, 'triciclo_basico')!,
    );
    expect(addedTripMinutes(6000, 1000, 'triciclo_basico', 0)).toBe(addedTripMinutes(6000, 1000, 'triciclo_basico'));
    // No detour: the server keeps the 914 s, so nothing is added (cross-review r10, R1).
    expect(addedTripMinutes(6000, 0, 'triciclo_basico', 914)).toBe(0);
    expect(addedTripMinutes(6000, -5, 'triciclo_basico', 914)).toBe(0);
    // Any detour moves the trip to the vehicle's minutes for the new distance.
    expect(addedTripMinutes(6000, 1, 'triciclo_basico', 914)).toBe(vehicleTripMinutes(6001, 'triciclo_basico')! - 16);
    // Stored minutes longer than the new total: nothing added, never negative.
    expect(addedTripMinutes(6000, 1000, 'triciclo_basico', 5000)).toBe(0);
  });
});

describe('vehicleTripMinutes', () => {
  it('is the booking duration in whole minutes, rounded up', () => {
    // 4800m triciclo: 960s × 1.10 = 1056s = 17.6 min → 18
    expect(vehicleTripMinutes(4800, 'triciclo_basico')).toBe(18);
    expect(vehicleTripMinutes(4800, 'triciclo_basico')).toBe(Math.ceil(calculateTripDuration(4800, 'triciclo_basico') / 60));
  });

  it('is 0 under a minute, so the screen says "less than a minute"', () => {
    expect(vehicleTripMinutes(30, 'moto_standard')).toBe(0);
  });

  it('is unknown without a distance', () => {
    expect(vehicleTripMinutes(null, 'auto_standard')).toBeNull();
    expect(vehicleTripMinutes(Number.NaN, 'auto_standard')).toBeNull();
    expect(vehicleTripMinutes(-5, 'auto_standard')).toBeNull();
  });

  it('gives each vehicle its own minutes for the same distance', () => {
    const triciclo = vehicleTripMinutes(5000, 'triciclo_basico')!;
    const moto = vehicleTripMinutes(5000, 'moto_standard')!;
    const auto = vehicleTripMinutes(5000, 'auto_standard')!;
    expect(triciclo).toBeGreaterThan(moto);
    expect(moto).toBeGreaterThan(auto);
  });
});

describe('adjustETAForVehicle', () => {
  it('returns 0 for zero input', () => {
    expect(adjustETAForVehicle(0, 'moto_standard')).toBe(0);
  });

  it('slows down triciclo ETA (25/18 = 1.39x)', () => {
    // raw 300s × (25 / 18) = 416.7 → 417
    expect(adjustETAForVehicle(300, 'triciclo_basico')).toBe(417);
  });

  it('slows down moto ETA (25/21 = 1.19x)', () => {
    // raw 300s × (25 / 21) = 357.1 → 357
    expect(adjustETAForVehicle(300, 'moto_standard')).toBe(357);
  });

  it('speeds up auto ETA (25/26 = 0.96x)', () => {
    // raw 300s × (25 / 26) = 288.5 → 288
    expect(adjustETAForVehicle(300, 'auto_standard')).toBe(288);
  });
});

describe('HAVANA_PRESETS', () => {
  it('contains 8 presets', () => {
    expect(HAVANA_PRESETS).toHaveLength(8);
  });

  it('all presets are within Havana bounding box', () => {
    // Havana bounding box: lat 23.0–23.2, lng -82.5–-82.3
    for (const preset of HAVANA_PRESETS) {
      expect(preset.latitude).toBeGreaterThan(23.0);
      expect(preset.latitude).toBeLessThan(23.2);
      expect(preset.longitude).toBeGreaterThan(-82.5);
      expect(preset.longitude).toBeLessThan(-82.3);
    }
  });

  it('all presets have label and address', () => {
    for (const preset of HAVANA_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.address.length).toBeGreaterThan(0);
    }
  });

  it('all presets have unique labels', () => {
    const labels = HAVANA_PRESETS.map((p) => p.label);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

// TG-33: what a map shows when nobody knows where the person is.
describe('cubaZoomFor', () => {
  const degreesSeen = (width: number) => (width * 360) / (512 * 2 ** cubaZoomFor(width));
  it.each([320, 390, 768, 1280])('the whole island fits in a map of %i points', (width) => {
    // From Cabo de San Antonio (-84.95) to Punta de Maisí (-74.13), seen from CUBA_CENTER.
    expect(degreesSeen(width) / 2).toBeGreaterThan(-74.13 - CUBA_CENTER.longitude);
    expect(CUBA_CENTER.longitude - degreesSeen(width) / 2).toBeLessThan(-84.95);
  });
  it('never comes closer than the view of the country, also without a width', () => {
    for (const width of [0, NaN, 4000]) expect(cubaZoomFor(width)).toBeLessThanOrEqual(CUBA_DEFAULT_ZOOM);
    expect(MIN_PICK_ZOOM).toBeGreaterThan(CUBA_DEFAULT_ZOOM);
  });
});

describe('HAVANA_CENTER', () => {
  it('is within Havana', () => {
    expect(HAVANA_CENTER.latitude).toBeGreaterThan(23.0);
    expect(HAVANA_CENTER.latitude).toBeLessThan(23.2);
    expect(HAVANA_CENTER.longitude).toBeGreaterThan(-82.5);
    expect(HAVANA_CENTER.longitude).toBeLessThan(-82.3);
  });
});

/**
 * Regression test for the "stale route on dropoff change" bug:
 * the user reported that going casa → trabajo, then changing trabajo
 * to a nearby hotel (~80m away in Centro Habana), produced the SAME
 * route polyline + the SAME fare estimate. Root cause: routeCacheKey
 * quantized to ~110m precision (toFixed(3)), so the second fetchRoute
 * hit the first cached route. Fix: tighten to ~1m (toFixed(5)).
 *
 * This test mocks the network and asserts that two destinations within
 * ~80m produce two distinct cache entries (= two network calls).
 */
describe('routeCache invalidation on close-by destinations', () => {
  beforeEach(() => {
    clearRouteCache();
    vi.restoreAllMocks();
  });

  it('does NOT collide cache keys for destinations ~60m apart', async () => {
    // These coords intentionally land in the SAME toFixed(3) bucket
    // ("23.140,-82.365") but in DIFFERENT toFixed(5) buckets — the
    // exact failure mode of the original bug. Destination 2 is ~60m
    // from destination 1, well within a Habana city block.
    const trabajo = { lat: 23.1400, lng: -82.3650 };
    const hotel   = { lat: 23.1404, lng: -82.3654 };
    const casa    = { lat: 23.1345, lng: -82.3821 };

    const fetchSpy = vi.fn(async (url: unknown) => {
      const u = String(url);
      // Return distinct routes per destination so a cache hit would
      // surface as the wrong distance/duration.
      const isTrabajo = u.includes(`${trabajo.lng},${trabajo.lat}`);
      return new Response(
        JSON.stringify({
          routes: [{
            geometry: { coordinates: [[casa.lng, casa.lat], isTrabajo ? [trabajo.lng, trabajo.lat] : [hotel.lng, hotel.lat]] },
            distance: isTrabajo ? 1234 : 1888,
            duration: isTrabajo ? 200 : 280,
          }],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchSpy);

    const route1 = await fetchRoute(casa, trabajo);
    const route2 = await fetchRoute(casa, hotel);

    expect(route1?.distance_m).toBe(1234);
    expect(route2?.distance_m).toBe(1888);              // ← would FAIL if cached
    expect(fetchSpy).toHaveBeenCalledTimes(2);          // both calls must hit network
  });

  it('DOES reuse cache for the exact same destination', async () => {
    const dest = { lat: 23.14045, lng: -82.36488 };
    const casa = { lat: 23.13452, lng: -82.38215 };

    const fetchSpy = vi.fn(async () => new Response(
      JSON.stringify({ routes: [{ geometry: { coordinates: [[casa.lng, casa.lat], [dest.lng, dest.lat]] }, distance: 1888, duration: 280 }] }),
      { status: 200 },
    ));
    vi.stubGlobal('fetch', fetchSpy);

    await fetchRoute(casa, dest);
    await fetchRoute(casa, dest);

    expect(fetchSpy).toHaveBeenCalledTimes(1);          // second call hits cache
  });

  it('clearRouteCache forces a re-fetch even for identical coords', async () => {
    const dest = { lat: 23.14045, lng: -82.36488 };
    const casa = { lat: 23.13452, lng: -82.38215 };

    const fetchSpy = vi.fn(async () => new Response(
      JSON.stringify({ routes: [{ geometry: { coordinates: [[casa.lng, casa.lat], [dest.lng, dest.lat]] }, distance: 1888, duration: 280 }] }),
      { status: 200 },
    ));
    vi.stubGlobal('fetch', fetchSpy);

    await fetchRoute(casa, dest);
    clearRouteCache();
    await fetchRoute(casa, dest);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe('smoothHeading (BUG-298 + BUG-marker-lag)', () => {
  it('returns the raw value when prev is null (first sample)', () => {
    expect(smoothHeading(45, null)).toBe(45);
    expect(smoothHeading(0, null)).toBe(0);
    expect(smoothHeading(359, null)).toBe(359);
  });

  it('returns the raw value when prev is NaN or non-finite', () => {
    expect(smoothHeading(90, NaN)).toBe(90);
    expect(smoothHeading(90, Infinity)).toBe(90);
  });

  // BUG-marker-lag: NEW behaviour — large deltas (>45°) snap to the
  // target instead of being EMA-interpolated. Verified on-device that
  // 5-8s of "marker pointing wrong way" was caused by EMA + double
  // smoothing dragging large turns out over 7+ iterations.
  describe('snap-to-target for large deltas (>45°)', () => {
    it('snaps directly when driver makes a sharp 90° turn', () => {
      // Driver was going north (0°), suddenly turns east (90°). Delta=90 > 45.
      expect(smoothHeading(90, 0)).toBe(90);
    });

    it('snaps directly for a sharp left turn (E → N via shortest path)', () => {
      // From 90° to 350° the shortest delta is -100° (CCW). |delta|>45 → snap.
      expect(smoothHeading(350, 90)).toBe(350);
    });

    it('snaps when delta is exactly 46° (just over threshold)', () => {
      expect(smoothHeading(46, 0)).toBe(46);
    });

    it('snaps for the real-world bug case: NNW (338°) → ENE (72°)', () => {
      // Reproduces the case captured in live logs on 2026-05-24.
      // Shortest path: +94° CW. Above 45° threshold → snap.
      expect(smoothHeading(72, 338)).toBe(72);
    });
  });

  describe('EMA smoothing for small deltas (≤45°) with default alpha=0.7', () => {
    it('uses HEADING_SMOOTHING_ALPHA by default', () => {
      // raw=40, prev=0, delta=40 (≤45) → EMA: 0 + 0.7*40 = 28
      expect(smoothHeading(40, 0)).toBeCloseTo(28, 5);
    });

    it('snaps at exactly 45° boundary (delta=45 is NOT > 45, so EMA)', () => {
      // 0 + 0.7*45 = 31.5
      expect(smoothHeading(45, 0)).toBeCloseTo(31.5, 5);
    });

    it('respects an explicit alpha argument', () => {
      // Small delta, custom alpha.
      expect(smoothHeading(30, 0, 0.5)).toBeCloseTo(15, 5);
      expect(smoothHeading(30, 0, 1.0)).toBeCloseTo(30, 5);
      expect(smoothHeading(30, 0, 0)).toBeCloseTo(0, 5);
    });
  });

  describe('shortest-path wrap-around', () => {
    it('takes the short way around the 350→10 wrap with EMA (delta=+20)', () => {
      // From 350° to 10° delta=+20 (CW, ≤45) → EMA: 350 + 0.7*20 = 364 → 4
      expect(smoothHeading(10, 350)).toBeCloseTo(4, 5);
    });

    it('takes the short way around the 10→350 wrap with EMA (delta=-20)', () => {
      // From 10° to 350° delta=-20 (CCW, ≤45) → EMA: 10 + 0.7*(-20) = -4 → 356
      expect(smoothHeading(350, 10)).toBeCloseTo(356, 5);
    });

    it('snaps when wrap-around delta exceeds 45° (e.g. 10° → 280°)', () => {
      // Shortest path: -90° CCW. Above 45° threshold → snap.
      expect(smoothHeading(280, 10)).toBe(280);
    });
  });

  it('keeps the result in [0, 360)', () => {
    let h: number | null = null;
    for (const raw of [10, 350, 5, 355, 0, 359]) {
      h = smoothHeading(raw, h);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(360);
    }
  });

  it('converges fast on a sustained small change (alpha=0.7)', () => {
    // Simulate a small 30° drift sustained: prev=0, raw=30 each iter.
    // Each step closes 70% of the remaining gap.
    //   1: 21.0   2: 27.3   3: 29.19   4: 29.757   5: 29.927
    let h: number | null = 0;
    for (let i = 0; i < 3; i++) {
      h = smoothHeading(30, h);
    }
    // After 3 iters: 30 - 0.3^3 * 30 = 30 - 0.81 = 29.19
    expect(h!).toBeCloseTo(29.19, 2);
  });

  it('exports HEADING_SMOOTHING_ALPHA = 0.7 (BUG-marker-lag tuned)', () => {
    expect(HEADING_SMOOTHING_ALPHA).toBe(0.7);
  });
});

// ─────────────────────────────────────────────────────────────────
// PR C — fetchRoute fallback order (Mapbox primary, OSRM fallback)
// ─────────────────────────────────────────────────────────────────
describe('fetchRoute fallback order (PR C)', () => {
  // The Mapbox helper bails out when no token is in env. Stub one so
  // the Mapbox path is reachable in tests.
  const ORIGINAL_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN;
  beforeEach(() => {
    clearRouteCache();
    vi.restoreAllMocks();
    process.env.EXPO_PUBLIC_MAPBOX_TOKEN = 'pk.test';
  });
  afterEach(() => {
    process.env.EXPO_PUBLIC_MAPBOX_TOKEN = ORIGINAL_TOKEN;
  });

  function makeRouteResponse(distance: number, duration: number) {
    return new Response(
      JSON.stringify({
        routes: [{
          geometry: { coordinates: [[-82.36, 23.13], [-82.35, 23.14]] },
          distance,
          duration,
        }],
      }),
      { status: 200 },
    );
  }

  it('returns null without throwing when a coordinate is missing (regression: fetchRoute toFixed crash)', async () => {
    // TRICIGO-MOBILE-W / -10: useEffect-driven route hooks can call fetchRoute
    // with a coord whose lat/lng is still undefined → `lat.toFixed(4)` threw
    // "Cannot read property 'toFixed' of undefined" (unhandled rejection).
    const fetchSpy = vi.fn(async () => makeRouteResponse(1, 1));
    vi.stubGlobal('fetch', fetchSpy);
    const ok = { lat: 23.14, lng: -82.35 };
    const missing = { lat: undefined as unknown as number, lng: -82.36 };
    await expect(fetchRoute(missing, ok)).resolves.toBeNull();
    await expect(fetchRoute(ok, missing)).resolves.toBeNull();
    await expect(fetchRoute({ lat: NaN, lng: 0 }, ok)).resolves.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('calls Mapbox FIRST and returns its result; OSRM never called', async () => {
    const fetchSpy = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes('api.mapbox.com/directions')) {
        return makeRouteResponse(1234, 200);
      }
      if (u.includes('router.project-osrm.org')) {
        return makeRouteResponse(9999, 999);
      }
      return new Response('', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await fetchRoute({ lat: 23.13, lng: -82.36 }, { lat: 23.14, lng: -82.35 });

    expect(result?.distance_m).toBe(1234); // Mapbox value, not OSRM 9999
    const calls = fetchSpy.mock.calls.map((c) => String(c[0]));
    expect(calls.some((u) => u.includes('api.mapbox.com/directions'))).toBe(true);
    expect(calls.some((u) => u.includes('router.project-osrm.org'))).toBe(false);
  });

  it('falls back to OSRM when Mapbox returns no route', async () => {
    const fetchSpy = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes('api.mapbox.com/directions')) {
        return new Response(JSON.stringify({ routes: [] }), { status: 200 });
      }
      if (u.includes('router.project-osrm.org')) {
        return makeRouteResponse(2222, 220);
      }
      return new Response('', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await fetchRoute({ lat: 23.13, lng: -82.36 }, { lat: 23.14, lng: -82.35 });

    expect(result?.distance_m).toBe(2222); // OSRM value
    const calls = fetchSpy.mock.calls.map((c) => String(c[0]));
    expect(calls.some((u) => u.includes('api.mapbox.com/directions'))).toBe(true);
    expect(calls.some((u) => u.includes('router.project-osrm.org'))).toBe(true);
  });

  it('falls back to OSRM when Mapbox HTTP request fails', async () => {
    const fetchSpy = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes('api.mapbox.com/directions')) {
        return new Response('rate limited', { status: 429 });
      }
      if (u.includes('router.project-osrm.org')) {
        return makeRouteResponse(3333, 300);
      }
      return new Response('', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await fetchRoute({ lat: 23.13, lng: -82.36 }, { lat: 23.14, lng: -82.35 });

    expect(result?.distance_m).toBe(3333); // OSRM rescued the call
  });

  it('returns null when both Mapbox and OSRM fail', async () => {
    // Declared with the url parameter the code actually passes: as a zero-arg
    // mock, `mock.calls` entries typed as an empty tuple and the assertion
    // below could not read the requested URL.
    const fetchSpy = vi.fn(async (_url: unknown) => new Response('upstream down', { status: 503 }));
    vi.stubGlobal('fetch', fetchSpy);

    const result = await fetchRoute({ lat: 23.13, lng: -82.36 }, { lat: 23.14, lng: -82.35 });

    expect(result).toBeNull();
    // Confirm BOTH providers were exercised (defence-in-depth).
    const calls = fetchSpy.mock.calls.map((c) => String(c[0]));
    expect(calls.some((u) => u.includes('api.mapbox.com/directions'))).toBe(true);
    expect(calls.some((u) => u.includes('router.project-osrm.org'))).toBe(true);
  });
});

// ============================================================
// PR I (2026-05-25) — dedupeSearchResults regression guard
//
// Surfaced by the "Hotel Boutique Malecon 663" bug. The dedupe is
// supposed to drop cuba_pois rows that duplicate Google rows, NOT
// drop the venue the user is looking for. These tests pin down the
// edge cases so future tweaks to NAME_DEDUP_THRESHOLD or
// COORD_DEDUP_RADIUS_M don't silently break search visibility.
// ============================================================
describe('dedupeSearchResults', () => {
  // Helper to build a minimal SearchBoxResult.
  function mkResult(
    place_name: string,
    latitude: number,
    longitude: number,
  ): SearchBoxResult {
    return {
      address: place_name,
      latitude,
      longitude,
      place_name,
      full_address: place_name,
      category: '',
      source: 'google',
      specificity: 0.95,
      matchedCategory: null,
    };
  }

  it('returns secondary intact when primary is empty', () => {
    const primary: SearchBoxResult[] = [];
    const secondary = [mkResult('Hotel X', 23.13, -82.36)];
    expect(dedupeSearchResults(primary, secondary)).toEqual(secondary);
  });

  it('returns secondary intact when secondary is empty', () => {
    const primary = [mkResult('Hotel X', 23.13, -82.36)];
    const secondary: SearchBoxResult[] = [];
    expect(dedupeSearchResults(primary, secondary)).toEqual([]);
  });

  it('drops secondary entry that matches primary by both coord (<100m) and name', () => {
    const primary = [mkResult('Hotel Boutique Malecon 663', 23.140, -82.371)];
    const secondary = [
      mkResult('Hotel Boutique Malecon 663', 23.1401, -82.3711), // ~15m away, same name
    ];
    expect(dedupeSearchResults(primary, secondary)).toEqual([]);
  });

  it('KEEPS secondary entry that shares coord with primary but has unrelated name', () => {
    // Regression: a cafe and a bank on the same street corner should
    // not be deduped. Coord matches but names share zero tokens.
    const primary = [mkResult('Banco Metropolitano', 23.140, -82.371)];
    const secondary = [mkResult('Cafe Imperial', 23.1401, -82.3711)];
    const survivors = dedupeSearchResults(primary, secondary);
    expect(survivors).toHaveLength(1);
    expect(survivors[0]!.place_name).toBe('Cafe Imperial');
  });

  it('drops secondary entry with strong name match within 5km even if not coord-close', () => {
    // Same hotel listed twice by different providers with coords ~200m
    // apart due to geocoder jitter. Name overlap is 100% → dedupe.
    const primary = [mkResult('Hotel Boutique Malecon 663', 23.140, -82.371)];
    const secondary = [
      mkResult('Hotel Boutique Malecon 663', 23.142, -82.369), // ~280m away, same name
    ];
    expect(dedupeSearchResults(primary, secondary)).toEqual([]);
  });

  it('KEEPS hotel with same name in a different city (>5km)', () => {
    // "Hotel Inglaterra" exists in both Habana and Cienfuegos. They
    // should both surface, not be merged.
    const primary = [mkResult('Hotel Inglaterra', 23.137, -82.359)]; // Habana
    const secondary = [
      mkResult('Hotel Inglaterra', 22.146, -80.439), // Cienfuegos ~280km
    ];
    const survivors = dedupeSearchResults(primary, secondary);
    expect(survivors).toHaveLength(1);
    expect(survivors[0]!.latitude).toBeCloseTo(22.146, 2);
  });

  it('preserves original ordering of survivors', () => {
    const primary = [mkResult('Hotel A', 23.10, -82.30)];
    const secondary = [
      mkResult('Restaurant X', 23.20, -82.40),
      mkResult('Hotel A', 23.10, -82.30), // dropped
      mkResult('Cafe Y', 23.30, -82.50),
      mkResult('Bar Z', 23.40, -82.60),
    ];
    const survivors = dedupeSearchResults(primary, secondary);
    expect(survivors.map((s) => s.place_name)).toEqual([
      'Restaurant X', 'Cafe Y', 'Bar Z',
    ]);
  });

  it('handles diacritics: "Malecón" matches "Malecon"', () => {
    const primary = [mkResult('Hotel Boutique Malecón 663', 23.140, -82.371)];
    const secondary = [
      mkResult('Hotel Boutique Malecon 663', 23.1401, -82.3711),
    ];
    expect(dedupeSearchResults(primary, secondary)).toEqual([]);
  });
});

// ============================================================
// PR I (2026-05-25) — searchAddressGoogle frontend caller
//
// These tests validate the geo.ts wrapper around the EF. The EF
// itself (Deno) is verified by manual smoke + EF logs.
// ============================================================
describe('searchAddressGoogle', () => {
  function mkSupabase(invokeImpl: (name: string, opts: { body?: unknown }) => Promise<{ data: unknown; error: { message: string } | null }>) {
    return {
      functions: { invoke: invokeImpl },
    };
  }

  it('returns [] when query is too short (avoids wasting EF call)', async () => {
    const invokeSpy = vi.fn();
    const supabase = mkSupabase(invokeSpy);
    const out = await searchAddressGoogle('a', supabase);
    expect(out).toEqual([]);
    expect(invokeSpy).not.toHaveBeenCalled();
  });

  it('returns [] when supabase client is null', async () => {
    const out = await searchAddressGoogle('hotel boutique malecon 663', null);
    expect(out).toEqual([]);
  });

  it('returns [] when EF responds with fallback hint (caller falls back to Mapbox)', async () => {
    const supabase = mkSupabase(async () => ({
      data: { data: [], fallback: 'mapbox', reason: 'budget_cap' },
      error: null,
    }));
    const out = await searchAddressGoogle('hotel x', supabase);
    expect(out).toEqual([]);
  });

  it('returns [] on EF transport error', async () => {
    const supabase = mkSupabase(async () => ({
      data: null,
      error: { message: 'network' },
    }));
    const out = await searchAddressGoogle('hotel x', supabase);
    expect(out).toEqual([]);
  });

  it('maps valid EF response to SearchBoxResult[] with source=google', async () => {
    const supabase = mkSupabase(async () => ({
      data: {
        data: [
          {
            address: 'Malecón 663, Habana',
            latitude: 23.1408,
            longitude: -82.3712,
            place_name: 'Hotel Boutique Malecon 663',
            matchedCategory: 'lodging',
            specificity: 0.95,
          },
        ],
      },
      error: null,
    }));
    const out = await searchAddressGoogle('hotel boutique malecon 663', supabase);
    expect(out).toHaveLength(1);
    expect(out[0]!.source).toBe('google');
    expect(out[0]!.place_name).toBe('Hotel Boutique Malecon 663');
    expect(out[0]!.latitude).toBeCloseTo(23.1408, 4);
  });

  it('drops entries without numeric lat/lng (defensive: simulates Place Details fail upstream)', async () => {
    // If the EF managed to return a payload but a row is missing
    // coordinates (e.g. Place Details failed inside the EF and the
    // EF's filter didn't catch it), the frontend filter must drop
    // the bad row but keep the good one.
    const supabase = mkSupabase(async () => ({
      data: {
        data: [
          { place_name: 'Hotel A', address: 'X', latitude: 23.1, longitude: -82.3 },
          { place_name: 'Hotel B', address: 'Y' /* no lat/lng */ },
          { place_name: 'Hotel C', address: 'Z', latitude: 23.2, longitude: -82.4 },
        ],
      },
      error: null,
    }));
    const out = await searchAddressGoogle('hotel', supabase);
    expect(out.map((r) => r.place_name)).toEqual(['Hotel A', 'Hotel C']);
  });

  it('returns [] when caller signal is already aborted (no wasted call)', async () => {
    const invokeSpy = vi.fn();
    const supabase = mkSupabase(invokeSpy);
    const ctrl = new AbortController();
    ctrl.abort();
    const out = await searchAddressGoogle('hotel x', supabase, null, ctrl.signal);
    expect(out).toEqual([]);
    expect(invokeSpy).not.toHaveBeenCalled();
  });
});

// ============================================================
// PR J (2026-05-25) — mapExternalCategoryToTricigo
//
// Coverage: Google + Mapbox vocab → tricigo, case-insensitive, array
// input, edge cases (empty/null/unknown). Default → null is critical
// so the caller falls back to 📍 instead of a wrong emoji.
// ============================================================
describe('mapExternalCategoryToTricigo', () => {
  describe('Google Places (New) → tricigo', () => {
    it('maps lodging to hotel', () => {
      expect(mapExternalCategoryToTricigo('google', 'lodging')).toBe('hotel');
    });

    it('maps food/restaurant/meal_takeaway to restaurant', () => {
      expect(mapExternalCategoryToTricigo('google', 'restaurant')).toBe('restaurant');
      expect(mapExternalCategoryToTricigo('google', 'food')).toBe('restaurant');
      expect(mapExternalCategoryToTricigo('google', 'meal_takeaway')).toBe('restaurant');
    });

    it('maps store variants to shop', () => {
      expect(mapExternalCategoryToTricigo('google', 'store')).toBe('shop');
      expect(mapExternalCategoryToTricigo('google', 'clothing_store')).toBe('shop');
      expect(mapExternalCategoryToTricigo('google', 'electronics_store')).toBe('shop');
    });

    it('maps grocery_or_supermarket to supermarket', () => {
      expect(mapExternalCategoryToTricigo('google', 'grocery_or_supermarket')).toBe('supermarket');
      expect(mapExternalCategoryToTricigo('google', 'supermarket')).toBe('supermarket');
    });

    it('maps transit station variants to transport', () => {
      expect(mapExternalCategoryToTricigo('google', 'bus_station')).toBe('transport');
      expect(mapExternalCategoryToTricigo('google', 'train_station')).toBe('transport');
      expect(mapExternalCategoryToTricigo('google', 'airport')).toBe('transport');
      expect(mapExternalCategoryToTricigo('google', 'subway_station')).toBe('transport');
    });

    it('maps places of worship to religion', () => {
      expect(mapExternalCategoryToTricigo('google', 'church')).toBe('religion');
      expect(mapExternalCategoryToTricigo('google', 'mosque')).toBe('religion');
      expect(mapExternalCategoryToTricigo('google', 'place_of_worship')).toBe('religion');
    });

    it('maps gov-related variants to gov', () => {
      expect(mapExternalCategoryToTricigo('google', 'local_government_office')).toBe('gov');
      expect(mapExternalCategoryToTricigo('google', 'city_hall')).toBe('gov');
      expect(mapExternalCategoryToTricigo('google', 'courthouse')).toBe('gov');
      expect(mapExternalCategoryToTricigo('google', 'post_office')).toBe('gov');
    });

    it('returns null for unknown Google types (car_wash, point_of_interest, establishment)', () => {
      expect(mapExternalCategoryToTricigo('google', 'car_wash')).toBeNull();   // tourist_attraction → landmark since 00579
      expect(mapExternalCategoryToTricigo('google', 'point_of_interest')).toBeNull();
      expect(mapExternalCategoryToTricigo('google', 'establishment')).toBeNull();
    });
  });

  describe('Mapbox SearchBox poi_category → tricigo', () => {
    it('maps fuel/gas to gas_station', () => {
      expect(mapExternalCategoryToTricigo('mapbox', 'fuel')).toBe('gas_station');
      expect(mapExternalCategoryToTricigo('mapbox', 'gas')).toBe('gas_station');
    });

    it('maps hostel/motel/lodging/hotel to hotel', () => {
      expect(mapExternalCategoryToTricigo('mapbox', 'hostel')).toBe('hotel');
      expect(mapExternalCategoryToTricigo('mapbox', 'motel')).toBe('hotel');
      expect(mapExternalCategoryToTricigo('mapbox', 'lodging')).toBe('hotel');
      expect(mapExternalCategoryToTricigo('mapbox', 'hotel')).toBe('hotel');
    });

    it('maps grocery to supermarket', () => {
      expect(mapExternalCategoryToTricigo('mapbox', 'grocery')).toBe('supermarket');
    });

    it('maps religious_institution to religion', () => {
      expect(mapExternalCategoryToTricigo('mapbox', 'religious_institution')).toBe('religion');
    });

    it('returns null for unknown Mapbox categories', () => {
      expect(mapExternalCategoryToTricigo('mapbox', 'address')).toBeNull();
      expect(mapExternalCategoryToTricigo('mapbox', 'place')).toBeNull();
    });
  });

  describe('overture treated as mapbox-equivalent', () => {
    it('uses the mapbox table for overture source', () => {
      expect(mapExternalCategoryToTricigo('overture', 'fuel')).toBe('gas_station');
      expect(mapExternalCategoryToTricigo('overture', 'grocery')).toBe('supermarket');
    });
  });

  describe('input handling', () => {
    it('is case-insensitive', () => {
      expect(mapExternalCategoryToTricigo('google', 'LODGING')).toBe('hotel');
      expect(mapExternalCategoryToTricigo('google', 'Restaurant')).toBe('restaurant');
      expect(mapExternalCategoryToTricigo('mapbox', 'FUEL')).toBe('gas_station');
    });

    it('trims whitespace', () => {
      expect(mapExternalCategoryToTricigo('google', '  lodging  ')).toBe('hotel');
    });

    it('handles array input (Mapbox sometimes returns string[])', () => {
      expect(mapExternalCategoryToTricigo('mapbox', ['fuel', 'gas_station'])).toBe('gas_station');
      expect(mapExternalCategoryToTricigo('google', ['lodging', 'point_of_interest'])).toBe('hotel');
    });

    it('returns null for null / undefined / empty string', () => {
      expect(mapExternalCategoryToTricigo('google', null)).toBeNull();
      expect(mapExternalCategoryToTricigo('google', undefined)).toBeNull();
      expect(mapExternalCategoryToTricigo('google', '')).toBeNull();
      expect(mapExternalCategoryToTricigo('google', '   ')).toBeNull();
    });

    it('returns null for empty array', () => {
      expect(mapExternalCategoryToTricigo('mapbox', [])).toBeNull();
    });
  });

  describe('end-to-end with tricigoCategoryEmoji', () => {
    it('Google "lodging" → 🏨 via the full pipeline', () => {
      const tc = mapExternalCategoryToTricigo('google', 'lodging');
      expect(tricigoCategoryEmoji(tc)).toBe('🏨');
    });

    it('Mapbox "fuel" → ⛽ via the full pipeline', () => {
      const tc = mapExternalCategoryToTricigo('mapbox', 'fuel');
      expect(tricigoCategoryEmoji(tc)).toBe('⛽');
    });

    it('unknown Google type → 📍 default via the full pipeline', () => {
      const tc = mapExternalCategoryToTricigo('google', 'car_wash');
      expect(tricigoCategoryEmoji(tc)).toBe('📍');
    });

    // 00579/00581: landmark / venue / stadium joined the taxonomy.
    it('new taxonomy values have their own emoji', () => {
      expect(tricigoCategoryEmoji('landmark')).toBe('🏛️');
      expect(tricigoCategoryEmoji('venue')).toBe('🎭');
      expect(tricigoCategoryEmoji('stadium')).toBe('🏟️');
    });

    it('Google tourist_attraction / Mapbox monument → landmark 🏛️', () => {
      expect(mapExternalCategoryToTricigo('google', 'tourist_attraction')).toBe('landmark');
      expect(mapExternalCategoryToTricigo('mapbox', 'monument')).toBe('landmark');
      expect(tricigoCategoryEmoji(mapExternalCategoryToTricigo('mapbox', ['theatre']))).toBe('🎭');
      expect(tricigoCategoryEmoji(mapExternalCategoryToTricigo('google', 'stadium'))).toBe('🏟️');
    });
  });
});

// ============================================================
// PR C of POI parity (2026-05-27) — Google Places session tokens
//
// `newSessionToken` is the helper used by every search component to
// generate ONE token at the start of a typeahead session and reuse it
// across every keystroke until select/clear. With session reuse, Google
// bills the entire session as a single SKU instead of N per-request
// calls — ~70-80% cost reduction at the same UX.
// ============================================================
describe('newSessionToken', () => {
  it('returns a non-empty string', () => {
    const t = newSessionToken();
    expect(typeof t).toBe('string');
    expect(t.length).toBeGreaterThan(0);
  });

  it('returns a different token on each call (no collisions across sessions)', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => newSessionToken()));
    expect(tokens.size).toBe(50);
  });

  it('falls back gracefully when crypto.randomUUID is unavailable', () => {
    // Some older RN runtimes / non-secure contexts don't ship crypto.randomUUID.
    // The helper must still produce a usable opaque string in that case.
    const originalCrypto = globalThis.crypto;
    // Replace the global with one that lacks randomUUID
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: {},
    });
    try {
      const t = newSessionToken();
      expect(typeof t).toBe('string');
      expect(t.length).toBeGreaterThan(0);
      // Should still be unique across multiple fallback calls
      const t2 = newSessionToken();
      expect(t).not.toBe(t2);
    } finally {
      Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: originalCrypto,
      });
    }
  });
});

// ============================================================
// PR C of POI parity (2026-05-27) — sessionToken forwarding
//
// Verify the new `sessionToken` param on `searchAddressGoogle` lands in
// the EF body under the snake_case `session_token` key (the EF reads it
// as `session_token` per index.ts:body). Without this contract the EF
// silently bills per-request and the cost reduction never materialises.
// ============================================================
describe('searchAddressGoogle — session token forwarding', () => {
  function mkSupabase(invokeImpl: (name: string, opts: { body?: unknown }) => Promise<{ data: unknown; error: { message: string } | null }>) {
    return {
      functions: { invoke: invokeImpl },
    };
  }

  it('passes session_token in the EF body when supplied', async () => {
    const invokeSpy = vi.fn(async (_name: string, _opts: { body?: unknown }) => ({
      data: { data: [] },
      error: null,
    }));
    const supabase = mkSupabase(invokeSpy);
    await searchAddressGoogle('hotel boutique', supabase, null, undefined, 10, 'tok-abc-123');
    expect(invokeSpy).toHaveBeenCalledOnce();
    const [, opts] = invokeSpy.mock.calls[0]!;
    const body = (opts as { body: { session_token?: string } }).body;
    expect(body.session_token).toBe('tok-abc-123');
  });

  it('omits session_token (sends undefined) when caller does not supply one', async () => {
    const invokeSpy = vi.fn(async (_name: string, _opts: { body?: unknown }) => ({
      data: { data: [] },
      error: null,
    }));
    const supabase = mkSupabase(invokeSpy);
    await searchAddressGoogle('hotel boutique', supabase);
    const [, opts] = invokeSpy.mock.calls[0]!;
    const body = (opts as { body: { session_token?: string } }).body;
    expect(body.session_token).toBeUndefined();
  });
});

// ============================================================
// PR C of POI parity (2026-05-27) — searchAddressUnified dispatcher
//
// This is the function that every new caller uses. It tries Google first
// (best Cuban coverage for the long-tail of paladares/mypimes/kioscos)
// and falls back to Mapbox SearchBox when Google returns nothing OR sends
// the `fallback: 'mapbox'` hint (budget cap, API misconfigured, etc.).
//
// Tests use a global fetch stub to control the Mapbox path without
// hitting the network. The Google path is controlled via the Supabase
// invoke mock.
// ============================================================
describe('searchAddressUnified', () => {
  function mkSupabase(invokeImpl: (name: string, opts: { body?: unknown }) => Promise<{ data: unknown; error: { message: string } | null }>) {
    return {
      functions: { invoke: invokeImpl },
    };
  }

  function mockMapboxResponse(features: Array<{ name: string; lat: number; lng: number }>) {
    const body = {
      suggestions: features.map((f) => ({
        name: f.name,
        full_address: f.name,
        mapbox_id: `mb_${f.name}`,
        feature_type: 'poi',
      })),
    };
    const retrieveBody = {
      features: features.map((f) => ({
        properties: {
          name: f.name,
          full_address: f.name,
          mapbox_id: `mb_${f.name}`,
        },
        geometry: { coordinates: [f.lng, f.lat] },
      })),
    };
    const fetchStub = vi.fn(async (url: string) => {
      // Mapbox SearchBox uses 2 endpoints: /suggest then /retrieve. We
      // route on the URL substring so the same stub handles both.
      if (url.includes('/suggest')) {
        return new Response(JSON.stringify(body), { status: 200 });
      }
      return new Response(JSON.stringify(retrieveBody), { status: 200 });
    });
    globalThis.fetch = fetchStub as unknown as typeof fetch;
    return fetchStub;
  }

  let originalFetch: typeof fetch;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('returns Google results without calling Mapbox when Google has hits', async () => {
    const supabase = mkSupabase(async () => ({
      data: {
        data: [
          {
            address: 'Malecón 663',
            latitude: 23.1408,
            longitude: -82.3712,
            place_name: 'Hotel Boutique Malecon 663',
            matchedCategory: 'lodging',
          },
        ],
      },
      error: null,
    }));
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const out = await searchAddressUnified('hotel boutique', supabase);
    expect(out).toHaveLength(1);
    expect(out[0]!.source).toBe('google');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('falls back to Mapbox (re-tagged source=mapbox) when Google returns []', async () => {
    const supabase = mkSupabase(async () => ({
      data: { data: [] },
      error: null,
    }));
    mockMapboxResponse([{ name: 'Hotel X', lat: 23.0, lng: -82.0 }]);
    const out = await searchAddressUnified('hotel x', supabase);
    expect(out).toHaveLength(1);
    expect(out[0]!.source).toBe('mapbox');
    expect(out[0]!.place_name).toBe('Hotel X');
  });

  it('falls back to Mapbox when Google sends fallback hint (budget cap)', async () => {
    const supabase = mkSupabase(async () => ({
      data: { data: [], fallback: 'mapbox', reason: 'budget_cap' },
      error: null,
    }));
    mockMapboxResponse([{ name: 'Hotel Y', lat: 23.0, lng: -82.0 }]);
    const out = await searchAddressUnified('hotel y', supabase);
    expect(out).toHaveLength(1);
    expect(out[0]!.source).toBe('mapbox');
  });

  it('returns [] when both Google and Mapbox return nothing', async () => {
    const supabase = mkSupabase(async () => ({
      data: { data: [] },
      error: null,
    }));
    mockMapboxResponse([]);
    const out = await searchAddressUnified('xyzzy nonexistent', supabase);
    expect(out).toEqual([]);
  });

  it('skips Google entirely when supabase=null and goes straight to Mapbox', async () => {
    const fetchSpy = mockMapboxResponse([{ name: 'Hotel Z', lat: 23.0, lng: -82.0 }]);
    const out = await searchAddressUnified('hotel z', null);
    expect(out).toHaveLength(1);
    expect(out[0]!.source).toBe('mapbox');
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('forwards the sessionToken to searchAddressGoogle (EF body session_token)', async () => {
    const invokeSpy = vi.fn(async (_name: string, _opts: { body?: unknown }) => ({
      data: { data: [] },
      error: null,
    }));
    const supabase = mkSupabase(invokeSpy);
    mockMapboxResponse([]); // Mapbox empty so we don't care about its branch
    await searchAddressUnified('hotel', supabase, null, undefined, 10, 'tok-unified-456');
    expect(invokeSpy).toHaveBeenCalled();
    const [, opts] = invokeSpy.mock.calls[0]!;
    const body = (opts as { body: { session_token?: string } }).body;
    expect(body.session_token).toBe('tok-unified-456');
  });
});

describe('search RPC proximity (Bug 1a — never fall back to Havana center)', () => {
  const ORIG_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const ORIG_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  let originalFetch: typeof fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'anon.test';
    clearPoiCaches(); // searchPoisSupabase memoizes — isolate every test
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.env.EXPO_PUBLIC_SUPABASE_URL = ORIG_URL;
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = ORIG_KEY;
    vi.restoreAllMocks();
  });

  function stubRpc() {
    // Declared with the (url, init) parameters the RPC call passes, so bodyOf
    // below can read the request body off `mock.calls`.
    const spy = vi.fn(async (_url: unknown, _init: RequestInit) => new Response('[]', { status: 200 }));
    globalThis.fetch = spy as unknown as typeof fetch;
    return spy;
  }
  function bodyOf(spy: ReturnType<typeof stubRpc>) {
    const call = spy.mock.calls[0]!;
    return JSON.parse((call[1] as { body: string }).body) as { lat: number | null; lng: number | null };
  }

  it('searchPoisSupabase with null proximity sends null coords (not Havana 23.1136/-82.3666)', async () => {
    const spy = stubRpc();
    await searchPoisSupabase('parqueNullPoi', null, 6);
    const body = bodyOf(spy);
    expect(body.lat).toBeNull();
    expect(body.lng).toBeNull();
  });

  it('searchPoisSupabase takes the Plus code and the country out of our own addresses, and keeps every name (TG-105)', async () => {
    const rows = [
      { name: '212 Cafe', address: '4JQJ+8WQ, Calle Concordia, esquina, Escobar, La Habana, Cuba', municipality: 'Centro Habana', province: 'La Habana' },
      { name: '1830', address: '4JQW+48 Havana, Cuba', municipality: 'La Habana Vieja', province: 'La Habana' },
      { name: '508 San José', address: null, municipality: null, province: null },
    ];
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(rows.map((r) => ({ ...r, latitude: 20.35, longitude: -74.5 }))), { status: 200 })) as unknown as typeof fetch;
    const out = await searchPoisSupabase('parqueTg105', null, 6);
    expect(out.map((r) => [r.place_name, r.address, r.full_address, r.addressNeedsStreet ?? false])).toEqual([
      ['212 Cafe', 'Calle Concordia, esquina, Escobar, La Habana, Centro Habana, La Habana', 'Calle Concordia, esquina, Escobar, La Habana, Centro Habana, La Habana', false],
      ['1830', 'Cerca de Havana, La Habana Vieja, La Habana', 'Cerca de Havana, La Habana Vieja, La Habana', true],
      ['508 San José', '508 San José', '', false],
    ]);
  });

  it('searchPoisSupabase forwards an explicit non-Havana proximity unchanged', async () => {
    const spy = stubRpc();
    await searchPoisSupabase('parqueHolguin', { latitude: 20.8872, longitude: -76.2631 }, 6);
    const body = bodyOf(spy);
    expect(body.lat).toBeCloseTo(20.8872, 4);
    expect(body.lng).toBeCloseTo(-76.2631, 4);
  });

  it('searchStreetsSupabase with null proximity sends null coords (not Havana)', async () => {
    const spy = stubRpc();
    await searchStreetsSupabase('ReinaNull', null, 8);
    const body = bodyOf(spy);
    expect(body.lat).toBeNull();
    expect(body.lng).toBeNull();
  });

  it('regression: explicit Havana proximity still sends Havana coords', async () => {
    const spy = stubRpc();
    await searchPoisSupabase('parqueHavana', { latitude: 23.1136, longitude: -82.3666 }, 6);
    const body = bodyOf(spy);
    expect(body.lat).toBeCloseTo(23.1136, 4);
    expect(body.lng).toBeCloseTo(-82.3666, 4);
  });
});

describe('composeStructuredAddress (Bug 2 — layered reverse-geocode)', () => {
  it('keeps explicit street types distinct (TG-88)', () => {
    for (const type of ['Avenida', 'Calzada', 'Paseo', 'Carretera', 'Callejón', 'Autopista', 'Boulevard', 'Camino', 'Sendero', 'Pasaje']) {
      const result = composeStructuredAddress({
        cross: { mainStreet: 'Calle 1', crossStreets: [`${type} 1`, 'Calle 3'] },
        metadata: null, nearestStreet: null, poi: null,
      });
      expect(result?.street).toBe(`Calle 1 e/ ${type} 1 y Calle 3`);
    }
  });

  it.each([
    ['Avenida de los Presidentes (Calle G)', 'Avenida de los Presidentes'],
    ['Avenida de los Presidentes', 'Avenida de los Presidentes'],
  ])('deduplicates %s and %s without claiming an exact pin', (...crossStreets) => {
    const result = composeStructuredAddress({
      cross: { mainStreet: 'Línea', crossStreets },
      metadata: null, nearestStreet: null, poi: null,
    });
    expect(result?.street).toBe('Línea y ' + crossStreets[0]);
    expect(result?.source).toBe('nearest_street');
    expect(pinConfidence(result?.source)).toBe('near');
  });

  it.each([
    ['1', ['Calle 1', 'Calle 3'], '1 y Calle 3'],
    ['Calle 12', ['12', 'Calle 14'], 'Calle 12 y Calle 14'],
    ['Avenida de los Presidentes (Calle G)', ['Calle G', 'Línea'], 'Avenida de los Presidentes (Calle G) y Línea'],
    ['Línea', ['Calle G', 'Avenida de los Presidentes (Calle G)'], 'Línea y Calle G'],
    ['Línea', ['Línea', 'Calle Línea'], 'Línea'],
  ] as const)('removes repeated segments of %s', (mainStreet, crossStreets, street) => {
    const result = composeStructuredAddress({
      cross: { mainStreet, crossStreets: [...crossStreets] },
      metadata: null, nearestStreet: null, poi: null,
    });
    expect(result?.street).toBe(street);
    expect(pinConfidence(result?.source)).toBe('near');
  });

  const META = (over: Partial<{ road: string; municipality: string; province: string; poiName: string }> = {}) =>
    ({ road: '', municipality: '', province: '', poiName: '', ...over });

  it('layer 1: cross-streets win and prefer the Mapbox municipality over the corrupt Supabase one', () => {
    const s = composeStructuredAddress({
      cross: { mainStreet: 'Belascoaín', crossStreets: ['San Lázaro', 'San Rafael'], municipality: 'Cojimar', province: 'La Habana' },
      metadata: META({ municipality: 'Centro Habana', province: 'La Habana' }),
      nearestStreet: null,
      poi: null,
    });
    expect(s).not.toBeNull();
    expect(s!.source).toBe('cross_streets');
    expect(s!.street).toBe('Belascoaín e/ San Lázaro y San Rafael');
    expect(s!.municipality).toBe('Centro Habana'); // NOT the corrupt Supabase 'Cojimar'
  });

  it('includes the POI as poiName only when within the threshold', () => {
    const base = { cross: { mainStreet: 'Brasil', crossStreets: ['San José', 'Dragones'] }, metadata: META(), nearestStreet: null };
    const near = composeStructuredAddress({ ...base, poi: { name: 'Capitolio', distance_m: 12 } });
    expect(near!.poiName).toBe('Capitolio');
    const far = composeStructuredAddress({ ...base, poi: { name: 'Capitolio', distance_m: POI_INCLUSION_THRESHOLD_M + 5 } });
    expect(far!.poiName).toBeUndefined();
  });

  it('layer 3: falls to the nearest single street when no cross-streets / road', () => {
    const s = composeStructuredAddress({
      cross: null,
      metadata: META({ municipality: 'Camajuaní', province: 'Villa Clara' }),
      nearestStreet: { mainStreet: 'Calle Martí', municipality: 'Camajuaní', province: 'Villa Clara' },
      poi: null,
    });
    expect(s!.source).toBe('nearest_street');
    expect(s!.street).toBe('Calle Martí');
  });

  it('layer 4: locality-only when only municipality / province are known', () => {
    const s = composeStructuredAddress({
      cross: null,
      metadata: META({ municipality: 'Camajuaní', province: 'Villa Clara' }),
      nearestStreet: null, poi: null,
    });
    expect(s!.source).toBe('locality');
    expect(s!.street).toBe('');
    expect(s!.municipality).toBe('Camajuaní');
  });

  it('layer 5: POI-only when nothing else and a close POI exists', () => {
    const s = composeStructuredAddress({
      cross: null, metadata: META(), nearestStreet: null,
      poi: { name: 'Farmacia 23', distance_m: 6 },
    });
    expect(s!.source).toBe('poi_only');
    expect(s!.poiName).toBe('Farmacia 23');
    expect(s!.street).toBe('');
  });

  it('returns null when there is no signal at all (screen keeps lat,lng)', () => {
    expect(composeStructuredAddress({ cross: null, metadata: META(), nearestStreet: null, poi: null })).toBeNull();
  });
});

describe('joinStructured (Bug 2 — preserves the legacy comma string for existing callers)', () => {
  it('orders POI, street, municipality, province', () => {
    const s: StructuredAddress = { poiName: 'Capitolio', street: 'Brasil e/ San José y Dragones', municipality: 'La Habana Vieja', province: 'La Habana', source: 'cross_streets' };
    expect(joinStructured(s)).toBe('Capitolio, Brasil e/ San José y Dragones, La Habana Vieja, La Habana');
  });

  it('does not repeat a POI name already present inside the street part', () => {
    const s: StructuredAddress = { poiName: 'Hotel X', street: 'Hotel X', municipality: 'La Habana', source: 'poi_only' };
    expect(joinStructured(s)).toBe('Hotel X, La Habana');
  });

  it('locality-only joins without a leading comma', () => {
    const s: StructuredAddress = { street: '', municipality: 'Camajuaní', province: 'Villa Clara', source: 'locality' };
    expect(joinStructured(s)).toBe('Camajuaní, Villa Clara');
  });
});

describe('isPlaceholderAddress', () => {
  // MIRROR of the SQL _ride_address_is_placeholder() (migration 00546). If a
  // string is added on one side and not the other, a placeholder reaches the
  // driver's offer card again. Keep both lists in sync.
  const PLACEHOLDERS = [
    'Detectando dirección...',
    'Detecting address...',
    'Detectando endereço...',
    'Ubicación seleccionada en el mapa',
    'Origen',
    'Destino',
    'Mi ubicación',
  ];

  // The app in English said "Finding your address..." and this list still had the old words: the text
  // counted as an address, and went out with the ride (TG-355).
  it.each(['es', 'en', 'pt'].flatMap((language) => ['rider', 'web'].map((file) => [language, file])))(
    'knows what the screens say while they look for the address (%s, %s)', (language, file) => {
      const { home, book } = JSON.parse(readFileSync(join(__dirname, `../../../i18n/src/locales/${language}/${file}.json`), 'utf8'));
      const words = home?.detecting_address ?? book?.detecting_address;
      expect(words).toBeTruthy();
      expect(isPlaceholderAddress(words)).toBe(true);
    });

  it.each(PLACEHOLDERS)('treats %j as a placeholder', (s) => {
    expect(isPlaceholderAddress(s)).toBe(true);
  });

  it('treats empty, whitespace and nullish as placeholders', () => {
    expect(isPlaceholderAddress('')).toBe(true);
    expect(isPlaceholderAddress('   ')).toBe(true);
    expect(isPlaceholderAddress(null)).toBe(true);
    expect(isPlaceholderAddress(undefined)).toBe(true);
  });

  it('treats a raw "lat, lng" pair as a placeholder', () => {
    // The exact shape that reached prod on ride cd09ba9f.
    expect(isPlaceholderAddress('23.12638, -82.35472')).toBe(true);
    expect(isPlaceholderAddress('  23.12638,-82.35472  ')).toBe(true);
  });

  it('accepts real Cuban addresses', () => {
    expect(isPlaceholderAddress('Callejón de los Protestantes e/ San Antonio Chiquito')).toBe(false);
    expect(isPlaceholderAddress('Belascoaín (Padre Varela) e/ Manglar, Centro Habana, La Habana')).toBe(false);
    // A street literally named "Destino" would be a false positive, but the
    // exact-match check keeps anything longer safe.
    expect(isPlaceholderAddress('Destino Final e/ 5ta y 7ma')).toBe(false);
  });
});

describe('quantizeCell — POI cache resolution (Cohiba bug)', () => {
  // 50 m cells let a pin inherit ANOTHER pin's POI *with its stale distance*:
  // "Cohiba Atmosphere at 5 m" cached at one corner of the cell passed the
  // 20 m display gate for a pin 45 m away on the same building. ~11 m cells
  // bound that stale-distance error below the display threshold.
  it('does not share a cell across ~30 m', () => {
    const a = quantizeCell(23.13777, -82.35795);
    const b = quantizeCell(23.13804, -82.35795);
    expect(a).not.toBe(b);
  });

  it('still shares a cell for pin wiggles (~3 m)', () => {
    const a = quantizeCell(23.13777, -82.35795);
    const b = quantizeCell(23.137796, -82.35795);
    expect(a).toBe(b);
  });
});

describe('nominatimPoiName — the fallback POI is distance-gated too', () => {
  const q = { lat: 23.13777, lng: -82.35795 };

  it('keeps a name whose element sits at the pin', () => {
    expect(nominatimPoiName({ name: 'Gran Teatro', lat: '23.13780', lon: '-82.35795' }, q.lat, q.lng)).toBe('Gran Teatro');
  });

  it('drops a famous name from down the block', () => {
    // ~45 m away — the "most famous place nearby" hijack the user reported.
    expect(nominatimPoiName({ name: 'Cohiba Atmosphere', lat: '23.13817', lon: '-82.35772' }, q.lat, q.lng)).toBe('');
  });

  it('falls through name → amenity → building → tourism → leisure', () => {
    expect(nominatimPoiName({ address: { amenity: 'Farmacia Taquechel' }, lat: '23.13778', lon: '-82.35794' }, q.lat, q.lng)).toBe('Farmacia Taquechel');
  });

  it('drops a name it cannot place', () => {
    expect(nominatimPoiName({ name: 'Fantasma' }, q.lat, q.lng)).toBe('');
  });
});

describe('parseCornerQuery — Cuban corner form "X y Y" / "X esq. Y"', () => {
  it('parses a numbered-grid corner as strong', () => {
    expect(parseCornerQuery('23 y 12')).toEqual({ main: '23', cross1: '12', strength: 'strong' });
  });

  it('parses an ordinal avenue corner as strong', () => {
    expect(parseCornerQuery('5ta y 42')).toEqual({ main: '5ta', cross1: '42', strength: 'strong' });
  });

  it('accepts "esq. a" with a single-letter cross street', () => {
    expect(parseCornerQuery('Línea esq. a G')).toEqual({ main: 'Línea', cross1: 'G', strength: 'strong' });
  });

  it('accepts the long "esquina" separator', () => {
    expect(parseCornerQuery('23 esquina 12')).toEqual({ main: '23', cross1: '12', strength: 'strong' });
  });

  it('parses a named-street corner as weak (server decides)', () => {
    expect(parseCornerQuery('Infanta y San Lázaro')).toEqual({ main: 'Infanta', cross1: 'San Lázaro', strength: 'weak' });
  });

  it('rejects business names joined by "y"', () => {
    expect(parseCornerQuery('Pan y Canela')).toBeNull();
    expect(parseCornerQuery('Tacos y Más')).toBeNull();
    expect(parseCornerQuery('Restaurante Sol y Mar')).toBeNull();
  });

  it('rejects lodging, institution and venue names joined by "y" (prod sweep 2026-09-06)', () => {
    expect(parseCornerQuery('Hostal Tito y Vicky')).toBeNull();
    expect(parseCornerQuery('Casa Mayra y Enrique')).toBeNull();
    expect(parseCornerQuery('Villa Yudy y Emilio')).toBeNull();
    expect(parseCornerQuery('Banco de Crédito y Comercio')).toBeNull();
    expect(parseCornerQuery('Facultad de Artes y Letras')).toBeNull();
    expect(parseCornerQuery('Policlinico Lidia y Clodomira')).toBeNull();
    expect(parseCornerQuery('Cine 23 y 12')).toBeNull();
    // a bare corner that merely CONTAINS such a word still parses
    expect(parseCornerQuery('Calle Hospital y Enramadas')).toEqual({ main: 'Calle Hospital', cross1: 'Enramadas', strength: 'strong' });
  });

  it('rejects more than one separator', () => {
    expect(parseCornerQuery('23 y 12 y 14')).toBeNull();
  });

  it('defers block-form addresses to parseCubanAddress', () => {
    expect(parseCornerQuery('Reina entre Campanario y Lealtad')).toBeNull();
    expect(parseCornerQuery('Calle 23 e/ L y M')).toBeNull();
  });

  it('rejects queries with commas or empty sides', () => {
    expect(parseCornerQuery('Hospital Calixto García, Vedado')).toBeNull();
    expect(parseCornerQuery('23 y ')).toBeNull();
    expect(parseCornerQuery(' y 12')).toBeNull();
  });
});

describe('bareStreetName — a street with no corner is an unfinished address', () => {
  it('returns the street name when the address is a plain street', () => {
    // 78 % of real destinations are a corner. A row that names only a street
    // is the rider halfway there, not an answer.
    expect(bareStreetName('Calle 23, Vedado, La Habana')).toBe('Calle 23');
    expect(bareStreetName('Infanta')).toBe('Infanta');
    expect(bareStreetName('  Línea  , Vedado')).toBe('Línea');
  });

  it('returns null when the address already carries a corner', () => {
    // These commit as they always did — there is nothing left to ask.
    expect(bareStreetName('Calle 23 e/ L y K, Vedado')).toBeNull();
    expect(bareStreetName('Castillo entre Fernandina y Pila')).toBeNull();
    expect(bareStreetName('Calle 23 e/ L')).toBeNull();
    expect(bareStreetName('23 y 12')).toBeNull();
    expect(bareStreetName('Línea esq. a G')).toBeNull();
  });

  it('returns null when there is no usable street name', () => {
    expect(bareStreetName('')).toBeNull();
    expect(bareStreetName('   ')).toBeNull();
    expect(bareStreetName(', Vedado')).toBeNull();
  });
});

// TG-106: a road route shorter than the straight line through its points is
// lifted to that line, never further (zone review of #1462).
describe('plausibleRoute', () => {
  const A = { latitude: 23.1401, longitude: -82.3801 };
  const B = { latitude: 23.1851, longitude: -82.3801 }; // ~5 km north of A
  const line = haversineDistance(A, B);

  it('keeps a route that is not shorter than the line by more than the tolerance', () => {
    const route = { distance_m: line - ROUTE_SNAP_TOLERANCE_M + 1, duration_s: 600 };
    expect(plausibleRoute(route, [A, B])).toEqual({ ...route, lifted: false });
  });

  it('lifts a ~0 m answer to the straight line, with a duration for that distance', () => {
    const out = plausibleRoute({ distance_m: 3, duration_s: 1 }, [A, B]);
    expect(out.lifted).toBe(true);
    expect(out.distance_m).toBeCloseTo(line, 6);
    expect(out.duration_s).toBe(estimateDuration(line, 'auto_standard'));
  });

  it('moves the distance by at most the tolerance when it crosses it', () => {
    const kept = plausibleRoute({ distance_m: line - ROUTE_SNAP_TOLERANCE_M, duration_s: 600 }, [A, B]);
    const lifted = plausibleRoute({ distance_m: line - ROUTE_SNAP_TOLERANCE_M - 1, duration_s: 600 }, [A, B]);
    expect(kept.lifted).toBe(false);
    expect(lifted.lifted).toBe(true);
    expect(lifted.distance_m - kept.distance_m).toBeLessThanOrEqual(ROUTE_SNAP_TOLERANCE_M);
  });

  it('never shortens the duration the router gave', () => {
    const out = plausibleRoute({ distance_m: 3, duration_s: 99_999 }, [A, B]);
    expect(out.duration_s).toBe(99_999);
  });

  it('measures the line through every stop', () => {
    const stop = { latitude: 23.1626, longitude: -82.3501 };
    const legs = haversineDistance(A, stop) + haversineDistance(stop, B);
    const out = plausibleRoute({ distance_m: line, duration_s: 600 }, [A, stop, B]);
    expect(out.lifted).toBe(true);
    expect(out.distance_m).toBeCloseTo(legs, 6);
  });

  it('leaves the route alone when a point is not a usable position', () => {
    const route = { distance_m: 3, duration_s: 1 };
    expect(plausibleRoute(route, [{ latitude: 0, longitude: 0 }, B])).toEqual({ ...route, lifted: false });
    expect(plausibleRoute(route, [A, { latitude: Number.NaN, longitude: -82.38 }])).toEqual({ ...route, lifted: false });
  });
});
