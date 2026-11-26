import { describe, expect, it } from 'vitest';
import { otpWait } from '../otpWait';

describe('otpWait', () => {
  it('rounds seconds up to whole minutes, at least 1', () => {
    expect(otpWait(1)).toEqual({ unit: 'minutes', count: 1 });
    expect(otpWait(60)).toEqual({ unit: 'minutes', count: 1 });
    expect(otpWait(61)).toEqual({ unit: 'minutes', count: 2 });
    expect(otpWait(540)).toEqual({ unit: 'minutes', count: 9 });
  });

  it('switches to hours from 60 minutes, rounding up (the daily cap can be up to 24 h)', () => {
    expect(otpWait(59 * 60)).toEqual({ unit: 'minutes', count: 59 });
    expect(otpWait(60 * 60)).toEqual({ unit: 'hours', count: 1 });
    expect(otpWait(60 * 60 + 1)).toEqual({ unit: 'hours', count: 2 });
    expect(otpWait(23.5 * 3600)).toEqual({ unit: 'hours', count: 24 });
  });

  it('treats a missing or broken value as one minute', () => {
    expect(otpWait(0)).toEqual({ unit: 'minutes', count: 1 });
    expect(otpWait(-5)).toEqual({ unit: 'minutes', count: 1 });
    expect(otpWait(Number.NaN)).toEqual({ unit: 'minutes', count: 1 });
  });
});
