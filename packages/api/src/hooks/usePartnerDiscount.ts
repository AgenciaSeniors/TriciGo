import { useEffect, useState } from 'react';
import type { PartnerDiscount } from '@tricigo/types';
import { partnerPlaceService } from '../services/partner-place.service';

/**
 * The discount of the partner place at the destination (00559), for the price on screen. Without it
 * the quote was higher than the charge (TG-36). Only to show it: the server works out the one it
 * takes off from the ride's dropoff, and nothing here is sent. It is read again when the
 * destination, the fare, the kind of ride or the quote changes. `quote` is the quote it goes with
 * (they renew while the screen is open), and an answer counts only for the quote it was asked for:
 * until this one's arrives it is null and the button says the whole fare, even at the same price. A
 * place that stopped being a partner would otherwise leave a promise the server does not keep.
 * A read that fails is "no discount": the rider never pays more than shown.
 *
 * `fareCup` is the fare the server discounts: without the stops (discountBaseCup).
 */
export function usePartnerDiscount(...args: Parameters<typeof usePartnerDiscountRead>): PartnerDiscount | null {
  return usePartnerDiscountRead(...args).discount;
}

/** How long the price waits for the partner place before going on without it. */
const PARTNER_WAIT_MS = 5000;

/**
 * The same, telling «there is none» from «the answer is still on its way» (TG-84). `pending` lasts
 * PARTNER_WAIT_MS at most: a line that does not answer must not hold the booking. A later answer
 * still counts. `unknown`: the wait is over, or the read failed, and nobody said whether the place
 * takes something off. It is not "it takes nothing": a code nobody asked for does not go then.
 */
export function usePartnerDiscountRead(
  dropoff: { latitude: number; longitude: number } | null | undefined,
  fareCup: number,
  rideMode: 'passenger' | 'cargo',
  quote: unknown,
): { discount: PartnerDiscount | null; pending: boolean; unknown: boolean } {
  const [read, setRead] = useState<{ key: string; quote: unknown; discount: PartnerDiscount | null; unknown: boolean }>();
  const key = dropoff && fareCup > 0 ? [dropoff.latitude, dropoff.longitude, fareCup, rideMode].join(',') : null;

  useEffect(() => {
    if (!key || !dropoff) return;
    let current = true;
    partnerPlaceService.getDiscountForDropoff(dropoff.latitude, dropoff.longitude, fareCup, rideMode)
      .catch((): PartnerDiscount => ({ found: false, unread: true }))
      .then((d) => { if (current) setRead({ key, quote, discount: d.found ? d : null, unknown: !!d.unread }); });
    const giveUp = setTimeout(() => {
      if (current) setRead((read) => (read?.key === key && read.quote === quote ? read : { key, quote, discount: null, unknown: true }));
    }, PARTNER_WAIT_MS);
    return () => { current = false; clearTimeout(giveUp); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` holds every value the read uses.
  }, [key, quote]);

  const landed = !!read && read.key === key && read.quote === quote;
  return { discount: landed ? read.discount : null, pending: key !== null && !landed, unknown: landed && read.unknown };
}
