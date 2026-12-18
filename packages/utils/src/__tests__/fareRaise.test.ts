import { describe, it, expect } from 'vitest';
import { DEFAULT_FARE_RAISE_CONFIG as C, fareRaiseAmount, fareRaiseOptions, fareRaiseCardState, parseFareRaiseSteps } from '../fareRaise';

describe('fareRaiseAmount', () => {
  it('rounds like the server (half away from zero on positives)', () => {
    expect(fareRaiseAmount(2900, 10)).toBe(290);
    expect(fareRaiseAmount(1005, 10)).toBe(101); // 100.5
    expect(fareRaiseAmount(0, 30)).toBe(0);
  });
});

describe('fareRaiseOptions', () => {
  it('offers the three steps on a fresh ride', () => {
    expect(fareRaiseOptions({ fareCup: 2900, raisePct: 0, raiseCup: 0 }, C)).toEqual([
      { stepPct: 10, addCup: 290, newFareCup: 3190 },
      { stepPct: 20, addCup: 580, newFareCup: 3480 },
      { stepPct: 30, addCup: 870, newFareCup: 3770 },
    ]);
  });
  it('computes on the base and hides steps past the cap', () => {
    // Raised 30 % already (2900 + 870): only +10 and +20 fit under 50 %.
    expect(fareRaiseOptions({ fareCup: 3770, raisePct: 30, raiseCup: 870 }, C)).toEqual([
      { stepPct: 10, addCup: 290, newFareCup: 4060 },
      { stepPct: 20, addCup: 580, newFareCup: 4350 },
    ]);
    expect(fareRaiseOptions({ fareCup: 4350, raisePct: 50, raiseCup: 1450 }, C)).toEqual([]);
  });
});

describe('fareRaiseCardState', () => {
  const base = { enabled: true, status: 'searching', hasDriver: false, eligible: true, startedAtMs: 0, raisedAtMs: null, raisePct: 0 };
  it('is hidden before 45 s, off, not searching or not eligible', () => {
    expect(fareRaiseCardState({ ...base, nowMs: 44_000 }, C)).toBe('hidden');
    expect(fareRaiseCardState({ ...base, nowMs: 60_000, enabled: false }, C)).toBe('hidden');
    expect(fareRaiseCardState({ ...base, nowMs: 60_000, status: 'accepted' }, C)).toBe('hidden');
    expect(fareRaiseCardState({ ...base, nowMs: 60_000, hasDriver: true }, C)).toBe('hidden');
    expect(fareRaiseCardState({ ...base, nowMs: 60_000, eligible: false }, C)).toBe('hidden');
  });
  it('shows the options from 45 s', () => {
    expect(fareRaiseCardState({ ...base, nowMs: 45_000 }, C)).toBe('options');
  });
  it('waits 30 s after a raise, then shows them again', () => {
    expect(fareRaiseCardState({ ...base, nowMs: 70_000, raisedAtMs: 50_000, raisePct: 10 }, C)).toBe('cooldown');
    expect(fareRaiseCardState({ ...base, nowMs: 80_000, raisedAtMs: 50_000, raisePct: 10 }, C)).toBe('options');
  });
  it('is maxed at the cap', () => {
    expect(fareRaiseCardState({ ...base, nowMs: 200_000, raisedAtMs: 50_000, raisePct: 50 }, C)).toBe('maxed');
  });
});

describe('parseFareRaiseSteps', () => {
  it('reads the jsonb array', () => {
    expect(parseFareRaiseSteps([10, 20, 30])).toEqual([10, 20, 30]);
  });
  it('reads the text the admin panel saves', () => {
    expect(parseFareRaiseSteps('10, 20, 30')).toEqual([10, 20, 30]);
    expect(parseFareRaiseSteps('[10,20,30]')).toEqual([10, 20, 30]);
    expect(parseFareRaiseSteps(' 15 ')).toEqual([15]);
  });
  it('drops repeats and keeps the order', () => {
    expect(parseFareRaiseSteps('20, 10, 20')).toEqual([20, 10]);
  });
  it('refuses what the server would not accept as a step', () => {
    for (const bad of ['', '[]', '10, veinte', '10,,20', '10.5', '0, 10', '10, 101', '-10', [], [10, '20'], [1.5], null, undefined, 10, { a: 1 }]) {
      expect(parseFareRaiseSteps(bad)).toBeNull();
    }
  });
});
