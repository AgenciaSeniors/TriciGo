// TG-108: one distance per step, with its label, and nothing about arriving on a missing or old fix.
import { describe, expect, it } from 'vitest';
import {
  formatLegDuration,
  gpsState,
  GPS_STALE_MS,
  legLine,
  legTargetFor,
  navTargetFor,
  readLeg,
} from '../tripLeg';
import { useLocationStore } from '@/stores/location.store';

const PICKUP = { latitude: 23.1352, longitude: -82.3597 };
const DROPOFF = { latitude: 23.1436, longitude: -82.3815 };
// ~80 m north of the pickup.
const NEAR_PICKUP = { latitude: 23.13592, longitude: -82.3597 };
const NOW = 1_800_000_000_000;

// Echo the default text with its params filled in, like i18next.
const t = (_key: string, opts?: Record<string, unknown>) =>
  String(opts?.defaultValue ?? '').replace(/\{\{(\w+)\}\}/g, (_, k) => String(opts?.[k] ?? ''));

describe('legTargetFor / navTargetFor', () => {
  it('goes to the pickup before it, to the destination during the trip, nowhere after an arrival', () => {
    expect(legTargetFor('accepted')).toBe('pickup');
    expect(legTargetFor('driver_en_route')).toBe('pickup');
    expect(legTargetFor('arrived_at_pickup')).toBeNull();
    expect(legTargetFor('in_progress')).toBe('dropoff');
    expect(legTargetFor('arrived_at_destination')).toBeNull();
  });

  it('lets the navigation guide to the destination from the pickup, never at the destination', () => {
    expect(navTargetFor('arrived_at_pickup')).toBe('dropoff');
    expect(navTargetFor('in_progress')).toBe('dropoff');
    expect(navTargetFor('arrived_at_destination')).toBeNull();
  });
});

describe('gpsState', () => {
  it('is missing with no position and stale past two minutes', () => {
    expect(gpsState(null, NOW, NOW)).toBe('missing');
    expect(gpsState(PICKUP, NOW - 10_000, NOW)).toBe('ok');
    expect(gpsState(PICKUP, NOW - GPS_STALE_MS - 1, NOW)).toBe('stale');
  });

  it("counts a position from the OS cache (up to an hour old) as stale, and a new fix as fresh", () => {
    useLocationStore.getState().setLocation(PICKUP.latitude, PICKUP.longitude, null, true);
    expect(gpsState(PICKUP, useLocationStore.getState().fixAt, Date.now())).toBe('stale');
    useLocationStore.getState().setLocation(PICKUP.latitude, PICKUP.longitude, null);
    expect(gpsState(PICKUP, useLocationStore.getState().fixAt, Date.now())).toBe('ok');
  });
});

describe('readLeg', () => {
  it('uses the straight line, said as such, when the navigation does not guide to this target', () => {
    const leg = readLeg({
      status: 'driver_en_route', pickup: PICKUP, dropoff: DROPOFF, driver: NEAR_PICKUP, fixAt: NOW, nowMs: NOW,
      nav: { isNavigating: true, destination: DROPOFF, remainingDistanceM: 3400, remainingDurationS: 600 },
    });
    expect(leg.basis).toBe('straight');
    expect(Math.round(leg.distanceM!)).toBe(80);
    expect(leg.near).toBe(true);
    expect(legLine(leg, t)).toBe('80 m en línea recta');
  });

  it("uses the navigation's road distance when it guides to this target", () => {
    const leg = readLeg({
      status: 'in_progress', pickup: PICKUP, dropoff: DROPOFF, driver: PICKUP, fixAt: NOW, nowMs: NOW,
      nav: { isNavigating: true, destination: { ...DROPOFF }, remainingDistanceM: 3361, remainingDurationS: 610 },
    });
    expect(leg.basis).toBe('road');
    expect(leg.far).toBe(true);
    expect(legLine(leg, t)).toBe('3.4 km por calle · 11 min');
  });

  it('says nothing about the distance or being near with an old fix', () => {
    const leg = readLeg({
      status: 'driver_en_route', pickup: PICKUP, dropoff: DROPOFF, driver: NEAR_PICKUP,
      fixAt: NOW - 3 * 60_000, nowMs: NOW,
    });
    expect(leg).toMatchObject({ gps: 'stale', distanceM: null, near: false, far: false });
    expect(legLine(leg, t)).toBe('Sin GPS reciente: no sabemos a qué distancia estás');
  });

  it('has no line after an arrival', () => {
    const leg = readLeg({ status: 'arrived_at_pickup', pickup: PICKUP, dropoff: DROPOFF, driver: PICKUP, fixAt: NOW, nowMs: NOW });
    expect(leg.target).toBeNull();
    expect(legLine(leg, t)).toBeNull();
  });
});

describe('formatLegDuration', () => {
  it('never says 0 min while there is distance left', () => {
    expect(formatLegDuration(0)).toBe('1 min');
    expect(formatLegDuration(20)).toBe('1 min');
    expect(formatLegDuration(61)).toBe('2 min');
    expect(formatLegDuration(3600 + 300)).toBe('1 h 5 min');
  });
});
