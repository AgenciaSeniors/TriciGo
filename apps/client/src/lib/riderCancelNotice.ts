/**
 * The notice after the rider cancels (TG-114).
 *
 * `cancelRide` (useRide) reports only two outcomes itself: a rating drop and a
 * ride the server had already closed. A plain cancel, while searching or with a
 * driver on the way, took the rider back home without a word. The cancel
 * buttons call `cancelRideWithNotice`, which says the ride (or the delivery)
 * was canceled.
 */
import i18next from 'i18next';
import Toast from 'react-native-toast-message';
import type { Ride } from '@tricigo/types';
import { useRideStore } from '@/stores/ride.store';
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

/**
 * Runs the rider's cancel and shows the notice once it went through.
 *
 * It went through when the cancel clears the ride from the store: `cancelRide`
 * does that only after the server canceled it (or had already closed it), and
 * leaves the ride in place when the cancel failed. The notice is shown at that
 * moment, so a notice `cancelRide` shows right after (the rating drop, the ride
 * that was already closed) replaces it: the toast shows only the last one.
 */
export async function cancelRideWithNotice(
  cancel: (reason: string) => Promise<void>,
  reason: string,
): Promise<void> {
  const ride = useRideStore.getState().activeRide;
  if (!ride) {
    await cancel(reason);
    return;
  }
  const notice = riderCancelNotice(ride);
  let shown = false;
  const unsubscribe = useRideStore.subscribe((state) => {
    if (shown || state.activeRide?.id === ride.id) return;
    shown = true;
    Toast.show({ type: 'info', ...notice });
  });
  try {
    await cancel(reason);
  } finally {
    unsubscribe();
  }
}
