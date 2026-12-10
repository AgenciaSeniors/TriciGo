import { describe, expect, it } from 'vitest';
import { walletCoversFare } from '../walletCoverage';

describe('walletCoversFare (TG-81)', () => {
  it('a balance of 0 does not cover a TriciCoin ride', () => {
    expect(walletCoversFare(0, 1842)).toBe(false);
  });

  it('keeps the 20 % margin the request check always used', () => {
    expect(walletCoversFare(1999, 1701)).toBe(false); // 1701 × 1.2 = 2041.2
    expect(walletCoversFare(2042, 1701)).toBe(true);
  });

  it('a ride with no price yet is not flagged', () => {
    expect(walletCoversFare(0, 0)).toBe(true);
    expect(walletCoversFare(0, Number.NaN)).toBe(true);
  });

  it('an unreadable balance never counts as enough', () => {
    expect(walletCoversFare(Number.NaN, 1250)).toBe(false);
  });
});
