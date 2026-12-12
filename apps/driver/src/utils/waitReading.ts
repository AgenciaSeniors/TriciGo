import { cubaTimeZone } from '@tricigo/utils';

/**
 * What the wait box at the pickup says (TG-96 point 13; from Lucía's TG-108 branch). Pure: the
 * clock comes in as `nowMs`, which the screen takes from serverNowMs, because driver_arrived_at
 * is a server time and the server charges the wait with its own clock. The rules are the
 * server's (_wait_charge_for, 00660): whole minutes, the first `freeMinutes` free (the service's
 * free_wait_minutes), and at most `maxBillableMinutes` charged (max_billable_wait_minutes).
 */
export type WaitReading =
  | { kind: 'pending' }
  | { kind: 'free'; elapsed: string; freeLeft: string }
  | {
      kind: 'charging';
      elapsed: string;
      /** Whole minutes past the free ones. */
      pastFreeMinutes: number;
      /** The charged minutes reached maxBillableMinutes: the wait goes on, the charge does not. */
      capReached: boolean;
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

export interface WaitRules {
  freeMinutes: number;
  maxBillableMinutes: number;
  /** service_type_configs.per_wait_minute_rate_cup: null when the service has none, undefined until read. */
  serviceRate?: number | null;
  /** The service's bands with a wait rate; undefined until read (or when the read failed). */
  bands?: WaitRateBand[];
}

/**
 * The server's defaults when a rule cannot be read: COALESCE(free_wait_minutes, 5) and
 * get_platform_config_numeric('max_billable_wait_minutes', 20) in _wait_charge_for. The rate is
 * not known until it is read.
 */
export const DEFAULT_WAIT_RULES: WaitRules = { freeMinutes: 5, maxBillableMinutes: 20, serviceRate: undefined, bands: undefined };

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

/**
 * The rules from what the app read: service_type_configs.free_wait_minutes of the ride's service,
 * and platform_config.max_billable_wait_minutes (jsonb: a number, or a string with or without
 * quotes). The cap is rounded and kept at 0 or more, as the server casts it (GREATEST(0, ::integer)).
 */
export function waitRulesFrom(freeWaitMinutes: unknown, maxBillableRaw: unknown): WaitRules {
  const free = typeof freeWaitMinutes === 'number' && Number.isFinite(freeWaitMinutes)
    ? freeWaitMinutes
    : DEFAULT_WAIT_RULES.freeMinutes;
  const text = typeof maxBillableRaw === 'number' ? String(maxBillableRaw)
    : typeof maxBillableRaw === 'string' ? maxBillableRaw.replace(/"/g, '').trim()
      : '';
  const cap = text === '' ? NaN : Number(text);
  return {
    freeMinutes: free,
    maxBillableMinutes: Number.isFinite(cap) ? Math.max(0, Math.round(cap)) : DEFAULT_WAIT_RULES.maxBillableMinutes,
  };
}

function mmss(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function waitReading(
  arrivedAt: string | null | undefined,
  freeMinutes: number,
  nowMs: number,
  maxBillableMinutes: number = DEFAULT_WAIT_RULES.maxBillableMinutes,
): WaitReading {
  const at = arrivedAt ? Date.parse(arrivedAt) : NaN;
  if (!Number.isFinite(at)) return { kind: 'pending' };
  // A clock behind the server's would count from a negative time: start at 0.
  const elapsedS = Math.max(0, Math.floor((nowMs - at) / 1000));
  // As _wait_charge_for: whole minutes, billable = GREATEST(0, minutes - free), with free as read.
  const freeS = freeMinutes * 60;
  if (elapsedS < freeS) {
    return { kind: 'free', elapsed: mmss(elapsedS), freeLeft: mmss(freeS - elapsedS) };
  }
  // Whole minutes past the free ones, as the server counts them; it charges at most
  // maxBillableMinutes of them.
  const pastFreeMinutes = Math.max(0, Math.floor(elapsedS / 60) - freeMinutes);
  return { kind: 'charging', elapsed: mmss(elapsedS), pastFreeMinutes, capReached: pastFreeMinutes >= maxBillableMinutes };
}
