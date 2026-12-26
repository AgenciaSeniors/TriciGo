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
