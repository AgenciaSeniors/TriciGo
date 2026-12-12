import { describe, expect, it } from 'vitest';
import { buildRideDetailRoute, durationMinutes, isDrawablePoint, rideDetailDuration } from '../rideDetail';

const PICKUP = { latitude: 23.1352, longitude: -82.3597 };
const DROPOFF = { latitude: 23.1418, longitude: -82.3806 };
const APPROACH = { latitude: 23.085, longitude: -82.65 };
const MIDWAY = { latitude: 23.138, longitude: -82.37 };

describe('buildRideDetailRoute (TG-82)', () => {
  it('cuts the drive to the pickup and frames the trip with both pins', () => {
    const route = buildRideDetailRoute(PICKUP, DROPOFF, [APPROACH, PICKUP, MIDWAY, DROPOFF]);
    expect(route).toEqual([PICKUP, PICKUP, MIDWAY, DROPOFF, DROPOFF]);
  });

  it('drops undefined, NaN and 0,0 points instead of passing them to Mapbox', () => {
    const route = buildRideDetailRoute(PICKUP, DROPOFF, [
      { latitude: undefined, longitude: undefined },
      { latitude: Number.NaN, longitude: -82.36 },
      { latitude: 0, longitude: 0 },
      null,
      MIDWAY,
    ]);
    expect(route).toEqual([PICKUP, MIDWAY, DROPOFF]);
    for (const p of route!) {
      expect(Number.isFinite(p.latitude) && Number.isFinite(p.longitude)).toBe(true);
    }
  });

  it('returns null without a usable trail, so the map fits the two pins', () => {
    expect(buildRideDetailRoute(PICKUP, DROPOFF, [])).toBeNull();
    expect(buildRideDetailRoute(PICKUP, DROPOFF, null)).toBeNull();
    // The old bug: every point had undefined coordinates.
    expect(buildRideDetailRoute(PICKUP, DROPOFF, [{}, {}, {}])).toBeNull();
  });

  it('keeps the whole trail when it never passes near the pins', () => {
    const far1 = { latitude: 23.11, longitude: -82.4 };
    const far2 = { latitude: 23.12, longitude: -82.41 };
    expect(buildRideDetailRoute(PICKUP, DROPOFF, [far1, far2])).toEqual([PICKUP, far1, far2, DROPOFF]);
  });

  it('leaves out a missing pickup (0,0 from getRideWithDriver)', () => {
    expect(buildRideDetailRoute({ latitude: 0, longitude: 0 }, DROPOFF, [MIDWAY])).toEqual([MIDWAY, DROPOFF]);
  });
});

describe('isDrawablePoint', () => {
  it('accepts a real point and rejects the rest', () => {
    expect(isDrawablePoint(PICKUP)).toBe(true);
    expect(isDrawablePoint({ latitude: 91, longitude: 0 })).toBe(false);
    expect(isDrawablePoint(undefined)).toBe(false);
  });
});

describe('rideDetailDuration (TG-82)', () => {
  const base = { estimated_duration_s: 1920, pickup_at: '2026-12-06T14:40:00Z', completed_at: '2026-12-06T14:55:00Z' };

  it('a completed ride shows the duration the server measured', () => {
    expect(rideDetailDuration({ ...base, status: 'completed', actual_duration_s: 889 })).toEqual({ seconds: 889, actual: true });
  });

  it('when the server could not measure it, shows the estimate as an estimate, never as the real time', () => {
    // One source (00744): the app does not work it out again from pickup_at and completed_at.
    expect(rideDetailDuration({ ...base, status: 'completed', actual_duration_s: null })).toEqual({ seconds: 1920, actual: false });
    expect(rideDetailDuration({ ...base, status: 'completed' })).toEqual({ seconds: 1920, actual: false });
  });

  it('falls back to the estimate for a ride that is not completed', () => {
    expect(rideDetailDuration({ ...base, status: 'canceled', actual_duration_s: 889 })).toEqual({ seconds: 1920, actual: false });
    expect(rideDetailDuration({ status: 'completed', estimated_duration_s: 0 })).toBeNull();
  });

  it('rounds to whole minutes, never 0', () => {
    expect(durationMinutes(900)).toBe(15);
    expect(durationMinutes(20)).toBe(1);
  });
});
