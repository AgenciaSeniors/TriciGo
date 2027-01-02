// ============================================================
// The ride events of the web, with the apps' names and properties (TG-16).
//
// The passenger app sends them from apps/client (useRide.ts,
// RideCompleteView.tsx); the web sends the same ones from /book and /track so
// PostHog counts a ride the same way wherever it was asked for. PostHog's own
// $lib property tells web from app. trackEvent does nothing until the visitor
// accepts the analytics in the cookie banner (lib/webAnalytics.ts).
// ============================================================

import { trackEvent } from '@tricigo/utils/analytics';

/** /book, after the ride is created (apps/client useRide.ts). */
export function trackRideRequested(p: { rideId: string; serviceType: string; paymentMethod: string; hasPromo: boolean }): void {
  trackEvent('ride_requested', {
    ride_id: p.rideId,
    service_type: p.serviceType,
    payment_method: p.paymentMethod,
    has_promo: p.hasPromo,
  });
}

/** /book, when the rider applies a code; not when the signup code is applied on its own. */
export function trackPromoApplied(code: string, discount: number): void {
  trackEvent('promo_applied', { code, discount });
}

/** /track, after the rider cancels (apps/client useRide.ts). */
export function trackRideCanceled(
  rideId: string,
  reason: string,
  /** 'unknown': the ride is canceled and the answer that said it was lost (TG-507). */
  impact: { rating_penalized?: boolean; stars_after?: number | null } | 'unknown' | null | undefined,
): void {
  trackEvent('ride_canceled', {
    ride_id: rideId,
    reason,
    rating_penalized: impact === 'unknown' ? null : impact?.rating_penalized ?? false,
    stars_after: impact === 'unknown' ? null : impact?.stars_after ?? null,
  });
}

/** /track, after the rider rates the driver (apps/client RideCompleteView.tsx). */
export function trackRideRated(rideId: string, rating: number): void {
  trackEvent('ride_rated', { ride_id: rideId, rating });
}
