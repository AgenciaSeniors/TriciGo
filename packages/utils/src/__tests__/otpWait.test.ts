import { describe, expect, it } from 'vitest';
import { otpWait, otpWaitSeconds } from '../otpWait';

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

describe('otpWaitSeconds', () => {
  it('keeps a normal server value', () => {
    expect(otpWaitSeconds(1)).toBe(1);
    expect(otpWaitSeconds(540)).toBe(540);
    expect(otpWaitSeconds(86_400)).toBe(86_400);
  });

  it('caps at one day, the longest window the server has', () => {
    expect(otpWaitSeconds(86_401)).toBe(86_400);
    expect(otpWaitSeconds(Number.POSITIVE_INFINITY)).toBe(60);
  });

  it('turns a missing or broken value into one minute', () => {
    expect(otpWaitSeconds(0)).toBe(60);
    expect(otpWaitSeconds(-5)).toBe(60);
    expect(otpWaitSeconds(Number.NaN)).toBe(60);
  });

  it('is what otpWait shows, so the message and the block agree', () => {
    expect(otpWait(Number.POSITIVE_INFINITY)).toEqual(otpWait(otpWaitSeconds(Number.POSITIVE_INFINITY)));
    expect(otpWait(999_999)).toEqual({ unit: 'hours', count: 24 });
  });
});
