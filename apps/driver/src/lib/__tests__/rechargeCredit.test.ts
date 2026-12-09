import { describe, expect, it } from 'vitest';
import { rechargeCreditCup, rechargeRateMaxAgeHours, usableRechargeRate } from '../rechargeCredit';

// The same rules as getFreshFx (supabase/functions/_shared/fx-freshness.ts) and
// the credit math of create-netopia-payment-intent.

const NOW = Date.parse('2026-12-09T15:00:00Z');
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

describe('rechargeRateMaxAgeHours', () => {
  it('reads the config like the server: number, string or quoted string', () => {
    expect(rechargeRateMaxAgeHours(48)).toBe(48);
    expect(rechargeRateMaxAgeHours('48')).toBe(48);
    expect(rechargeRateMaxAgeHours('"12"')).toBe(12);
  });

  it('falls back to 24 h when missing, zero, negative or not a number', () => {
    for (const raw of [null, undefined, '', 0, -5, 'abc', Number.NaN]) {
      expect(rechargeRateMaxAgeHours(raw)).toBe(24);
    }
  });

  it('clamps to 1..72 h', () => {
    expect(rechargeRateMaxAgeHours(0.25)).toBe(1);
    expect(rechargeRateMaxAgeHours(2400)).toBe(72);
  });
});

describe('usableRechargeRate', () => {
  it('a fresh current rate is used', () => {
    expect(usableRechargeRate({ usd_cup_rate: 695, fetched_at: hoursAgo(1) }, 24, NOW)).toBe(695);
  });

  it('PostgREST numeric as a string is read as a number', () => {
    expect(usableRechargeRate({ usd_cup_rate: '662.5', fetched_at: hoursAgo(1) }, 24, NOW)).toBe(662.5);
  });

  it('created_at counts when fetched_at is missing', () => {
    expect(usableRechargeRate({ usd_cup_rate: 695, fetched_at: null, created_at: hoursAgo(2) }, 24, NOW)).toBe(695);
  });

  it('a rate older than the window is not used', () => {
    expect(usableRechargeRate({ usd_cup_rate: 695, fetched_at: hoursAgo(25) }, 24, NOW)).toBeNull();
    expect(usableRechargeRate({ usd_cup_rate: 695, fetched_at: hoursAgo(25) }, 48, NOW)).toBe(695);
  });

  it('a timestamp in the future is stale, not fresh', () => {
    expect(usableRechargeRate({ usd_cup_rate: 695, fetched_at: hoursAgo(-30) }, 24, NOW)).toBeNull();
  });

  it('no row, no rate, a zero or negative rate, or no timestamp give nothing', () => {
    expect(usableRechargeRate(null, 24, NOW)).toBeNull();
    expect(usableRechargeRate({ usd_cup_rate: null, fetched_at: hoursAgo(1) }, 24, NOW)).toBeNull();
    expect(usableRechargeRate({ usd_cup_rate: 0, fetched_at: hoursAgo(1) }, 24, NOW)).toBeNull();
    expect(usableRechargeRate({ usd_cup_rate: -695, fetched_at: hoursAgo(1) }, 24, NOW)).toBeNull();
    expect(usableRechargeRate({ usd_cup_rate: 695 }, 24, NOW)).toBeNull();
    expect(usableRechargeRate({ usd_cup_rate: 695, fetched_at: 'not a date' }, 24, NOW)).toBeNull();
  });
});

describe('rechargeCreditCup', () => {
  it('rounds amount × rate like the server', () => {
    expect(rechargeCreditCup(20, 695)).toBe(13_900);
    expect(rechargeCreditCup(37.5, 695)).toBe(26_063); // 26,062.5
    expect(rechargeCreditCup(20.01, 662.5)).toBe(13_257); // 13,256.625
  });

  it('gives nothing without a rate or a positive amount', () => {
    expect(rechargeCreditCup(20, null)).toBeNull();
    expect(rechargeCreditCup(0, 695)).toBeNull();
    expect(rechargeCreditCup(Number.NaN, 695)).toBeNull();
  });
});
