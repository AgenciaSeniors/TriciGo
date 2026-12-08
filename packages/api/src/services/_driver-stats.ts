// ============================================================
// TriciGo — the driver's "Cómo vas" numbers (TG-97)
// Pure helpers for driverService.getDriverStats.
// ============================================================

/** offer_ttl_seconds when platform_config has no usable value (00526). */
export const DEFAULT_OFFER_TTL_S = 60;

/**
 * Completion and cancellation rates over the trips that ended with this driver at the wheel and
 * were his to finish: the ones he completed and the ones he canceled himself. A trip the rider, an
 * admin or the system canceled counts against nobody, so it stays out of both. The two add up to
 * 100 %, and match the 30-day trend of /profile/performance (canceled / (completed + canceled)).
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
 * seconds of slack) are measured; the rest are skipped. Null when nothing is measurable.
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
    total += Math.max(0, (responded - offered) / 1000);
    n += 1;
  }
  return n === 0 ? null : Math.round(total / n);
}
