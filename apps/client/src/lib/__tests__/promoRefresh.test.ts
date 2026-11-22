import { describe, expect, it } from 'vitest';
import { promoNeedsRevalidation } from '../promoRefresh';

describe('promoNeedsRevalidation (after the 60 s re-price)', () => {
  it('keeps a result whose fare did not change, without another request', () => {
    expect(promoNeedsRevalidation({ hasResult: true, baseBefore: 2000, baseAfter: 2000 })).toBe(false);
  });

  it('validates again when the fare changed, so the discount matches the new price', () => {
    expect(promoNeedsRevalidation({ hasResult: true, baseBefore: 2000, baseAfter: 2400 })).toBe(true);
  });

  it('validates again when the first estimate lands after a code asked for one', () => {
    expect(promoNeedsRevalidation({ hasResult: true, baseBefore: 0, baseAfter: 2400 })).toBe(true);
  });

  it('does nothing without a code result', () => {
    expect(promoNeedsRevalidation({ hasResult: false, baseBefore: 2000, baseAfter: 2400 })).toBe(false);
  });

  it('does nothing when the re-price failed and left no fare', () => {
    expect(promoNeedsRevalidation({ hasResult: true, baseBefore: 2000, baseAfter: 0 })).toBe(false);
  });
});
