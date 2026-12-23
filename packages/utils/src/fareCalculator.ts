
// ============================================================
// TriciGo — Fare Calculator (Pure Functions)
//
// Extracted from ride.service.ts so fare logic is testable
// without database dependencies.
// ============================================================

import { cubaTimeZone } from './date';

export interface FareParams {
  distanceKm: number;
  durationMin: number;
  baseFare: number;
  perKmRate: number;
  perMinRate: number;
  minimumFare: number;
}

export interface FareResult {
  /** Calculated fare before minimum enforcement */
  rawFare: number;
  /** Final fare (with minimum enforcement) */
  fare: number;
  /** Whether minimum fare was applied */
  minFareApplied: boolean;
}

export interface PricingRuleMatch {
  id: string;
  /** The band this one is a copy of (bicycle bands copy the moto's, 00780). */
  derived_from?: string | null;
  time_window_start?: string | null;
  time_window_end?: string | null;
  day_of_week?: number[] | null;
  base_fare_cup: number;
  per_km_rate_cup: number;
  per_minute_rate_cup: number;
  min_fare_cup: number;
  /** Waiting at the pickup. Null: the service's rate. */
  per_wait_minute_rate_cup?: number | null;
}

export interface DiscountParams {
  type: 'percentage' | 'fixed';
  value: number;
}

export interface FareRange {
  /** Minimum expected fare in CUP/TRC whole units */
  minFareCup: number;
  /** Maximum expected fare in CUP/TRC whole units */
  maxFareCup: number;
  /** Minimum expected fare in TRC (= CUP, 1:1 peg) */
  minFareTrc: number;
  /** Maximum expected fare in TRC (= CUP, 1:1 peg) */
  maxFareTrc: number;
  /** Minimum expected fare in USD */
  minFareUsd: number;
  /** Maximum expected fare in USD */
  maxFareUsd: number;
}

export interface FareRangeParams {
  /** Calculated fare in CUP/TRC whole units (after surge) */
  fareCup: number;
  /** Current surge multiplier (1.0 = no surge) */
  surgeMultiplier: number;
  /** Exchange rate: 1 USD = X CUP/TRC (from eltoque) */
  exchangeRate: number;
  /** Traffic variance factor (default 0.15 = ±15%) */
  trafficVariance?: number;
}

/**
 * Calculate base fare from distance and duration.
 * Formula: baseFare + (distanceKm × perKmRate) + (durationMin × perMinRate)
 * Applies minimum fare constraint.
 */
export function calculateBaseFare(params: FareParams): FareResult {
  const rawFare = Math.round(
    params.baseFare +
    params.distanceKm * params.perKmRate +
    params.durationMin * params.perMinRate,
  );

  const fare = Math.max(rawFare, params.minimumFare);
  return {
    rawFare,
    fare,
    minFareApplied: rawFare < params.minimumFare,
  };
}

// ── Cargo Fare (hourly pricing) ──────────────────────────────

export interface CargoFareParams {
  /** Estimated or actual duration in minutes */
  durationMin: number;
  /** Base fare (charged once) */
  baseFare: number;
  /** Rate per minute (= hourly rate / 60) */
  perMinRate: number;
  /** Minimum fare */
  minimumFare: number;
}

/**
 * Calculate cargo fare based on hourly pricing.
 * Charges per minute but rounds up to nearest hour for billing.
 * Minimum 1 hour.
 *
 * Formula: baseFare + ceil(durationMin / 60) * hourlyRate
 * where hourlyRate = perMinRate * 60
 */
export function calculateCargoFare(params: CargoFareParams): FareResult {
  const hours = Math.max(1, Math.ceil(params.durationMin / 60));
  const hourlyRate = params.perMinRate * 60;
  const rawFare = Math.round(params.baseFare + hours * hourlyRate);
  const fare = Math.max(rawFare, params.minimumFare);

  return {
    rawFare,
    fare,
    minFareApplied: rawFare < params.minimumFare,
  };
}

// ── Wait Time Penalty ────────────────────────────────────────

export interface WaitChargeParams {
  /** Total wait time in minutes (driver_arrived_at → pickup_at) */
  totalWaitMin: number;
  /** Free wait minutes before charges begin */
  freeMinutes: number;
  /** Rate per minute after free period (CUP) */
  perWaitMinRate: number;
}

export interface WaitChargeResult {
  /** Billable wait minutes (after free period) */
  billableMinutes: number;
  /** Total wait charge in CUP */
  charge: number;
}

/**
 * Calculate wait time charge.
 * Free period (e.g. 5 min) is not charged.
 * After that, each minute is charged at perWaitMinRate.
 */
export function calculateWaitCharge(params: WaitChargeParams): WaitChargeResult {
  const billableMinutes = Math.max(0, Math.floor(params.totalWaitMin) - params.freeMinutes);
  const charge = Math.round(billableMinutes * params.perWaitMinRate);
  return { billableMinutes, charge };
}

/**
 * Apply surge multiplier to a fare amount.
 */
export function applySurge(fare: number, multiplier: number): number {
  if (multiplier <= 0) return fare; // Safety: never reduce below original
  return Math.round(fare * multiplier);
}

/**
 * Calculate discount amount from a fare.
 * Returns the discount amount (not the final fare).
 * Guaranteed non-negative and capped at the fare amount.
 */
export function calculateDiscount(fare: number, discount: DiscountParams): number {
  let amount: number;

  if (discount.type === 'percentage') {
    amount = Math.round((fare * discount.value) / 100);
  } else {
    amount = Math.round(discount.value);
  }

  // Clamp: never negative, never exceed fare
  return Math.max(0, Math.min(amount, fare));
}

/**
 * The order in which overlapping bands are tried: bands for certain days first,
 * then bands with a time window, then the rest; ties by COALESCE(derived_from, id).
 * The SQL readers use the same order (00780).
 *
 * The database returns the rows in no fixed order, so without this two services
 * could use different bands at the same hour. A band and its copy (the bicycle's
 * bands copy the moto's) have the same days, window and key, so both services
 * always use the same pair.
 */
export function orderPricingRules<
  T extends Pick<PricingRuleMatch, 'id' | 'derived_from' | 'time_window_start' | 'time_window_end' | 'day_of_week'>,
>(rules: readonly T[]): T[] {
  const rank = (rule: T) =>
    (rule.day_of_week && rule.day_of_week.length > 0 ? 0 : 2) + (rule.time_window_start && rule.time_window_end ? 0 : 1);
  const key = (rule: T) => rule.derived_from ?? rule.id;
  return [...rules].sort((a, b) => rank(a) - rank(b) || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

/**
 * Find the first matching pricing rule based on current time and day.
 * Rows from the database go through orderPricingRules first.
 *
 * @param rules - Active pricing rules
 * @param currentHour - Current time as "HH:MM" (24h format)
 * @param currentDay - Day of week (0=Sunday, 6=Saturday)
 * @returns The first matching rule, or null if none match
 */
/** "HH:MM" or "HH:MM:SS" as "HH:MM:SS", so the two forms compare as times and not as text. */
function asClock(t: string): string {
  return t.length === 5 ? `${t}:00` : t;
}

export function matchPricingRule(
  rules: PricingRuleMatch[],
  currentHour: string,
  currentDay: number,
): PricingRuleMatch | null {
  // The database returns the windows as "HH:MM:SS" and the caller gives "HH:MM": as text "12:00" is
  // before "12:00:00", and the band that starts at 12:00 was missed for its first minute (TG-4,
  // Codex review of #1551).
  const now = asClock(currentHour);
  for (const rule of rules) {
    // Check time window (supports overnight windows like "22:00"-"06:00")
    if (rule.time_window_start && rule.time_window_end) {
      const start = asClock(rule.time_window_start);
      const end = asClock(rule.time_window_end);
      if (start <= end) {
        // Normal window (e.g., "08:00"-"20:00")
        if (now < start || now >= end) {
          continue;
        }
      } else {
        // Overnight window (e.g., "22:00"-"06:00")
        if (now < start && now >= end) {
          continue;
        }
      }
    }
    // Check day of week
    if (rule.day_of_week && rule.day_of_week.length > 0) {
      if (!rule.day_of_week.includes(currentDay)) {
        continue;
      }
    }
    return rule;
  }
  return null;
}

/**
 * Calculate fare range (min-max) considering traffic variance and surge.
 *
 * - Min: fare × (1 - variance) — optimistic (less traffic)
 * - Max: fare × (1 + variance) — pessimistic (more traffic)
 * - If surge > 1, max also factors in surge ceiling
 *
 * Since 1 TRC = 1 CUP, TRC values equal CUP values.
 * USD conversion uses the exchange rate (1 USD = X CUP/TRC).
 *
 * @returns Range in CUP, TRC (same), and USD
 */
export function calculateFareRange(params: FareRangeParams): FareRange {
  const variance = params.trafficVariance ?? 0.15;
  const { fareCup, surgeMultiplier, exchangeRate } = params;

  const minFareCup = Math.round(fareCup * (1 - variance));
  // Max considers both traffic variance and potential surge increase
  const surgeBoost = surgeMultiplier > 1 ? 1.0 + (surgeMultiplier - 1.0) * 0.5 : 1.0;
  const maxFareCup = Math.round(fareCup * (1 + variance) * surgeBoost);

  // TRC = CUP (1:1 peg)
  // USD = CUP / exchangeRate
  const toUsd = (cup: number): number => {
    if (exchangeRate <= 0) return 0;
    return Math.round((cup / exchangeRate) * 100) / 100; // 2 decimal places
  };

  return {
    minFareCup,
    maxFareCup,
    minFareTrc: minFareCup, // 1:1 peg
    maxFareTrc: maxFareCup, // 1:1 peg
    minFareUsd: toUsd(minFareCup),
    maxFareUsd: toUsd(maxFareCup),
  };
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * The wall clock matchPricingRule needs ("HH:MM" and day of week, 0 = Sunday), read in an IANA
 * time zone. Without a zone it reads the device clock, which is what the rider app has always
 * done: phones in Cuba run on Havana time. Support re-quotes a ride from a browser that can be
 * anywhere, so it passes cubaTimeZone(), the zone the estimate snapshot uses (00299, 00628).
 */
export function pricingClock(date: Date, timeZone?: string): { hhmm: string; day: number } {
  if (!timeZone) {
    return {
      hhmm: `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`,
      day: date.getDay(),
    };
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return { hhmm: `${part('hour')}:${part('minute')}`, day: WEEKDAYS.indexOf(part('weekday')) };
}

/** Whether this device's clock reads Cuba's hour: then "(Cuba time)" next to an hour adds nothing. */
export function deviceOnCubaTime(now: Date = new Date()): boolean {
  return pricingClock(now).hhmm === pricingClock(now, cubaTimeZone(now)).hhmm;
}

/**
 * The quote for the kind of ride being booked (00725). A delivery keeps its
 * vehicle's price, so when a zone minimum (the airport) lifted the passenger
 * quote, a delivery reads the copy without it. Every other quote is the same
 * for both.
 */
export function estimateForRideMode<T extends { delivery_estimate?: T }>(
  estimate: T | null | undefined,
  isDelivery: boolean,
): T | null | undefined {
  if (!estimate || !isDelivery) return estimate;
  return estimate.delivery_estimate ?? estimate;
}

/**
 * The fare the server applies promo, partner and shared-ride discounts to
 * (00633): the quote without the stops surcharge. A ride with stops is created
 * at the direct fare and the server adds the stops afterwards, so every
 * discount preview must start from here for the shown price to be the price
 * charged.
 */
export function discountBaseCup(
  estimate: { estimated_fare_cup: number; stops_surcharge_cup?: number } | null | undefined,
): number {
  if (!estimate) return 0;
  return Math.max(estimate.estimated_fare_cup - (estimate.stops_surcharge_cup ?? 0), 0);
}
