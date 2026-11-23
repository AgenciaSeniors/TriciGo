import { describe, it, expect } from 'vitest';
import { homeDayEarnings } from '../homeDayEarnings';

describe('homeDayEarnings (the "Hoy" / "Ayer" figures on the driver home)', () => {
  it('adds the tips to the fares after commission', () => {
    const rows = [
      { final_fare_cup: 2000, tip_amount: 150 },
      { final_fare_cup: 1000, tip_amount: 0 },
    ];
    expect(homeDayEarnings(rows, 0.15)).toEqual({ amount: 2700, trips: 2, gross: 3000, tips: 150 });
  });

  it('without tips, gives the same figure as before: the fares after commission, rounded once', () => {
    const rows = [
      { final_fare_cup: 1505, tip_amount: 0 },
      { final_fare_cup: 2463, tip_amount: null },
      { final_fare_cup: 1999 },
    ];
    const gross = 1505 + 2463 + 1999;
    expect(homeDayEarnings(rows, 0.15)).toMatchObject({ amount: Math.round(gross * 0.85), trips: 3 });
  });

  it('counts a trip with no final fare as 0 but still counts the trip', () => {
    expect(homeDayEarnings([{ final_fare_cup: null, tip_amount: 50 }], 0.15)).toEqual({
      amount: 50,
      trips: 1,
      gross: 0,
      tips: 50,
    });
  });

  it('is 0 with no trips', () => {
    expect(homeDayEarnings([], 0.15)).toEqual({ amount: 0, trips: 0, gross: 0, tips: 0 });
  });
});
