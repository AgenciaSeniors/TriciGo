// TG-108: the banner's distances follow the driver inside a step.
import { describe, expect, it } from 'vitest';
import { routeProgress } from '../navProgress';

const steps = [
  { distance_m: 471, duration_s: 120 }, // depart
  { distance_m: 300, duration_s: 60 },  // turn
  { distance_m: 0, duration_s: 0 },     // arrive
];
const along = [0, 471, 771];

describe('routeProgress', () => {
  it('measures what is left from where the driver is, not from the start of the step', () => {
    const start = routeProgress(steps, along, 0, 0);
    const later = routeProgress(steps, along, 0, 200);
    expect(start).toEqual({ remainingDistanceM: 771, remainingDurationS: 180, toNextManeuverM: 471 });
    expect(later.remainingDistanceM).toBe(571);
    expect(later.toNextManeuverM).toBe(271);
    expect(later.remainingDurationS).toBe(Math.round(180 * 571 / 771));
  });

  it('adds up the steps left before the driver is placed on the route', () => {
    expect(routeProgress(steps, along, 1, null)).toEqual({ remainingDistanceM: 300, remainingDurationS: 60, toNextManeuverM: 300 });
  });

  it('never goes below zero past the end', () => {
    expect(routeProgress(steps, along, 2, 900).remainingDistanceM).toBe(0);
  });
});
