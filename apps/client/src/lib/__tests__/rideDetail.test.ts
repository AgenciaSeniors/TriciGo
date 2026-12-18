import { describe, expect, it } from 'vitest';
import { durationMinutes, rideDetailDuration } from '../rideDetail';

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
