import { cubaTimeZone, formatCUP, formatTime } from '@tricigo/utils';

/**
 * What the wait box at the pickup says (TG-96 point 13; from Lucía's TG-108 branch). Pure: the
 * clock comes in as `nowMs`, which the screen takes from serverNowMs, because driver_arrived_at
 * is a server time and the server charges the wait with its own clock. The rules are the
 * server's (_wait_charge_for, 00660): whole minutes, the first `freeMinutes` free (the service's
 * free_wait_minutes), at most `maxBillableMinutes` charged (max_billable_wait_minutes), at the
 * rate of the band the wait started in. A rule the app could not read is not known, and the box
 * says nothing that depends on it (Codex, tg78-driver-trip-v6).
 */
export type WaitReading =
  | { kind: 'pending' }
  /** A scheduled ride reached before its agreed hour: the wait starts at the hour (00740). */
  | { kind: 'before'; startsAt: string }
  /** The free minutes are not known: the box counts and says nothing about free or charged time. */
  | { kind: 'unknown'; elapsed: string }
  | { kind: 'free'; elapsed: string; freeLeft: string }
  | {
      kind: 'charging';
      elapsed: string;
      /** Whole minutes past the free ones. */
      pastFreeMinutes: number;
      /** The charged minutes reached the cap (the wait goes on, the charge does not); null when the cap is not known. */
      capReached: boolean | null;
    };

/** An active pricing rule of the service with a wait rate: its time window and days (pricing_rules). */
export interface WaitRateBand {
  rate: number;
  /** 'HH:MM:SS' on Cuba's clock, or null for the whole day. */
  start: string | null;
  end: string | null;
  /** 0 is Sunday, as Postgres counts them; null or empty for every day. */
  days: number[] | null;
}

/** Every rule is undefined until it is read: a failed read leaves it not known. */
export interface WaitRules {
  freeMinutes?: number;
  maxBillableMinutes?: number;
  /** service_type_configs.per_wait_minute_rate_cup: null when the service has none. */
  serviceRate?: number | null;
  /** The service's active pricing bands with a wait rate. */
  bands?: WaitRateBand[];
}

/**
 * What the server uses when a rule is not set (the read worked, the value is missing):
 * COALESCE(free_wait_minutes, 5) and get_platform_config_numeric('max_billable_wait_minutes', 20).
 */
export const SERVER_WAIT_DEFAULTS = { freeMinutes: 5, maxBillableMinutes: 20 } as const;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Cuba's clock ('HH:MM:SS') and day (0 = Sunday) at an instant, as cuba_tz gives them (00670). */
function cubaClockAt(ms: number): { time: string; dow: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: cubaTimeZone(ms),
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
  }).formatToParts(new Date(ms));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return { time: `${part('hour')}:${part('minute')}:${part('second')}`, dow: WEEKDAYS.indexOf(part('weekday')) };
}

/** 'H:MM' or 'HH:MM' or 'HH:MM:SS' as 'HH:MM:SS', to compare as text. */
function clockText(value: string): string {
  const [h = '0', m = '0', sec = '0'] = value.split(':');
  return [h, m, sec.slice(0, 2)].map((x) => x.padStart(2, '0')).join(':');
}

/** A bound inside a second ('10:00:00.5'): Postgres compares it with the arrival's microseconds. */
function hasFraction(value: string | null): boolean {
  return value != null && /\.\d*[1-9]/.test(value);
}

function inWindow(time: string, start: string | null, end: string | null): boolean {
  if (start == null || end == null) return true;
  const a = clockText(start);
  const b = clockText(end);
  return a <= b ? time >= a && time < b : time >= a || time < b;
}

/**
 * The wait rate the server charges with (_wait_charge_for, 00660/00670): the first active band of
 * the service whose window and days hold the moment the wait started (Cuba's clock); without one,
 * the service's rate; without that, 0. Null while the rate is not known (a read failed, or the
 * arrival time has not come): the box then promises no charge.
 *
 * The arrival is compared at whole seconds, which gives Postgres's answer as long as every bound
 * is a whole second (the arrival's fraction cannot move it across one). A bound inside a second
 * makes the rate not known (Codex, round 2 of tg78-driver-trip-v5).
 */
export function waitRateAt(rules: WaitRules, arrivedAt: string | null | undefined): number | null {
  if (rules.bands === undefined || rules.serviceRate === undefined) return null;
  if (rules.bands.some((b) => hasFraction(b.start) || hasFraction(b.end))) return null;
  const ms = arrivedAt ? Date.parse(arrivedAt) : NaN;
  if (!Number.isFinite(ms)) return null;
  const { time, dow } = cubaClockAt(ms);
  const band = rules.bands.find((b) => inWindow(time, b.start, b.end) && (!b.days || b.days.length === 0 || b.days.includes(dow)));
  if (band) return band.rate;
  return rules.serviceRate ?? 0;
}

/** The free minutes from a service row the app read: the server's 5 when the service has none. */
export function freeMinutesFrom(freeWaitMinutes: unknown): number {
  return typeof freeWaitMinutes === 'number' && Number.isFinite(freeWaitMinutes)
    ? freeWaitMinutes
    : SERVER_WAIT_DEFAULTS.freeMinutes;
}

/**
 * The cap from a platform_config read that worked (jsonb: a number, or a string with or without
 * quotes; null when the key is missing). As get_platform_config_numeric, a missing or non-numeric
 * value is the server's 20; rounded and kept at 0 or more, as _wait_charge_for casts it.
 */
export function maxBillableFrom(maxBillableRaw: unknown): number {
  const text = typeof maxBillableRaw === 'number' ? String(maxBillableRaw)
    : typeof maxBillableRaw === 'string' ? maxBillableRaw.replace(/"/g, '').trim()
      : '';
  const cap = text === '' ? NaN : Number(text);
  return Number.isFinite(cap) ? Math.max(0, Math.round(cap)) : SERVER_WAIT_DEFAULTS.maxBillableMinutes;
}

function mmss(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function waitReading(
  arrivedAt: string | null | undefined,
  freeMinutes: number | undefined,
  nowMs: number,
  maxBillableMinutes: number | undefined,
): WaitReading {
  const at = arrivedAt ? Date.parse(arrivedAt) : NaN;
  if (!Number.isFinite(at)) return { kind: 'pending' };
  // A clock behind the server's would count from a negative time: start at 0.
  const elapsedS = Math.max(0, Math.floor((nowMs - at) / 1000));
  if (freeMinutes === undefined) return { kind: 'unknown', elapsed: mmss(elapsedS) };
  // As _wait_charge_for: whole minutes, billable = GREATEST(0, minutes - free), with free as read.
  const freeS = freeMinutes * 60;
  if (elapsedS < freeS) {
    return { kind: 'free', elapsed: mmss(elapsedS), freeLeft: mmss(freeS - elapsedS) };
  }
  // Whole minutes past the free ones, as the server counts them; it charges at most
  // maxBillableMinutes of them.
  const pastFreeMinutes = Math.max(0, Math.floor(elapsedS / 60) - freeMinutes);
  return {
    kind: 'charging',
    elapsed: mmss(elapsedS),
    pastFreeMinutes,
    capReached: maxBillableMinutes === undefined ? null : pastFreeMinutes >= maxBillableMinutes,
  };
}

/**
 * The reading of a wait that starts at `startsAt` (waitStartsAt, @tricigo/utils; the server's
 * _ride_wait_starts_at, 00740): the arrival, or the agreed hour of a scheduled ride the driver
 * reached early. Until that hour comes the box says from when the wait counts and shows no time
 * waited; from then on, and for any other ride, it reads as waitReading from `startsAt`. A start
 * that is only the arrival keeps waitReading's rule for a clock a little behind the server's.
 */
export function waitReadingFrom(
  arrivedAt: string | null | undefined,
  startsAt: string | null | undefined,
  freeMinutes: number | undefined,
  nowMs: number,
  maxBillableMinutes: number | undefined,
): WaitReading {
  if (startsAt && arrivedAt && startsAt !== arrivedAt) {
    const at = Date.parse(startsAt);
    if (Number.isFinite(at) && at > nowMs) return { kind: 'before', startsAt };
  }
  return waitReading(startsAt, freeMinutes, nowMs, maxBillableMinutes);
}

/** A text of the box: its key in the driver namespace and its values. */
export interface WaitText {
  key: string;
  params?: Record<string, unknown>;
}

export interface WaitBoxText {
  time: string;
  status: WaitText;
  rule: WaitText;
  /** 'charging' only while the wait may be charged; 'free' while it is not; 'neutral' before the rules. */
  tone: 'neutral' | 'free' | 'charging';
}

/**
 * What each row of the box says, from what the app knows. A rule it could not read is never
 * stated: no cap in minutes and no «Máximo alcanzado» without the cap, no «se cobra» without the
 * rate (only «se puede cobrar»), no free or charged time without the free minutes. A 0 rate or a
 * 0 cap means the wait is not charged, whatever else is known.
 */
export function waitBoxText(reading: WaitReading, rules: WaitRules, rate: number | null): WaitBoxText {
  const max = rules.maxBillableMinutes;
  const capKnown = max !== undefined;
  const notCharged = max === 0 || rate === 0;
  const rateText = rate === null ? null : formatCUP(rate);
  if (reading.kind === 'pending') {
    return {
      time: '--:--',
      status: { key: 'trip.wait_starting' },
      rule: rules.freeMinutes !== undefined
        ? { key: 'trip.wait_first_free', params: { minutes: rules.freeMinutes } }
        : { key: 'trip.wait_rules_loading' },
      tone: 'neutral',
    };
  }
  if (reading.kind === 'before') {
    return {
      time: '00:00',
      status: { key: 'trip.wait_starts_at', params: { time: formatTime(reading.startsAt) } },
      rule: rules.freeMinutes !== undefined
        ? { key: 'trip.wait_first_free', params: { minutes: rules.freeMinutes } }
        : { key: 'trip.wait_rules_loading' },
      tone: 'free',
    };
  }
  if (reading.kind === 'unknown') {
    return {
      time: reading.elapsed,
      status: { key: 'trip.wait_rules_unavailable' },
      rule: { key: 'trip.wait_rules_retry' },
      tone: 'neutral',
    };
  }
  if (reading.kind === 'free') {
    const rule = notCharged
      ? { key: 'trip.wait_not_charged_after' }
      : rate === null
        ? capKnown
          ? { key: 'trip.wait_then_may_charge', params: { max } }
          : { key: 'trip.wait_then_may_charge_limited' }
        : capKnown
          ? { key: 'trip.wait_then_charged', params: { max, rate: rateText } }
          : { key: 'trip.wait_then_charged_limited', params: { rate: rateText } };
    return {
      time: reading.elapsed,
      status: { key: 'trip.wait_free_left', params: { time: reading.freeLeft } },
      rule,
      tone: 'free',
    };
  }
  // Time past the free minutes, not an amount.
  const status = { key: 'trip.wait_past_free', params: { count: reading.pastFreeMinutes } };
  if (notCharged) {
    return { time: reading.elapsed, status, rule: { key: 'trip.wait_not_charged' }, tone: 'free' };
  }
  const rule = !capKnown
    ? rate === null
      ? { key: 'trip.wait_may_charge_limited' }
      : { key: 'trip.wait_charged_limited', params: { rate: rateText } }
    : reading.capReached
      ? rate === null
        ? { key: 'trip.wait_cap_reached_unknown', params: { max } }
        : { key: 'trip.wait_cap_reached', params: { max } }
      : rate === null
        ? { key: 'trip.wait_may_charge', params: { max } }
        : { key: 'trip.wait_charged_each', params: { max, rate: rateText } };
  return { time: reading.elapsed, status, rule, tone: 'charging' };
}
