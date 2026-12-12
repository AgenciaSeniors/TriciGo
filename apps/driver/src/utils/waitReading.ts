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

export interface WaitRules {
  freeMinutes: number;
  maxBillableMinutes: number;
}

/**
 * The server's defaults when a rule cannot be read: COALESCE(free_wait_minutes, 5) and
 * get_platform_config_numeric('max_billable_wait_minutes', 20) in _wait_charge_for.
 */
export const DEFAULT_WAIT_RULES: WaitRules = { freeMinutes: 5, maxBillableMinutes: 20 };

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
  const freeS = Math.max(0, freeMinutes) * 60;
  if (elapsedS < freeS) {
    return { kind: 'free', elapsed: mmss(elapsedS), freeLeft: mmss(freeS - elapsedS) };
  }
  // Whole minutes past the free ones, as the server counts them; it charges at most
  // maxBillableMinutes of them.
  const pastFreeMinutes = Math.max(0, Math.floor(elapsedS / 60) - Math.max(0, freeMinutes));
  return { kind: 'charging', elapsed: mmss(elapsedS), pastFreeMinutes, capReached: pastFreeMinutes >= maxBillableMinutes };
}
