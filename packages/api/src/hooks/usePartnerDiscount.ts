import { useEffect, useState } from 'react';
import type { PartnerDiscount } from '@tricigo/types';
import { partnerPlaceService } from '../services/partner-place.service';

/**
 * The discount of the partner place at the destination (00559), for the price on screen. Without it
 * the quote was higher than the charge (TG-36). Only to show it: the server works out the one it
 * takes off from the ride's dropoff, and nothing here is sent. It is read again when the
 * destination, the fare or the kind of ride changes, and it is null until the answer for the fare
 * on screen arrives. A read that fails is "no discount": the rider pays less than shown, never more.
 *
 * `fareCup` is the fare the server discounts: without the stops (discountBaseCup).
 */
export function usePartnerDiscount(
  dropoff: { latitude: number; longitude: number } | null | undefined,
  fareCup: number,
  rideMode: 'passenger' | 'cargo',
): PartnerDiscount | null {
  const [read, setRead] = useState<{ key: string; discount: PartnerDiscount | null }>();
  const key = dropoff && fareCup > 0 ? [dropoff.latitude, dropoff.longitude, fareCup, rideMode].join(',') : null;

  useEffect(() => {
    if (!key || !dropoff) return;
    let current = true;
    partnerPlaceService.getDiscountForDropoff(dropoff.latitude, dropoff.longitude, fareCup, rideMode)
      .catch((): PartnerDiscount => ({ found: false }))
      .then((d) => { if (current) setRead({ key, discount: d.found ? d : null }); });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` holds every value the read uses.
  }, [key]);

  return read && read.key === key ? read.discount : null;
}
