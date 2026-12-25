import { describe, expect, it } from 'vitest';
import { balanceNumber, commonAmountSize } from '../fitAmounts';

// The column of a 360 dp phone: (360 − 32 of the sheet − 28 of the card − 25 between the two) / 2.
const COLUMN = 137;
const at = (texts: string[], fontScale: number, width = COLUMN) =>
  commonAmountSize(texts, { base: 20, width, fontScale, letterSpacing: -0.4 });

describe('one size for the balance and today (TG-110)', () => {
  it('is the full size when both fit, and before the column is measured', () => {
    expect(at(['7,350', '2,210 CUP'], 1)).toBe(20);
    expect(at(['7,350', '12,345 CUP'], 1.3, 0)).toBe(20);
  });

  it('follows the one that does not fit, whichever it is', () => {
    const large = at(['7,350', '12,345 CUP'], 1.3);
    expect(large).toBeLessThan(20);
    expect(large * 1.3).toBeGreaterThan(20);
    expect(at(['12,345 CUP', '7,350'], 1.3)).toBe(large);
    // 5 figures and "CUP" at the size it gives: inside the column, with Inter's own widths.
    expect((5 * 0.6455 + 2 * 0.2686 + 0.7437 + 0.7271 + 0.6519) * large * 1.3).toBeLessThanOrEqual(COLUMN + 4);
  });

  it('a larger text size never gives a smaller amount', () => {
    const seen = [1, 1.15, 1.3, 1.5, 2].map((scale) => at(['1,234,567', '12,345 CUP'], scale) * scale);
    seen.forEach((size, i) => { if (i) expect(size).toBeGreaterThanOrEqual(seen[i - 1]! - 0.3); });
  });
});

it('the balance is its number: the label names the currency, and a debt keeps its sign', () => {
  expect(balanceNumber(7350)).toBe('7,350');
  expect(balanceNumber(0)).toBe('0');
  expect(balanceNumber(-0.4)).toBe('0');
  expect(balanceNumber(-60403)).toBe('-60,403');
});
