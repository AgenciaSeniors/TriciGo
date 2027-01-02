import { describe, expect, it } from 'vitest';
import { cubaMonthRange } from '../corporate.service';

// The month of a company's report and invoice is Cuba's (TG-17). It was the
// month of the browser: from Madrid, December started on November 30 at 23:00Z.
describe('cubaMonthRange', () => {
  it.each([
    // UTC-5 in winter, UTC-4 since 2026-11-01, when Cuba kept the summer hour.
    [2025, 12, '2025-12-01T05:00:00.000Z', '2026-01-01T05:00:00.000Z'],
    [2026, 12, '2026-12-01T04:00:00.000Z', '2027-01-01T04:00:00.000Z'],
    [2026, 7, '2026-07-01T04:00:00.000Z', '2026-08-01T04:00:00.000Z'],
    // The hour changes inside the month.
    [2026, 3, '2026-03-01T05:00:00.000Z', '2026-04-01T04:00:00.000Z'],
  ])('%d-%d', (year, month, start, next) => {
    expect(cubaMonthRange(year, month)).toEqual({ start, next });
  });

  it('ends where the next one starts: no ride between two months, nor in both', () => {
    for (let month = 1; month < 12; month++) {
      expect(cubaMonthRange(2026, month).next).toBe(cubaMonthRange(2026, month + 1).start);
    }
  });
});
