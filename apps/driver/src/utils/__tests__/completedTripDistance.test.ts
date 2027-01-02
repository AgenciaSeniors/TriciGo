import { describe, expect, it } from 'vitest';
import { completedTripDistance } from '../completedTripDistance';

describe('completedTripDistance (TG-96)', () => {
  it('reads the measured distance', () => {
    expect(completedTripDistance(3100, 2500)).toEqual({ km: '3.1', estimated: false });
  });

  it('falls back to the estimate, marked as one, when nothing was measured', () => {
    for (const measured of [0, null, undefined, NaN, 49]) {
      expect(completedTripDistance(measured, 2500)).toEqual({ km: '2.5', estimated: true });
    }
  });

  it('gives nothing rather than 0.0 km', () => {
    expect(completedTripDistance(0, 0)).toBeNull();
    expect(completedTripDistance(null, undefined)).toBeNull();
    expect(completedTripDistance(30, 40)).toBeNull();
  });
});
