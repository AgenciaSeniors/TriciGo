/**
 * Rider trip-feedback effects: haptics, sounds, toasts, local notifications
 * and analytics for one ride status transition.
 *
 * Extracted from useRide.ts so this logic is reachable by tests: apps/client
 * has no React renderer, so anything that only exists inside a hook body is
 * untestable. These are plain functions on purpose.
 */
import i18next from 'i18next';
import * as Notifications from 'expo-notifications';
import Toast from 'react-native-toast-message';
import { rideService, serverNowMs } from '@tricigo/api';
import { formatRideAmount, isCompanyChargeUnknown, playSound, rideAmountsInTriciCoin, trackEvent, triggerHaptic } from '@tricigo/utils';
import { invalidatePredictionCache } from '@/services/predictionCache';
import { scheduleLocalNotification } from '@/services/push.service';
import { useRideStore } from '@/stores/ride.store';
import { isDeliveryRide, rideCopyKey } from '@/lib/deliveryCopy';
import { riderCancelNotice } from '@/lib/riderCancelNotice';
import type { Ride } from '@tricigo/types';
import type { RideWithRedispatch } from '@tricigo/api/services/ride';


/**
 * Set while the rider's OWN cancel is in flight, so the watcher below does
 * not also announce the cancellation the rider just asked for. Expires on
 * its own — never cleared — so a failed cancel can't wedge it permanently.
 */
let riderCancelInFlightUntil = 0;

/** The ride whose cancellation the watcher kept quiet while the rider's own cancel was in flight. */
let mutedCancelRideId: string | null = null;

/** Per ride, until when the watcher keeps quiet about its cancellation (several rides, TG-10). */
const mutedCancellationByRide = new Map<string, number>();

/** Mute the watcher's cancellation announcement for the next `ms`, for every ride or just `rideId`. */
export function muteCancelAnnouncementFor(ms: number, rideId?: string): void {
  if (!rideId) {
    riderCancelInFlightUntil = Date.now() + ms;
    return;
  }
  mutedCancellationByRide.set(rideId, Date.now() + ms);
  setTimeout(() => {
    if ((mutedCancellationByRide.get(rideId) ?? 0) <= Date.now()) mutedCancellationByRide.delete(rideId);
  }, ms);
}

/**
 * True once, when the watcher saw this ride canceled while the rider's own cancel was in flight and
 * kept quiet: the cancel then has to say it itself (TG-114, UX-04), or nobody does.
 */
export function takeMutedCancelAnnouncement(rideId: string): boolean {
  if (mutedCancelRideId !== rideId) return false;
  mutedCancelRideId = null;
  return true;
}

/** True while the rider's own cancel is still in flight. */
export function isRiderCancelInFlight(now: number = Date.now()): boolean {
  return now < riderCancelInFlightUntil;
}

/**
 * How old a cancellation can be and still be news (TG-80). The watcher only
 * runs while the app is in front, so a search the server reaped while the
 * phone was in a pocket is announced when the rider comes back. Coming back a
 * few minutes later, that tells them what happened. An hour later, with other
 * trips in between, "No encontramos conductor" had nothing to do with anything.
 */
export const CANCEL_NOTICE_MAX_AGE_MS = 15 * 60_000;

/** Is this cancellation recent enough to announce? Server clock, so a phone set an hour off does not decide. */
export function isFreshCancellation(ride: Pick<Ride, 'canceled_at'>, nowMs: number = serverNowMs()): boolean {
  if (!ride.canceled_at) return true;
  const at = Date.parse(ride.canceled_at);
  if (!Number.isFinite(at)) return true;
  return nowMs - at <= CANCEL_NOTICE_MAX_AGE_MS;
}

/**
 * The rider's in-app trip feedback for one status transition: haptics,
 * sounds, toasts, local notifications and analytics.
 *
 * There used to be TWO copies of this, and NEITHER could ever run:
 *   - one inside the 3s interval `confirmRide` starts, stored on a ref owned
 *     by SelectingView — and `confirmRide` itself unmounts it via
 *     `setFlowStep('searching')`, so its cleanup cleared the
 *     interval before its first tick;
 *   - one inside the `subscribeToRide` callback, which has been a documented
 *     no-op since BUG-277 (realtime was removed to free OkHttp sockets).
 *
 * So the passenger got NO in-app feedback for the entire trip — no "driver
 * assigned" sound, no arrival buzz, no payment toast — only the server push
 * from `trg_push_ride_status`. Both dead copies are gone; this is the single
 * live one, driven by useRideInit's 3s watcher. Keep it that way: a second
 * caller means every rider gets every toast twice.
 */
/** How the caller reads the driver card after an acceptance (TG-170 B3). */
export interface RideStatusEffectsOptions {
  /**
   * The watcher's shared driver-card read (createDriverDetailRetry): one read in flight per ride,
   * dropped after a logout, an account switch, a stopped watcher or another selected ride.
   */
  loadDriverDetail?: (ride: Ride) => void;
}

/**
 * What was charged and how, short enough for the one line a toast has. The end of the ride,
 * which opens with it, gives the two parts of a mixed payment and each person's in a split.
 */
function chargedLine(ride: Ride, fare: number): string {
  const amount = formatRideAmount(ride, fare);
  if (ride.is_split) return `${i18next.t('ride.split_ride_total', { ns: 'rider' })}: ${amount}`;
  // The amount already names how it was paid.
  if (rideAmountsInTriciCoin(ride)) return amount;
  const method = i18next.t(`ride.payment_method_${ride.payment_method ?? 'cash'}`, { ns: 'rider', defaultValue: '' });
  return method ? i18next.t('ride.payment_confirmed_body', { ns: 'rider', amount, method }) : amount;
}

export function fireRideStatusEffects(
  prevStatus: string | null | undefined,
  ride: Ride,
  options: RideStatusEffectsOptions = {},
): void {
  const status = ride.status;
  const notify = (title: string, body: string) => {
    const { guestRidesEnabled, trackingRideSlots } = useRideStore.getState();
    if (guestRidesEnabled || trackingRideSlots) return scheduleLocalNotification(title, body, ride.id);
    return scheduleLocalNotification(title, body);
  };
  // QA R9-05: a delivery's sender is usually not in the car, so the trip copy is wrong for them.
  const isDelivery = isDeliveryRide(ride);
  const copy = (key: string) => i18next.t(rideCopyKey(key, isDelivery), { ns: 'rider' });

  if (status === 'searching' && !ride.driver_id && (ride as RideWithRedispatch).driver_redispatch_at) {
    Toast.show({ type: 'info', text1: i18next.t('ride.driver_redispatch_notice', { ns: 'rider' }) });
  }

  if (status === 'accepted') {
    triggerHaptic('success');
    playSound('ride_accepted');
    Toast.show({ type: 'success', text1: i18next.t('ride.driver_assigned', { ns: 'rider' }) });
    notify(
      i18next.t('ride.driver_assigned', { ns: 'rider' }),
      i18next.t('ride.driver_assigned_body', { ns: 'rider' }),
    );
    // Pull the driver's details so the active-trip card can render name,
    // photo, plate and rating instead of an empty shell.
    if (ride.driver_id && options.loadDriverDetail) {
      options.loadDriverDetail(ride);
    } else if (ride.driver_id) {
      rideService.getRideWithDriver(ride.id).then((rwd) => {
        const held = useRideStore.getState().activeRide;
        if (rwd && held?.id === ride.id && held.driver_id === ride.driver_id && held.updated_at === ride.updated_at) {
          useRideStore.getState().setRideWithDriver(rwd);
        }
      }).catch(() => { /* retried on the next watcher tick */ });
    }
  }

  if (status === 'driver_en_route' && prevStatus === 'accepted') {
    triggerHaptic('light');
  }

  if (status === 'arrived_at_pickup') {
    triggerHaptic('success');
    setTimeout(() => triggerHaptic('medium'), 300);
    setTimeout(() => triggerHaptic('light'), 600);
    playSound('driver_arrived');
    notify(i18next.t('ride.driver_arrived_banner', { ns: 'rider' }), '');
  }

  if (status === 'in_progress' && prevStatus === 'arrived_at_pickup') {
    triggerHaptic('medium');
    playSound('ride_accepted');
    notify(
      copy('ride.trip_started_notif'),
      copy('ride.trip_started_body'),
    );
  }

  if (status === 'arrived_at_destination') {
    triggerHaptic('success');
    playSound('destination_arrived');
    notify(
      copy('ride.arrived_at_destination_title'),
      copy('ride.arrived_at_destination_body'),
    );
  }

  if (status === 'completed') {
    triggerHaptic('success');
    playSound('trip_completed');
    trackEvent('ride_completed', { ride_id: ride.id, service_type: ride.service_type });
    notify(copy('ride.trip_completed_notif'), '');
    invalidatePredictionCache().catch(() => {});

    // Never final_fare_trc: rides completed before 00379 hold USD cents there (TG-102).
    const fare = ride.final_fare_cup;
    // TG-109: of a company's shipment only the price is known, not what the company was charged.
    if (fare && fare > 0 && !isCompanyChargeUnknown(ride)) {
      Toast.show({
        type: 'success',
        text1: i18next.t('ride.payment_confirmed_title', { ns: 'rider' }),
        text2: chargedLine(ride, fare),
        visibilityTime: 5000,
      });
    }

    // Rating reminder 5 min out. resetAll() cancels it if the rider rates first.
    Notifications.scheduleNotificationAsync({
      content: {
        title: copy('ride.rate_reminder_title'),
        body: copy('ride.rate_reminder_body'),
        data: { type: 'ride', ride_id: ride.id, action: 'rate' },
      },
      trigger: { seconds: 300, type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL },
    }).then((reminderId) => {
      const state = useRideStore.getState();
      if (!state.guestRidesEnabled && !state.trackingRideSlots) state.setRatingReminderId(reminderId);
      else if (state.pendingReviewsById[ride.id]) {
        useRideStore.setState({ guestRatingReminders: { ...state.guestRatingReminders, [ride.id]: reminderId } });
      } else {
        void Notifications.cancelScheduledNotificationAsync(reminderId).catch(() => {});
      }
    }).catch(() => {});
  }

  if (status === 'canceled') {
    // The rider's own cancel already reports itself (rating impact toast in
    // cancelRide) — don't tell them their trip "was canceled" twice.
    if (isRiderCancelInFlight() || (mutedCancellationByRide.get(ride.id) ?? 0) > Date.now()) {
      mutedCancelRideId = ride.id;
      return;
    }
    // TG-80: an old cancellation is no longer news; the watcher just clears the screen.
    if (!isFreshCancellation(ride)) return;

    if (ride.cancellation_reason === 'searching_abandoned') {
      triggerHaptic('error');
      // `cleanup_orphan_searching_rides` reaped the search server-side. This
      // used to clear the screen in complete silence, which is exactly what
      // made riders think the app had swallowed their trip — and then their
      // next tap on "Cancelar" hit `ride_already_closed`.
      // The server reaps a search when the app stopped reporting it (closed,
      // in the background, or offline), not because no driver took it: say so
      // (TG-80). "No encontramos conductor" was not true. A scheduled ride is the
      // exception: the server reaps it 10 min after its time whatever the app
      // reports (00407), so there nobody took it.
      const title = ride.is_scheduled
        ? i18next.t('rider:ride.search_expired_title', { defaultValue: 'No encontramos conductor' })
        : i18next.t('rider:ride.search_abandoned_title', { defaultValue: 'Cancelamos tu búsqueda' });
      const body = ride.is_scheduled
        ? i18next.t('rider:ride.search_expired_msg', { defaultValue: 'Nadie tomó tu viaje esta vez. Puedes pedirlo de nuevo.' })
        : i18next.t('rider:ride.search_abandoned_msg', {
          defaultValue: 'Saliste de la app o te quedaste sin conexión. Pídelo de nuevo cuando quieras.',
        });
      Toast.show({ type: 'info', text1: title, text2: body, visibilityTime: 6000 });
      notify(title, body);
      return;
    }

    // The rider canceled: in another device, or here and the answer was lost (TG-507). It is their own
    // news, with no alarm, and never the driver's doing.
    if (ride.canceled_by && ride.canceled_by === ride.customer_id) {
      Toast.show({ type: 'info', ...riderCancelNotice(ride) });
      return;
    }

    triggerHaptic('error');

    let notice: { title: string; body: string };
    if (prevStatus === 'in_progress') {
      notice = {
        title: i18next.t('rider:ride.trip_interrupted_title', { defaultValue: 'Viaje interrumpido' }),
        body: i18next.t('rider:ride.trip_interrupted_msg', { defaultValue: 'El viaje fue interrumpido. Contacta a soporte si necesitas ayuda.' }),
      };
    } else if (ride.cancellation_reason === 'company_no_longer_pays') {
      // 00855: the person left the company, or it was suspended. Nobody canceled the ride (TG-492).
      notice = {
        title: i18next.t('rider:ride.driver_canceled_title', { defaultValue: 'Viaje cancelado' }),
        body: i18next.t('rider:ride.company_stopped_paying_msg'),
      };
    } else if (!ride.driver_id) {
      // No driver was ever assigned, so blaming one would be a lie. This is
      // the admin/dispatcher cancel path. Now that these toasts actually
      // fire, a wrong attribution would reach real riders.
      notice = {
        title: i18next.t('rider:ride.driver_canceled_title', { defaultValue: 'Viaje cancelado' }),
        body: i18next.t('rider:ride.canceled_generic_msg', { defaultValue: 'Tu viaje fue cancelado. Puedes pedir otro cuando quieras.' }),
      };
    } else {
      notice = {
        title: i18next.t('rider:ride.driver_canceled_title', { defaultValue: 'Viaje cancelado' }),
        body: i18next.t('rider:ride.driver_canceled_msg', { defaultValue: 'El conductor canceló el viaje. Puedes buscar otro conductor.' }),
      };
    }
    Toast.show({ type: 'error', text1: notice.title, text2: notice.body });
    // The phone notification says the same as the notice (QA R2-05). It used
    // to say "Tu conductor canceló el viaje" in every case, also when support
    // canceled a ride that never had a driver.
    notify(notice.title, notice.body);
  }
}
