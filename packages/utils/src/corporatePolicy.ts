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

/** The kind a company's allowed list names this ride by: 'mensajeria' for a delivery. */
export function corporateRideKind(ride: { ride_mode?: string | null; service_type?: string | null }): string {
  return isCargoRide(ride) ? 'mensajeria' : (ride.service_type ?? '');
}

/** True when the company pays this kind of ride. An empty list pays every kind. */
export function corporateAllowsRide(
  allowed: readonly string[] | null | undefined,
  ride: { ride_mode?: string | null; service_type?: string | null },
): boolean {
  if (!allowed || allowed.length === 0) return true;
  return allowed.includes(corporateRideKind(ride));
}
