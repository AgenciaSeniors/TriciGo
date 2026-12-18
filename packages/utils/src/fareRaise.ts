/**
 * "Sube tu oferta" (TG-34, migration 00708): the amounts and the card state, shared by the rider
 * app and the web. The server (raise_ride_fare) decides; this only shows what it will accept.
 */
export interface FareRaiseConfig {
  stepsPct: number[];
  maxPct: number;
  afterS: number;
  minIntervalS: number;
}

export const DEFAULT_FARE_RAISE_CONFIG: FareRaiseConfig = { stepsPct: [10, 20, 30], maxPct: 50, afterS: 45, minIntervalS: 30 };

export interface FareRaiseOption {
  stepPct: number;
  /** What the rider adds to today's fare. */
  addCup: number;
  newFareCup: number;
}

/**
 * The steps from platform_config.fare_raise_steps_pct: a jsonb array, or the text the admin panel
 * saves ("10, 20, 30" or "[10, 20, 30]"). Each step is a whole percentage from 1 to 100. null when
 * the value cannot be read, so the card stays off instead of offering steps the server refuses.
 */
export function parseFareRaiseSteps(value: unknown): number[] | null {
  let items: unknown[];
  if (Array.isArray(value)) {
    items = value;
  } else if (typeof value === 'string') {
    const text = value.replace(/[[\]\s]/g, '');
    if (text === '') return null;
    items = text.split(',').map((part) => (/^\d+$/.test(part) ? Number(part) : NaN));
  } else {
    return null;
  }
  if (items.length === 0) return null;
  const steps: number[] = [];
  for (const item of items) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item < 1 || item > 100) return null;
    if (!steps.includes(item)) steps.push(item);
  }
  return steps;
}

/** Same rounding as the server's _fare_raise_amount. */
export function fareRaiseAmount(baseCup: number, totalPct: number): number {
  return Math.round((Math.max(baseCup, 0) * Math.max(totalPct, 0)) / 100);
}

/** The steps the rider can still take, computed on the fare before any raise. */
export function fareRaiseOptions(
  ride: { fareCup: number; raisePct: number; raiseCup: number },
  config: FareRaiseConfig,
): FareRaiseOption[] {
  const base = ride.fareCup - ride.raiseCup;
  return config.stepsPct
    .filter((step) => ride.raisePct + step <= config.maxPct)
    .map((step) => {
      const newFareCup = base + fareRaiseAmount(base, ride.raisePct + step);
      return { stepPct: step, addCup: newFareCup - ride.fareCup, newFareCup };
    });
}

export type FareRaiseCardState = 'hidden' | 'options' | 'cooldown' | 'maxed';

export function fareRaiseCardState(
  input: {
    enabled: boolean;
    status: string;
    hasDriver: boolean;
    /** Not corporate, not split, paid in cash, TriciCoin or mixed. */
    eligible: boolean;
    /** When the search started, by the server's clock. */
    startedAtMs: number;
    raisedAtMs: number | null;
    raisePct: number;
    nowMs: number;
  },
  config: FareRaiseConfig,
): FareRaiseCardState {
  if (!input.enabled || input.status !== 'searching' || input.hasDriver || !input.eligible) return 'hidden';
  if (input.nowMs < input.startedAtMs + config.afterS * 1000) return 'hidden';
  if (input.raisePct >= config.maxPct || !config.stepsPct.some((s) => input.raisePct + s <= config.maxPct)) return 'maxed';
  if (input.raisedAtMs !== null && input.nowMs < input.raisedAtMs + config.minIntervalS * 1000) return 'cooldown';
  return 'options';
}

/** Whether a ride can be raised at all, from the fields both apps have. */
export function fareRaiseEligible(ride: {
  payment_method?: string | null;
  corporate_account_id?: string | null;
  is_split?: boolean | null;
}): boolean {
  return !ride.corporate_account_id && !ride.is_split && ['cash', 'tricicoin', 'mixed'].includes(ride.payment_method ?? '');
}
