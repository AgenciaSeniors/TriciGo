// ============================================================
// TriciGo — which rides a company pays (TG-9 point 11)
//
// corporate_accounts.allowed_service_types lists the kinds of ride a company
// pays: passenger service slugs ('moto_standard', 'auto_standard'...) and
// 'mensajeria' for deliveries. A delivery is stored with the slug of the
// vehicle that carries it, so comparing the slug made a company that allowed
// only "Mensajería" refuse its own deliveries, and one that allowed "Moto" pay
// deliveries by moto. The server applies the same rule
// (tg_rides_validate_corporate, 00722).
// ============================================================

import { isCargoRide } from './delivery';
import { utcIsoToHavanaLocal } from './date';

/** The kinds a company can choose, in the order its policy form shows them. */
export const CORPORATE_RIDE_KINDS = [
  'triciclo_basico', 'triciclo_premium',
  'moto_standard', 'auto_standard', 'auto_confort', 'mensajeria',
] as const;

/**
 * A saved list with the names above. The forms up to 1.8.1 also offer "Triciclo Cargo"
 * ('triciclo_cargo'), a service nobody can ask for: a company that ticked only that had every
 * ride refused, its deliveries too. It means deliveries, so it counts as 'mensajeria'.
 */
export function corporateAllowedKinds(allowed: readonly string[] | null | undefined): string[] {
  return [...new Set((allowed ?? []).map((kind) => (kind === 'triciclo_cargo' ? 'mensajeria' : kind)))];
}

/** The kind a company's allowed list names this ride by: 'mensajeria' for a delivery. */
export function corporateRideKind(ride: { ride_mode?: string | null; service_type?: string | null }): string {
  return isCargoRide(ride) ? 'mensajeria' : (ride.service_type ?? '');
}

/** True when the company pays this kind of ride. An empty list pays every kind. */
export function corporateAllowsRide(
  allowed: readonly string[] | null | undefined,
  ride: { ride_mode?: string | null; service_type?: string | null },
): boolean {
  const kinds = corporateAllowedKinds(allowed);
  return kinds.length === 0 || kinds.includes(corporateRideKind(ride));
}

/** What a company sets about the rides it pays (corporate_accounts). Zero, or no hours: no limit. */
export interface CorporateLimits {
  per_ride_cap_trc: number;
  monthly_budget_trc: number;
  current_month_spent: number;
  allowed_service_types: readonly string[] | null;
  allowed_hours_start: string | null;
  allowed_hours_end: string | null;
}

export type CorporateRefusal =
  | 'SERVICE_TYPE_NOT_ALLOWED'
  | 'DELIVERY_NOT_ALLOWED'
  | 'EXCEEDS_RIDE_CAP'
  | 'EXCEEDS_MONTHLY_BUDGET'
  | 'OUTSIDE_ALLOWED_HOURS';

/**
 * Why a company would not pay this ride, by its own limits, or null. The rider app says it before the
 * request, and createRide asks it again with the limits of that moment (TG-486). The server has the
 * last word: only it knows the balance and what the rides under way will take of the budget.
 *
 * `fareTrc` is the whole price, stops included and discounts not taken off, which is what the server
 * compares. `at` is when the ride is for: its hour is read on Cuba's clock, and a ride booked now for
 * tomorrow is not judged by the hour it is now.
 */
export function corporateRideRefusal(
  company: CorporateLimits,
  ride: { service_type: string; ride_mode?: string | null; fareTrc: number; at: number },
): CorporateRefusal | null {
  if (!corporateAllowsRide(company.allowed_service_types, ride)) {
    return corporateRideKind(ride) === 'mensajeria' ? 'DELIVERY_NOT_ALLOWED' : 'SERVICE_TYPE_NOT_ALLOWED';
  }
  if (company.per_ride_cap_trc > 0 && ride.fareTrc > company.per_ride_cap_trc) return 'EXCEEDS_RIDE_CAP';
  if (company.monthly_budget_trc > 0 && ride.fareTrc > company.monthly_budget_trc - company.current_month_spent) {
    return 'EXCEEDS_MONTHLY_BUDGET';
  }
  // The columns are TIME: '08:00:00'.
  const from = company.allowed_hours_start?.slice(0, 5);
  const until = company.allowed_hours_end?.slice(0, 5);
  if (from && until) {
    const hour = utcIsoToHavanaLocal(new Date(ride.at).toISOString()).slice(11);
    // Until after midnight: '20:00' to '06:00'.
    const inside = from <= until ? hour >= from && hour <= until : hour >= from || hour <= until;
    if (!inside) return 'OUTSIDE_ALLOWED_HOURS';
  }
  return null;
}

/**
 * Longest comment a company request may carry (TG-234, R3).
 * submit_corporate_client_request (00791) refuses a request whose JSON text
 * is longer than 8000 characters. In that text the worst character a comment
 * can hold, a control character, takes 6 (\u0001), and a quote or a line
 * break takes 2. The other fields take under 600 even with the largest
 * ride count. Including 200 contact characters (00796),
 * 6 × (1000 + 200) + 600 = 7800, below the 8000 limit.
 */
export const CORPORATE_REQUEST_COMMENT_MAX = 1000;

/** The most monthly rides a company request takes. */
export const CORPORATE_REQUEST_RIDES_MAX = 999_999;

/**
 * What the monthly rides field of a company request keeps of the typed text:
 * its digits. «1.500» is 1500 in Spanish, and Number() read 1.5, which the
 * service refuses with a text in one language (TG-251).
 */
export function corporateRequestRidesText(text: string): string {
  return text.replace(/\D/g, '');
}

/** True for a number over the limit: the form says so, and never sends another one in its place. */
export function corporateRequestRidesTooMany(rides: string): boolean {
  return Number(rides) > CORPORATE_REQUEST_RIDES_MAX;
}

/** True when the comment, trimmed as it is sent, is over the limit. */
export function corporateRequestCommentTooLong(comment: string): boolean {
  return comment.trim().length > CORPORATE_REQUEST_COMMENT_MAX;
}
