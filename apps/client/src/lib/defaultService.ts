/**
 * TG-106: the vehicle the booking selects before the rider taps one.
 *
 * "Triciclo · Económico" came selected on every trip while the moto was 45 %
 * cheaper for the same route. The booking now selects the vehicle the rider
 * used last, or else the cheapest one with seats for everyone.
 */

import type { ServiceTypeSlug } from '@tricigo/types';
import { fitsPassengers, MAX_SEATS } from '@tricigo/utils';

/** The passenger vehicles the booking may choose on its own, cheapest-first on a tie. */
export const DEFAULTABLE_SERVICES = ['moto_standard', 'triciclo_basico', 'auto_standard', 'auto_confort'] as const;
export type DefaultableService = (typeof DEFAULTABLE_SERVICES)[number];

export function isDefaultableService(slug: string | null | undefined): slug is DefaultableService {
  return !!slug && (DEFAULTABLE_SERVICES as readonly string[]).includes(slug);
}

function priceOf(prices: PriceMap, slug: DefaultableService): number | null {
  const p = prices[slug];
  return typeof p === 'number' && Number.isFinite(p) && p > 0 ? p : null;
}

export type PriceMap = Partial<Record<ServiceTypeSlug, number | null | undefined>>;

/**
 * The last used vehicle if it has a price for this trip and seats for the
 * passengers; else the cheapest priced vehicle with seats for them. Never Moto
 * Deportiva (one pilot, its own card) nor a delivery. `null` while nothing
 * that fits has a price: the selection then stays as it is.
 */
export function pickDefaultService(input: {
  prices: PriceMap;
  lastUsed: string | null | undefined;
  passengers: number;
}): DefaultableService | null {
  const { prices, lastUsed, passengers } = input;
  if (isDefaultableService(lastUsed) && fitsPassengers(lastUsed, passengers) && priceOf(prices, lastUsed) !== null) {
    return lastUsed;
  }
  let best: DefaultableService | null = null;
  let bestPrice = Number.POSITIVE_INFINITY;
  for (const slug of DEFAULTABLE_SERVICES) {
    const p = priceOf(prices, slug);
    if (p === null || !fitsPassengers(slug, passengers)) continue;
    if (p < bestPrice) {
      best = slug;
      bestPrice = p;
    }
  }
  return best;
}

/**
 * The default vehicle as soon as it can no longer change, or `'wait'` while a
 * price still on its way could change it: the last used vehicle (when it fits)
 * is waiting for its price, or the cheapest one that fits is to be chosen and a
 * vehicle that fits is still being priced. Prices of vehicles that do not fit
 * do not matter. Otherwise what pickDefaultService picks (`null` when nothing
 * that fits has a price).
 */
export function decideDefaultService(input: {
  prices: PriceMap;
  pending: readonly string[];
  lastUsed: string | null | undefined;
  passengers: number;
}): DefaultableService | null | 'wait' {
  const { prices, pending, lastUsed, passengers } = input;
  if (isDefaultableService(lastUsed) && fitsPassengers(lastUsed, passengers)) {
    if (priceOf(prices, lastUsed) !== null) return lastUsed;
    if (pending.includes(lastUsed)) return 'wait';
  }
  if (DEFAULTABLE_SERVICES.some((slug) => fitsPassengers(slug, passengers) && pending.includes(slug))) return 'wait';
  return pickDefaultService({ prices, lastUsed, passengers });
}

/**
 * What the default vehicle allows the booking to do with the selection:
 * - `ready`: request it (the rider chose it and everyone fits, or the default
 *   for this trip and number of people is decided and it fits);
 * - `no_room`: the rider chose a vehicle without room for everyone, or no
 *   vehicle has room for them; the button is off and says so (TG-478);
 * - `wait`: the default can still change it, or is about to (a price on its
 *   way, or a decision not applied yet); the button prices nothing;
 * - `no_fit`: an automatic selection with no room for everyone, and no vehicle
 *   that fits has a price; the button offers to price the trip again.
 */
export type DefaultSelection = 'ready' | 'wait' | 'no_fit' | 'no_room';

export function defaultSelectionState(input: {
  chosen: boolean;
  decision: DefaultableService | null | 'wait';
  /** The default was decided for this trip and this number of people. */
  decided: boolean;
  selected: string;
  passengers: number;
}): DefaultSelection {
  const { chosen, decision, decided, selected, passengers } = input;
  if (!fitsPassengers(selected, passengers) && (chosen || passengers > MAX_SEATS)) return 'no_room';
  if (chosen) return 'ready';
  if (!decided && (decision === 'wait' || (decision !== null && decision !== selected))) return 'wait';
  if (!fitsPassengers(selected, passengers)) return 'no_fit';
  return 'ready';
}
