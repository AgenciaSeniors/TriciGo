import { describe, expect, it } from 'vitest';
import { roundLikeServer } from '../serverRounding';

describe('roundLikeServer', () => {
  it('rounds half away from zero on the decimal value, like Postgres numeric ROUND', () => {
    expect(100 * 0.145).toBeLessThan(14.5); // the double sits a hair under the half
    expect(roundLikeServer(100 * 0.145)).toBe(15);
    expect(roundLikeServer(292.5)).toBe(293);
    expect(roundLikeServer(292.49)).toBe(292);
    expect(roundLikeServer(0)).toBe(0);
  });
});
