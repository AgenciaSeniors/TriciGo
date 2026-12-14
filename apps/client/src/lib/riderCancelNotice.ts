/** The successful rider cancellation notice, for a ride or a delivery (TG-114). */
import i18next from 'i18next';
import type { Ride } from '@tricigo/types';
import { isDeliveryRide } from '@/lib/deliveryCopy';

export interface RiderCancelNotice {
  text1: string;
  text2: string;
}

/** "Viaje cancelado", or "Envío cancelado" for a delivery. */
export function riderCancelNotice(ride: Pick<Ride, 'ride_mode'>): RiderCancelNotice {
  const section = isDeliveryRide(ride) ? 'delivery_trip' : 'ride';
  return {
    text1: i18next.t(`rider:${section}.rider_canceled_title`),
    text2: i18next.t(`rider:${section}.rider_canceled_msg`),
  };
}
