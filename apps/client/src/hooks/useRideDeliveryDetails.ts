import { useEffect, useState } from 'react';
import { deliveryService, type DeliveryDetails } from '@tricigo/api';
import { isDeliveryRide } from '@/lib/deliveryCopy';

/**
 * The package and recipient of a delivery (ride_mode = 'cargo'), or null for a passenger
 * ride, while it loads, or when the row cannot be read. Never blocks the screen: the
 * searching card and the active ride show the delivery rows only when this answered (TG-107).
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
    deliveryService.getDeliveryDetails(rideId)
      .then((dd) => { if (!cancelled && dd) setDetails(dd); })
      .catch(() => { /* no delivery_details: the rows stay hidden */ });
    return () => { cancelled = true; };
  }, [rideId, isDelivery]);

  return details;
}
