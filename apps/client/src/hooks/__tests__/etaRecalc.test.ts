import { describe, expect, it } from 'vitest';
import { etaNeedsRecalc } from '../etaRecalc';

// QA R6-04: when the ride passed to in_progress with the driver still at the
// pickup, the "less than 50 m moved" guard kept the pickup ETA (~1 min) for a
// 4.7 km trip.
describe('etaNeedsRecalc', () => {
  const base = {
    now: 100_000,
    lastCalcAt: 90_000,
    throttleMs: 30_000,
    movedM: 0,
    minMoveM: 50,
    targetKey: 'dropoff:23.14,-82.38',
    lastTargetKey: 'dropoff:23.14,-82.38',
  };

  it('a new destination recalculates even if the driver did not move or the last calc was recent', () => {
    expect(etaNeedsRecalc({ ...base, lastTargetKey: 'pickup:23.13,-82.35' })).toBe(true);
  });

  it('the first calculation always runs', () => {
    expect(etaNeedsRecalc({ ...base, lastCalcAt: 0, lastTargetKey: null, movedM: null })).toBe(true);
  });

  it('same destination: throttled within the interval', () => {
    expect(etaNeedsRecalc({ ...base, movedM: 500 })).toBe(false);
  });

  it('same destination: after the interval, only if the driver moved enough', () => {
    expect(etaNeedsRecalc({ ...base, now: 200_000, movedM: 10 })).toBe(false);
    expect(etaNeedsRecalc({ ...base, now: 200_000, movedM: 80 })).toBe(true);
  });
});
