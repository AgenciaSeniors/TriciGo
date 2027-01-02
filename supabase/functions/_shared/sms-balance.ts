// ============================================================
// TriciGo: D7 balance spend, runway and alert decision (TG-29, 00710).
//
// Pure functions, no Deno or network, so vitest runs them as they are. check-sms-balance reads
// the samples it keeps in public.sms_balance_samples (one every 30 min, 8 days) and asks these
// two questions: how fast is the balance going down, and does that deserve an email now.
//
// Why samples and not the previous reading: with the cron every 6 h, "previous reading" was 6 h
// old. Every 30 min it is 30 min old, the old rule (at least 0.2 days between readings) would
// never compute a runway, and the last hour's spend is what TG-29 asks for: on 25-11 a burst of
// sign-ups spent $24 in under 3 h, and the 6-hourly check saw it only once the money was gone.
// ============================================================

export interface BalanceSample {
  takenAtMs: number;
  balanceUsd: number;
}

/** From least to most severe. */
export type BalanceLevel = 'ok' | 'low' | 'short' | 'empty';

export const LEVEL_RANK: Record<BalanceLevel, number> = { ok: 0, low: 1, short: 2, empty: 3 };

export function isBalanceLevel(value: unknown): value is BalanceLevel {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(LEVEL_RANK, value);
}

export interface BalanceAssessment {
  level: BalanceLevel;
  /** USD per hour over the last ~hour, or null without a sample 40 to 90 min old. */
  burnPerHour: number | null;
  /** Hours until zero at burnPerHour, or null when nothing is being spent. */
  hoursLeft: number | null;
  /** USD per day since the last top-up, or null with less than 4.8 h of history. */
  burnPerDay: number | null;
  daysLeft: number | null;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
// A top-up is the balance going up. Below a cent it is rounding in D7's answer.
const TOP_UP_EPS = 0.01;

export interface AssessInput {
  balanceUsd: number;
  nowMs: number;
  /** Earlier samples, any order. Samples at or after nowMs are ignored. */
  samples: BalanceSample[];
  thresholdUsd: number;
  emptyUsd: number;
  runwayAlertHours: number;
}

export function assessBalance(input: AssessInput): BalanceAssessment {
  const { balanceUsd, nowMs, thresholdUsd, emptyUsd, runwayAlertHours } = input;
  const series = input.samples
    .filter((s) => s.takenAtMs < nowMs && Number.isFinite(s.balanceUsd) && Number.isFinite(s.takenAtMs))
    .sort((a, b) => a.takenAtMs - b.takenAtMs);
  series.push({ takenAtMs: nowMs, balanceUsd });

  // The run since the last top-up: walk back while each earlier sample is not below the next.
  let start = series.length - 1;
  while (start > 0 && series[start - 1].balanceUsd + TOP_UP_EPS >= series[start].balanceUsd) start -= 1;
  const run = series.slice(start, series.length - 1);

  let burnPerHour: number | null = null;
  let best: BalanceSample | null = null;
  for (const s of run) {
    const age = nowMs - s.takenAtMs;
    if (age < 40 * MIN || age > 90 * MIN) continue;
    if (!best || Math.abs(age - HOUR) < Math.abs(nowMs - best.takenAtMs - HOUR)) best = s;
  }
  if (best) {
    burnPerHour = Math.max(0, (best.balanceUsd - balanceUsd) / ((nowMs - best.takenAtMs) / HOUR));
  }
  const hoursLeft = burnPerHour && burnPerHour > 0 ? balanceUsd / burnPerHour : null;

  let burnPerDay: number | null = null;
  let daysLeft: number | null = null;
  const oldest = run.find((s) => nowMs - s.takenAtMs <= DAY + 2 * HOUR);
  if (oldest && nowMs - oldest.takenAtMs >= 0.2 * DAY) {
    burnPerDay = Math.max(0, (oldest.balanceUsd - balanceUsd) / ((nowMs - oldest.takenAtMs) / DAY));
    if (burnPerDay > 0) daysLeft = Math.floor(balanceUsd / burnPerDay);
  }

  let level: BalanceLevel = 'ok';
  if (balanceUsd <= emptyUsd) level = 'empty';
  else if (hoursLeft !== null && hoursLeft < runwayAlertHours) level = 'short';
  else if (balanceUsd <= thresholdUsd) level = 'low';

  return { level, burnPerHour, hoursLeft, burnPerDay, daysLeft };
}

export interface AlertInput {
  level: BalanceLevel;
  /** sms_balance_status before this run (any string; 'unknown' the first time). */
  prevStatus: string;
  /** sms_balance_alerted_status: the level of the last email that went out, if any. */
  alertedStatus: string | null;
  /** sms_balance_alerted_at in ms, NaN when there is none. */
  lastAlertMs: number;
  nowMs: number;
  /** Reminder interval for 'low'. */
  realertHours: number;
  /** Reminder interval for 'short' and 'empty'. */
  urgentRealertHours: number;
  /** The balance went up since the previous sample: someone topped it up. */
  toppedUp?: boolean;
}

export type AlertKind = 'escalation' | 'recovery' | 'reminder';

export interface AlertDecision {
  kind: AlertKind | null;
  /**
   * The level the next run compares against. When kind is null and this differs from the stored
   * sms_balance_alerted_status, the caller stores it without sending anything.
   */
  baseline: BalanceLevel;
  /**
   * A top-up lowered the baseline: the caller stores now as sms_balance_alerted_at too, so the
   * reminders of the new level count from the top-up and not from an older email.
   */
  restartReminders?: boolean;
}

/** True when the balance is higher than the latest earlier sample (a top-up). */
export function isTopUp(samples: BalanceSample[], nowMs: number, balanceUsd: number): boolean {
  let last: BalanceSample | null = null;
  for (const s of samples) {
    if (s.takenAtMs < nowMs && Number.isFinite(s.balanceUsd) && (!last || s.takenAtMs > last.takenAtMs)) last = s;
  }
  return last !== null && balanceUsd > last.balanceUsd + TOP_UP_EPS;
}

/**
 * Whether this run emails, and why. The comparison is against the level of the last email that
 * went out (falling back to the previous status, for the rows written before 00710), so a level
 * that goes up and down between two others does not send one email per change.
 *
 * After a top-up that leaves the balance better but still not ok (empty, then $15), the better
 * level becomes the baseline without an email: otherwise the next 'short' would not count as
 * worse than the 'empty' already told, and the early warning before the second exhaustion would
 * not go out. Its reminders count from the top-up (restartReminders).
 */
export function decideBalanceAlert(input: AlertInput): AlertDecision {
  const told: BalanceLevel = isBalanceLevel(input.alertedStatus)
    ? input.alertedStatus
    : isBalanceLevel(input.prevStatus)
      ? input.prevStatus
      : 'ok';
  // A partial top-up (better, still not ok) makes that level the new baseline, and that run sends
  // nothing. The reminder clock starts again there: the next email is the next time it gets worse,
  // or the reminder of the new level once its interval has passed since the top-up.
  if (input.toppedUp && input.level !== 'ok' && LEVEL_RANK[input.level] < LEVEL_RANK[told]) {
    return { kind: null, baseline: input.level, restartReminders: true };
  }

  if (input.level === 'ok') return { kind: told === 'ok' ? null : 'recovery', baseline: told };
  if (LEVEL_RANK[input.level] > LEVEL_RANK[told]) return { kind: 'escalation', baseline: told };

  const everyHours = input.level === 'low' ? input.realertHours : input.urgentRealertHours;
  const due = !Number.isFinite(input.lastAlertMs) || input.nowMs - input.lastAlertMs >= everyHours * HOUR;
  return { kind: due ? 'reminder' : null, baseline: told };
}
