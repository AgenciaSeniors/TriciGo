/**
 * TG-106: the vehicle the booking selects before the rider taps one.
 *
 * "Triciclo · Económico" came selected on every trip while the moto was 45 %
 * cheaper for the same route. The booking now selects the vehicle the rider
 * used last, or else the cheapest one with seats for everyone.
 */

import type { ServiceTypeSlug } from '@tricigo/types';

/** The passenger vehicles the booking may choose on its own, cheapest-first on a tie. */
export const DEFAULTABLE_SERVICES = ['moto_standard', 'triciclo_basico', 'auto_standard', 'auto_confort'] as const;
export type DefaultableService = (typeof DEFAULTABLE_SERVICES)[number];

/**
 * Seats per vehicle, as the booking sheet tells the rider ("Hasta 6 personas"). A triciclo with
 * fewer seats does not get the ride: dispatch compares the people with each vehicle (00861).
 */
export const SERVICE_SEATS: Record<DefaultableService, number> = {
  moto_standard: 1,
  triciclo_basico: 6,
  auto_standard: 4,
  auto_confort: 4,
};

/** The most people any vehicle takes. */
export const MAX_SEATS = Math.max(...Object.values(SERVICE_SEATS));

export function isDefaultableService(slug: string | null | undefined): slug is DefaultableService {
  return !!slug && (DEFAULTABLE_SERVICES as readonly string[]).includes(slug);
}

function fits(slug: DefaultableService, passengers: number): boolean {
  return SERVICE_SEATS[slug] >= Math.max(1, passengers || 1);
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
  if (isDefaultableService(lastUsed) && fits(lastUsed, passengers) && priceOf(prices, lastUsed) !== null) {
    return lastUsed;
  }
  let best: DefaultableService | null = null;
  let bestPrice = Number.POSITIVE_INFINITY;
  for (const slug of DEFAULTABLE_SERVICES) {
    const p = priceOf(prices, slug);
    if (p === null || !fits(slug, passengers)) continue;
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
  if (isDefaultableService(lastUsed) && fits(lastUsed, passengers)) {
    if (priceOf(prices, lastUsed) !== null) return lastUsed;
    if (pending.includes(lastUsed)) return 'wait';
  }
  if (DEFAULTABLE_SERVICES.some((slug) => fits(slug, passengers) && pending.includes(slug))) return 'wait';
  return pickDefaultService({ prices, lastUsed, passengers });
}

/** Whether everyone fits in the vehicle. Only the passenger vehicles have a seat count here. */
export function fitsPassengers(slug: string | null | undefined, passengers: number): boolean {
  // Moto Deportiva is never a default, but it is a moto: one seat.
  if (slug === 'moto_deportiva') return fits('moto_standard', passengers);
  return !isDefaultableService(slug) || fits(slug, passengers);
}

/**
 * TG-478: why the vehicle cannot be requested, or null when everyone fits:
 * `any`, no vehicle takes that many people (another vehicle does not help);
 * otherwise the vehicle whose seats fall short. A triciclo takes the
 * maximum, so it only falls short together with every other vehicle.
 */
export function noRoomReason(slug: string | null | undefined, passengers: number): 'any' | 'moto' | 'auto' | null {
  if (fitsPassengers(slug, passengers)) return null;
  if (passengers > MAX_SEATS) return 'any';
  return slug === 'moto_standard' || slug === 'moto_deportiva' ? 'moto' : 'auto';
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
