// ============================================================
// TriciGo — the driver's "Cómo vas" numbers (TG-97)
// Pure helpers for driverService.getDriverStats.
// ============================================================

import { EXEMPT_CANCELLATION_REASONS } from '@tricigo/types';

/**
 * offer_ttl_seconds when platform_config has no usable value: the same fallback dispatch_ride uses
 * (00524). The configured value is 60 (00526).
 */
export const DEFAULT_OFFER_TTL_S = 30;

/** The free-text reasons cancel_ride exempts: the codes, plus the old app's 'passenger_no_show'. */
const EXEMPT_CANCELLATION_TEXTS: readonly string[] = [...EXEMPT_CANCELLATION_REASONS, 'passenger_no_show'];

/**
 * A cancellation cancel_ride does not hold against whoever cancels (00486): the passenger did not
 * show up or left, a breakdown, safety, an emergency. The driver's old app sends the free-text
 * 'passenger_no_show' without a code. Such a cancellation is not counted in "Cancelas" either.
 */
export function isExemptCancellation(reason: string | null | undefined, reasonCode: string | null | undefined): boolean {
  const exempt: readonly string[] = EXEMPT_CANCELLATION_REASONS;
  return (
    (reasonCode != null && exempt.includes(reasonCode)) ||
    (reason != null && EXEMPT_CANCELLATION_TEXTS.includes(reason))
  );
}

/**
 * PostgREST `or` filter that matches the same rows as isExemptCancellation. The driver's
 * cancellations are counted on the server (count=exact, head) because a select returns at most
 * max_rows rows (1000): counting the rows it returned undercounted a driver with more (TG-97,
 * cross-review R1). A NULL reason or code matches nothing, as in isExemptCancellation.
 */
export function exemptCancellationOrFilter(): string {
  const codes: readonly string[] = EXEMPT_CANCELLATION_REASONS;
  for (const value of EXEMPT_CANCELLATION_TEXTS) {
    // Plain values need no quoting inside in.(...); anything else would change the filter.
    if (!/^[a-z_]+$/.test(value)) throw new Error(`unexpected cancellation reason: ${value}`);
  }
  return `cancellation_reason_code.in.(${codes.join(',')}),cancellation_reason.in.(${EXEMPT_CANCELLATION_TEXTS.join(',')})`;
}

/**
 * Completion and cancellation rates over the trips that ended with this driver at the wheel and
 * were his to finish: the ones he completed and the ones he canceled himself (not an exempt one,
 * see isExemptCancellation). A trip the rider, an admin or the system canceled counts against
 * nobody, so it stays out of both. The two add up to 100 %, and match the 30-day trend of
 * /profile/performance (canceled / (completed + canceled), 00729).
 */
export function tripRates(counts: { completed: number; canceledByDriver: number }): {
  completionRate: number;
  cancellationRate: number;
} {
  const completed = Math.max(0, counts.completed);
  const canceled = Math.max(0, counts.canceledByDriver);
  const total = completed + canceled;
  if (total === 0) return { completionRate: 0, cancellationRate: 0 };
  return { completionRate: completed / total, cancellationRate: canceled / total };
}

export interface AcceptedOfferTimes {
  offered_at: string;
  expires_at: string;
  responded_at: string;
}

/**
 * Average seconds between an offer reaching the driver and his acceptance.
 *
 * A re-armed offer (the dispatch retry in 00524, a fare raise in 00708, support in 00628) keeps its
 * first offered_at and gets a new expires_at, so responded_at − offered_at would count the minutes
 * before the push he actually answered. Only offers whose window is one dispatch TTL (with a few
 * seconds of slack) are measured; the rest are skipped. An offer answered after it expired was not
 * his answer: support's "Asignar directo" (00628) marks any still-pending offer accepted, and the
 * expiry job runs only once a minute, while accept_ride_v2 refuses an expired offer. Null when
 * nothing is measurable.
 */
export function averageOfferResponseSeconds(
  offers: AcceptedOfferTimes[],
  ttlSeconds: number,
): number | null {
  const ttl = Number.isFinite(ttlSeconds) && ttlSeconds > 0 ? ttlSeconds : DEFAULT_OFFER_TTL_S;
  const maxWindowMs = (ttl + 5) * 1000;
  let total = 0;
  let n = 0;
  for (const offer of offers) {
    const offered = Date.parse(offer.offered_at);
    const expires = Date.parse(offer.expires_at);
    const responded = Date.parse(offer.responded_at);
    if (!Number.isFinite(offered) || !Number.isFinite(expires) || !Number.isFinite(responded)) continue;
    if (expires - offered > maxWindowMs) continue;
    if (responded > expires) continue;
    total += Math.max(0, (responded - offered) / 1000);
    n += 1;
  }
  return n === 0 ? null : Math.round(total / n);
}
