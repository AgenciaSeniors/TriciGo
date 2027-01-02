import { describe, expect, it } from 'vitest';
import { assessBalance, decideBalanceAlert, isTopUp, type BalanceSample } from './sms-balance.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.parse('2026-11-25T21:00:00Z');

/** Samples every 30 min going back from NOW, oldest first; values[last] is the most recent. */
const every30 = (values: number[]): BalanceSample[] =>
  values.map((balanceUsd, i) => ({ takenAtMs: NOW - (values.length - i) * 30 * MIN, balanceUsd }));

const base = { nowMs: NOW, thresholdUsd: 20, emptyUsd: 0.5, runwayAlertHours: 6 };

describe('assessBalance', () => {
  it('measures the last hour from the sample closest to 60 min ago', () => {
    // 60 min ago: 30, 30 min ago: 27, now: 24 -> $6 per hour, 4 h left.
    const a = assessBalance({ ...base, balanceUsd: 24, samples: every30([30, 27]) });
    expect(a.burnPerHour).toBeCloseTo(6);
    expect(a.hoursLeft).toBeCloseTo(4);
    expect(a.level).toBe('short');
  });

  it('has no hourly spend without a sample 40 to 90 min old', () => {
    const a = assessBalance({
      ...base,
      balanceUsd: 24,
      samples: [{ takenAtMs: NOW - 30 * MIN, balanceUsd: 27 }, { takenAtMs: NOW - 3 * HOUR, balanceUsd: 40 }],
    });
    expect(a.burnPerHour).toBeNull();
    expect(a.hoursLeft).toBeNull();
    expect(a.level).toBe('ok');
  });

  it('a top-up in the last hour breaks the hourly spend', () => {
    // 60 min ago 5, then topped up to 90, now 89.
    const a = assessBalance({ ...base, balanceUsd: 89, samples: every30([5, 90]) });
    expect(a.burnPerHour).toBeNull();
    expect(a.level).toBe('ok');
  });

  it('spending nothing is not a runway', () => {
    const a = assessBalance({ ...base, balanceUsd: 50, samples: every30([50, 50]) });
    expect(a.burnPerHour).toBe(0);
    expect(a.hoursLeft).toBeNull();
    expect(a.level).toBe('ok');
  });

  it('daily spend needs at least 4.8 h since the last top-up', () => {
    // 10 samples = 5 h of history, $1 per 30 min -> $48 per day.
    const long = assessBalance({ ...base, balanceUsd: 40, samples: every30([50, 49, 48, 47, 46, 45, 44, 43, 42, 41]) });
    expect(long.burnPerDay).toBeCloseTo(48);
    expect(long.daysLeft).toBe(0);
    const short = assessBalance({ ...base, balanceUsd: 40, samples: every30([44, 43, 42, 41]) });
    expect(short.burnPerDay).toBeNull();
    expect(short.daysLeft).toBeNull();
  });

  it('daily spend starts after the last top-up', () => {
    // Topped up 2 h ago: only 2 h of history after it.
    const a = assessBalance({ ...base, balanceUsd: 96, samples: every30([20, 19, 18, 17, 16, 100, 99, 98, 97]) });
    expect(a.burnPerDay).toBeNull();
  });

  it('sorts the samples and ignores the ones at or after now', () => {
    const shuffled = every30([30, 27]).reverse().concat({ takenAtMs: NOW + HOUR, balanceUsd: 1 });
    expect(assessBalance({ ...base, balanceUsd: 24, samples: shuffled }).burnPerHour).toBeCloseTo(6);
  });

  it.each([
    [0, 'empty'],
    [0.5, 'empty'],
    [13.47, 'low'],
    [20, 'low'],
    [20.01, 'ok'],
  ])('balance %s with no spend is %s', (balanceUsd, level) => {
    expect(assessBalance({ ...base, balanceUsd, samples: [] }).level).toBe(level);
  });

  it('empty wins over short', () => {
    expect(assessBalance({ ...base, balanceUsd: 0.2, samples: every30([10, 5]) }).level).toBe('empty');
  });

  it('short wins over low', () => {
    expect(assessBalance({ ...base, balanceUsd: 10, samples: every30([14, 12]) }).level).toBe('short');
  });

  it('a big balance burning fast is short', () => {
    // $60 per hour, $200 left: 3.3 h.
    expect(assessBalance({ ...base, balanceUsd: 200, samples: every30([260, 230]) }).level).toBe('short');
  });
});

describe('decideBalanceAlert', () => {
  const d = {
    prevStatus: 'ok',
    alertedStatus: null as string | null,
    lastAlertMs: Number.NaN,
    nowMs: NOW,
    realertHours: 24,
    urgentRealertHours: 2,
  };

  it('emails when the level gets worse than the last email', () => {
    expect(decideBalanceAlert({ ...d, level: 'low' }).kind).toBe('escalation');
    expect(decideBalanceAlert({ ...d, level: 'empty', alertedStatus: 'low', lastAlertMs: NOW - MIN }).kind).toBe('escalation');
    expect(decideBalanceAlert({ ...d, level: 'short', alertedStatus: 'low', lastAlertMs: NOW - MIN }).kind).toBe('escalation');
  });

  it('the 25-11 case: already low, the drop to empty emails at once', () => {
    // Before 00710 there is no alerted_status: the previous status stands in for it.
    expect(decideBalanceAlert({ ...d, level: 'empty', prevStatus: 'low', lastAlertMs: NOW - HOUR }).kind).toBe('escalation');
  });

  it('does not email when it gets better but is still not ok', () => {
    expect(decideBalanceAlert({ ...d, level: 'low', alertedStatus: 'short', lastAlertMs: NOW - HOUR }).kind).toBeNull();
  });

  it('does not email again for a level that went down and came back', () => {
    expect(decideBalanceAlert({ ...d, level: 'short', prevStatus: 'low', alertedStatus: 'short', lastAlertMs: NOW - HOUR }).kind).toBeNull();
  });

  it('reminds every 24 h while low and every 2 h while short or empty', () => {
    expect(decideBalanceAlert({ ...d, level: 'low', alertedStatus: 'low', lastAlertMs: NOW - 23 * HOUR }).kind).toBeNull();
    expect(decideBalanceAlert({ ...d, level: 'low', alertedStatus: 'low', lastAlertMs: NOW - 24 * HOUR }).kind).toBe('reminder');
    expect(decideBalanceAlert({ ...d, level: 'empty', alertedStatus: 'empty', lastAlertMs: NOW - 119 * MIN }).kind).toBeNull();
    expect(decideBalanceAlert({ ...d, level: 'empty', alertedStatus: 'empty', lastAlertMs: NOW - 2 * HOUR }).kind).toBe('reminder');
  });

  it('reminds when there is no record of the last email', () => {
    expect(decideBalanceAlert({ ...d, level: 'low', prevStatus: 'low' }).kind).toBe('reminder');
  });

  it('emails the recovery once', () => {
    expect(decideBalanceAlert({ ...d, level: 'ok', alertedStatus: 'empty', lastAlertMs: NOW - HOUR }).kind).toBe('recovery');
    expect(decideBalanceAlert({ ...d, level: 'ok', prevStatus: 'low' }).kind).toBe('recovery');
    expect(decideBalanceAlert({ ...d, level: 'ok', alertedStatus: 'ok' }).kind).toBeNull();
    expect(decideBalanceAlert({ ...d, level: 'ok', prevStatus: 'unknown' }).kind).toBeNull();
  });
});

describe('top-ups', () => {
  const d = { prevStatus: 'empty', alertedStatus: 'empty' as string | null, lastAlertMs: NOW - 30 * MIN, nowMs: NOW, realertHours: 24, urgentRealertHours: 2 };

  it('isTopUp compares with the latest earlier sample', () => {
    expect(isTopUp(every30([0.2, 0.1]), NOW, 15)).toBe(true);
    expect(isTopUp(every30([16, 15]), NOW, 14.5)).toBe(false);
    expect(isTopUp([], NOW, 15)).toBe(false);
    expect(isTopUp(every30([15]), NOW, 15.005)).toBe(false);
  });

  it('a partial top-up after empty becomes the baseline without an email', () => {
    const r = decideBalanceAlert({ ...d, level: 'low', toppedUp: true });
    expect(r).toEqual({ kind: null, baseline: 'low', restartReminders: true });
  });

  // Codex bot review of #1305: the run that lowers the baseline sent a reminder when the last
  // email was older than the new level's reminder interval.
  it('the run that lowers the baseline sends nothing, however old the last email is, and restarts the reminders', () => {
    const quiet = (level: 'short' | 'low') => ({ kind: null, baseline: level, restartReminders: true });
    expect(decideBalanceAlert({ ...d, level: 'short', toppedUp: true, lastAlertMs: NOW - 3 * HOUR })).toEqual(quiet('short'));
    expect(decideBalanceAlert({ ...d, level: 'low', toppedUp: true, lastAlertMs: NOW - 30 * HOUR })).toEqual(quiet('low'));
    expect(decideBalanceAlert({ ...d, level: 'short', toppedUp: true, lastAlertMs: Number.NaN })).toEqual(quiet('short'));
  });

  it('after that, the reminder of the new level comes once its interval has passed', () => {
    expect(decideBalanceAlert({ ...d, level: 'short', alertedStatus: 'short', lastAlertMs: NOW - 3 * HOUR }).kind).toBe('reminder');
  });

  it('a top-up that leaves the level where it was keeps the usual reminders', () => {
    expect(decideBalanceAlert({ ...d, level: 'short', alertedStatus: 'short', toppedUp: true, lastAlertMs: NOW - 3 * HOUR }).kind).toBe('reminder');
  });

  it('then running short again emails at once', () => {
    expect(decideBalanceAlert({ ...d, level: 'short', alertedStatus: 'low', lastAlertMs: NOW - 20 * MIN }).kind).toBe('escalation');
  });

  it('without a top-up a better level is not a new baseline', () => {
    expect(decideBalanceAlert({ ...d, level: 'low' })).toEqual({ kind: null, baseline: 'empty' });
  });

  it('a full top-up is a recovery', () => {
    expect(decideBalanceAlert({ ...d, level: 'ok', toppedUp: true })).toEqual({ kind: 'recovery', baseline: 'empty' });
  });
});
