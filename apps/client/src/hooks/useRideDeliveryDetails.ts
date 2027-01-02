import { useEffect, useState } from 'react';
import { deliveryService, type DeliveryDetails } from '@tricigo/api';
import { isDeliveryRide } from '@/lib/deliveryCopy';

/** Wait before reading again after a failed read (no network, a 5xx). */
export const DELIVERY_DETAILS_RETRY_MS = 5_000;

/**
 * The package and recipient of a delivery (ride_mode = 'cargo'), or null for a passenger
 * ride, while it loads, or when the row cannot be read. Never blocks the screen: the
 * searching card and the active ride show the delivery rows only when this answered (TG-107).
 *
 * A failed read is tried again every DELIVERY_DETAILS_RETRY_MS while the screen is up
 * (cross-review of #1505, R2): read once, a first read lost to the network left the package
 * and the recipient out for the whole search. An answer without a row is not retried: since
 * 00733 the ride and its delivery row are created together.
 */
export function useRideDeliveryDetails(
  ride: { id?: string | null; ride_mode?: string | null } | null | undefined,
): DeliveryDetails | null {
  const rideId = ride?.id ?? null;
  const isDelivery = isDeliveryRide(ride);
  const [details, setDetails] = useState<DeliveryDetails | null>(null);

  useEffect(() => {
    setDetails(null);
    if (!rideId || !isDelivery) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const read = () => {
      deliveryService.getDeliveryDetails(rideId)
        .then((dd) => { if (!cancelled && dd) setDetails(dd); })
        .catch(() => {
          if (!cancelled) retry = setTimeout(read, DELIVERY_DETAILS_RETRY_MS);
        });
    };
    read();
    return () => {
      cancelled = true;
      if (retry) clearTimeout(retry);
    };
  }, [rideId, isDelivery]);

  return details;
}
