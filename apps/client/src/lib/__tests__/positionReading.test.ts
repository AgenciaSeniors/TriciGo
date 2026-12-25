import { describe, expect, it } from 'vitest';
import { newerReading, pickupNeedsConfirmation, PICKUP_NEAR_M, positionReading, POSITION_RECENT_MS, type PositionReading } from '../positionReading';

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60_000;
const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const north = (meters: number) => ({ ...CAPITOLIO, latitude: CAPITOLIO.latitude + meters / 111_195 });
const fix = (timestamp: number, coords = CAPITOLIO) => ({ coords, timestamp });
const at = (measuredAt: number, coords = CAPITOLIO): PositionReading => ({ ...coords, measuredAt });

describe('positionReading', () => {
  it('a cached fix keeps the time it was measured', () => {
    expect(positionReading(fix(NOW - HOUR), NOW)).toEqual(at(NOW - HOUR));
  });

  it('a cached fix dated in the future says nothing about its age', () => {
    expect(positionReading(fix(NOW + HOUR), NOW)).toBeNull();
    // A few seconds are two clocks that do not match.
    expect(positionReading(fix(NOW + 2_000), NOW)).toEqual(at(NOW));
  });

  it('a fix just asked for keeps its time, or takes the moment of the question when its clock is another', () => {
    const askedAt = NOW - 4_000;
    expect(positionReading(fix(NOW - 1_000), NOW, askedAt)).toEqual(at(NOW - 1_000));
    expect(positionReading(fix(NOW - HOUR), NOW, askedAt)).toEqual(at(askedAt));
    expect(positionReading(fix(NOW + HOUR), NOW, askedAt)).toEqual(at(askedAt));
  });

  it('one that can be off by more than what it is compared with says nothing', () => {
    const within = (accuracy: number | null) => ({ coords: { ...CAPITOLIO, accuracy }, timestamp: NOW });
    expect(positionReading(within(PICKUP_NEAR_M), NOW)).toEqual(at(NOW));
    expect(positionReading(within(null), NOW)).toEqual(at(NOW));
    // The phone gives only its approximate location: the same point, also after walking away.
    expect(positionReading(within(2_000), NOW)).toBeNull();
    expect(positionReading(within(2_000), NOW, NOW)).toBeNull();
  });

  it('a point that is not a number is not a position', () => {
    expect(positionReading(fix(NOW, { latitude: NaN, longitude: -82 }), NOW)).toBeNull();
    expect(positionReading(fix(NOW, { latitude: 23, longitude: NaN }), NOW, NOW)).toBeNull();
  });
});

describe('newerReading', () => {
  it('goes by when each was measured, in whatever order they arrive', () => {
    const older = at(NOW - 60_000);
    const newer = at(NOW, north(500));
    expect(newerReading(older, newer, NOW)).toBe(newer);
    expect(newerReading(newer, older, NOW)).toBe(newer);
    expect(newerReading(null, older, NOW)).toBe(older);
    expect(newerReading(older, null, NOW)).toBe(older);
  });

  it('after the clock of the phone is moved back, the stored one does not hold back the new ones', () => {
    const beforeTheChange = at(NOW + HOUR);
    const next = at(NOW);
    expect(newerReading(beforeTheChange, next, NOW)).toBe(next);
  });
});

describe('pickupNeedsConfirmation', () => {
  const automatic = { location: CAPITOLIO, automatic: true as const };

  it('never asks about a pickup the rider chose', () => {
    expect(pickupNeedsConfirmation({ location: CAPITOLIO }, null, NOW)).toBe(false);
    expect(pickupNeedsConfirmation({ location: CAPITOLIO }, at(NOW, north(5_000)), NOW)).toBe(false);
    expect(pickupNeedsConfirmation(null, null, NOW)).toBe(false);
  });

  it('asks when nothing recent says where the phone is', () => {
    expect(pickupNeedsConfirmation(automatic, null, NOW)).toBe(true);
    expect(pickupNeedsConfirmation(automatic, at(NOW - POSITION_RECENT_MS), NOW)).toBe(false);
    expect(pickupNeedsConfirmation(automatic, at(NOW - POSITION_RECENT_MS - 1), NOW)).toBe(true);
    // A clock moved back an hour: the reading is not from the last two minutes.
    expect(pickupNeedsConfirmation(automatic, at(NOW + HOUR), NOW)).toBe(true);
  });

  it('asks when the phone is somewhere else', () => {
    expect(pickupNeedsConfirmation(automatic, at(NOW, north(PICKUP_NEAR_M - 2)), NOW)).toBe(false);
    expect(pickupNeedsConfirmation(automatic, at(NOW, north(PICKUP_NEAR_M + 2)), NOW)).toBe(true);
  });
});
