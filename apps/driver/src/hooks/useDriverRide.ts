import { clearPendingRideClose, getPendingRideCloses, loadPendingRideCloses, readPendingRideClose, runRideClose, sameClose, type PendingRideClose } from '@/services/pendingRideClose';
import { getDriverOnlineStatus, recheckConnectivity, subscribeConnectivity } from '@/lib/connectivity';
import { serverNowMs } from '@tricigo/api/serverClock';
import { useEffect, useRef, useCallback } from 'react';
import { useLastRideStore } from '@/stores/lastRide.store';
import { reliableRideNet } from '@/utils/lastRideEarning';
import { Alert, AppState } from 'react-native';
import { router } from 'expo-router';
import i18next from 'i18next';
import Toast from 'react-native-toast-message';
import { attemptOfferLaunch } from '@/lib/offerLaunch';
import { rideService, driverService, locationService, presenceService, logRideValidationEvent, ACCEPT_PREFLIGHT_TIMEOUT_MS } from '@tricigo/api';
import { driverRideAmount, formatCUP, formatTRC, triggerHaptic, playSound, logger, mapLogger, isNetworkError, haversineDistance, formatTime, hasArrivalRequestColumns, type ArrivalTarget } from '@tricigo/utils';
import { demoteBgLocationToOnline, stopBgLocationTracking } from '@/services/locationBackgroundTask';
import { loadWorkVehicle, vehicleToAnnounce } from '@/services/workVehicle';
import {
  initStatusTransitionBuffer,
  flushTransitions,
} from '@/services/statusTransitionBuffer';
import type { BufferedTransition, FlushVerdict } from '@/services/statusTransitionBuffer';
import NetInfo from '@react-native-community/netinfo';
import { useDriverStore } from '@/stores/driver.store';
import { offerAttemptKey, DRIVER_ACTIVE_STATUSES, useDriverRideStore } from '@/stores/ride.store';
import { isAccountSignedIn, ownsTrip, tripOwner, type TripOwner } from '@/stores/tripOwner';
import { arrivalWords, arrivalYes, arrivalYesTooFar, destinationConfirmationState, holdsDestinationArrival, type ArrivalWait } from '@/utils/destinationConfirmation';
import { useAuthStore } from '@/stores/auth.store';
import { useLocationStore } from '@/stores/location.store';
import type {
  CancellationReasonCode, DriverCancellationExpectation, Ride, RideStatus, DriverAcceptedBroadcast, Vehicle,
} from '@tricigo/types';
import { useOfferPauseStore } from '@/stores/offerPause.store';
import { cancelErrorOutcome, pauseToast, type DriverCancelOutcome } from '@/utils/cancelConsequence';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { onRideAssignedPush, shouldAnnounceAssignedRide } from '@/utils/rideAssignedPush';
import { withServerCompletion } from '@/utils/completedTrip';
import {
  ACCEPT_REREAD_TIMEOUT_MS,
  REREAD_TIMEOUT_MS,
  STEP_RESEND_EVERY_MS,
  STEP_RESEND_TIMEOUT_MS,
  STEP_STORE_TIMEOUT_MS,
  STEP_TIMEOUT_MS,
  acceptErrorCode,
  describeError,
  isConnectionFailure,
  isFinishedTripStatus,
  madeTheTrip,
  stepLanded,
  withActionTimeout,
} from '@/utils/rideActionOutcome';
import {
  allowUnsavedTripStep,
  canSendPendingTripStep,
  clearPendingTripStep,
  getPendingTripStep,
  lastTripStepSendAt,
  loadPendingTripStep,
  markTripStepSent,
  savePendingTripStep,
  setPendingTripStep,
} from '@/services/pendingTripStep';
import { forgetOpenTrip, getOpenTrips, rememberOpenTrip, type OpenTrip } from '@/services/openTrip';

/**
 * `cancellation_reason` values written by the server's own housekeeping, not
 * by a person. Sources: 00282 cleanup_stale_active_rides (the four `stale_*`
 * timeouts) and 00407 cleanup_orphan_searching_rides. Keep in sync if a new
 * automatic canceller lands — an unknown reason falls back to the neutral
 * wording, never to blaming the passenger.
 */
const AUTO_CANCEL_REASONS = new Set([
  'stale_pre_pickup_auto_canceled',
  'stale_arrived_pickup_no_pickup',
  'stale_in_progress_auto_canceled',
  'stale_destination_not_completed',
  'searching_abandoned',
]);

/**
 * What to tell the driver when an active trip is no longer his.
 *
 * Four distinct things can put us here and only ONE of them is the passenger
 * cancelling:
 *  - back to `searching`: release_rides_from_dead_drivers (00542) took the
 *    ride off him because his heartbeat went silent and handed it to someone
 *    else. The trip is alive; he just doesn't have it.
 *  - canceled by a server timeout (see AUTO_CANCEL_REASONS).
 *  - canceled by a person — the passenger, or an admin.
 *  - unreadable (RLS already dropped the row, or the fetch failed).
 */
function describeLostTrip(
  status: string | null,
  reason: string | null,
): { title: string; body: string } {
  if (status === 'searching') {
    return {
      title: i18next.t('driver:trip.trip_reassigned_title', { defaultValue: 'Perdimos tu conexión' }),
      body: i18next.t('driver:trip.trip_reassigned_msg', {
        defaultValue: 'Tu app dejó de reportar y le pasamos el viaje a otro conductor.',
      }),
    };
  }
  if (status === 'canceled' && reason && AUTO_CANCEL_REASONS.has(reason)) {
    return {
      title: i18next.t('driver:trip.trip_auto_canceled_title', { defaultValue: 'Viaje cancelado por tiempo' }),
      body: i18next.t('driver:trip.trip_auto_canceled_msg', {
        defaultValue: 'Pasó demasiado tiempo sin avanzar y el sistema lo cerró.',
      }),
    };
  }
  if (status === 'canceled') {
    return {
      title: i18next.t('driver:trip.passenger_canceled_title', { defaultValue: 'Viaje cancelado' }),
      body: i18next.t('driver:trip.passenger_canceled_msg', {
        defaultValue: 'El pasajero canceló el viaje.',
      }),
    };
  }
  return {
    title: i18next.t('driver:trip.trip_gone_title', { defaultValue: 'El viaje ya no está disponible' }),
    body: i18next.t('driver:trip.trip_gone_msg', {
      defaultValue: 'Ya no lo tienes asignado. Vas a seguir recibiendo ofertas.',
    }),
  };
}

/** Reject after `ms` so a stalled socket can't hold a caller forever. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    promise.then(
      (val) => { clearTimeout(timer); resolve(val); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

/** Next status in the ride FSM for driver actions. */
const NEXT_STATUS: Partial<Record<RideStatus, RideStatus>> = {
  accepted: 'driver_en_route',
  driver_en_route: 'arrived_at_pickup',
  arrived_at_pickup: 'in_progress',
  in_progress: 'arrived_at_destination',
  arrived_at_destination: 'completed',
};

/**
 * Unbind the background location task from a ride that is over.
 *
 * ON SHIFT -> demote. The task keeps running with `rideId: null`, so it stops
 * uploading against the finished ride (the task body returns at
 * `if (!ctx.rideId) return;`) but keeps sending the heartbeat — which is the
 * only one that survives the screen going off, and the whole point of the fix.
 *
 * OFF SHIFT / no driver -> stop, which is what this code always did. Reading
 * the shift flag FRESH from the store (not from the caller's closure) is what
 * makes this safe to arrive late:
 *
 *   - An admin can suspend a driver mid-ride and _layout.tsx deliberately keeps
 *     them inside (tabs) to finish the trip. That writes is_online=false, the
 *     edge-triggered stop in useDriverLocation fires ONCE, and a demote landing
 *     afterwards would re-arm a foreground service for an off-shift driver with
 *     nothing left to turn it off.
 *   - a completion can still be in flight when another driver signs in. If the
 *     driver logs out in that window the teardown runs first and the demote
 *     lands after it, re-arming the service against a dead driverId.
 *
 * Demoting is order-sensitive (it can START a service); stopping is idempotent.
 * Picking between them on the live shift state keeps the late-arrival safety the
 * unconditional stop used to give us for free.
 */
/**
 * TG-36: reads the minutes of waiting of a ride the app just completed, which
 * complete_ride_and_pay does not return, and puts them on the completed trip on screen.
 * Best effort: if the read fails, the summary says "Incluye espera" without the minutes.
 */
function fillWaitMinutes(rideId: string, owner: TripOwner): void {
  rideService.getRideWithDriver(rideId).then((row) => {
    if (!row || !ownsTrip(owner)) return;
    const current = useDriverRideStore.getState().activeTrip;
    if (!current || current.status !== 'completed') return;
    if (row.wait_time_minutes == null) return;
    useDriverRideStore.getState().updateActiveTrip({
      ...current,
      wait_time_minutes: row.wait_time_minutes,
      wait_time_charge_cup: row.wait_time_charge_cup ?? current.wait_time_charge_cup,
    });
  }).catch(() => { /* best effort */ });
}

export function unbindBgLocationFromRide(driverId: string | undefined): void {
  const onShift = useDriverStore.getState().isOnline;
  const done = driverId && onShift
    ? demoteBgLocationToOnline(driverId)
    : stopBgLocationTracking();
  done.catch(() => { /* best-effort */ });
}

/**
 * Support can assign a ride directly (00628, admin_assign_ride_to_driver). Realtime is off
 * (BUG-277) and most drivers have no push token, so while the driver is on shift with no trip in
 * progress (none, or the completed one TripCompleteView is showing) the home tab asks the server
 * for an active trip about this often, counting every other check (mount, foreground, push).
 */
const IDLE_ACTIVE_TRIP_CHECK_MS = 30_000;

// Module-level, not per effect run: useDriverRideInit's effect re-runs whenever the profile
// object changes (driver_profiles realtime), which would reset them.
/** When the app last got an answer, or started asking, about the active trip. */
let lastActiveTripCheckAt = 0;
/** The server's last answer about this profile's active trip (ride id, or null for none). */
let activeTripBaseline: { profileId: string; tripId: string | null } | null = null;
/** Last "Soporte te asignó un viaje" notice. */
let lastAssignedNoticeAt = 0;
/** The running useDriverRideInit's reconcile (the 5 s poll's tick), or null when none is mounted. */
let reconcileTripNow: (() => Promise<void>) | null = null;

/**
 * Ask the server about the trip on screen now instead of at the next 5 s tick: a step the screen
 * offers was refused because the ride already moved (TG-9: the package photo of a ride that
 * support advanced or the passenger canceled). Same path as the poll, so the screen shows the
 * real step, or the summary or the notice of a trip that ended. Nothing when no poll is running.
 */
export function requestTripSync(): void {
  void reconcileTripNow?.();
}

/** Rides the driver tapped "Aceptar" on in this process (most recent first). */
const acceptAttemptedRideIds: string[] = [];
/** A new screen epoch makes a new tap, even when the same ride returned to the same status. */
const stepEpochs = new Map<string, { step: object | null; epoch: number }>();

function markAcceptAttempt(rideId: string): void {
  if (acceptAttemptedRideIds.includes(rideId)) return;
  acceptAttemptedRideIds.unshift(rideId);
  if (acceptAttemptedRideIds.length > 20) acceptAttemptedRideIds.length = 20;
}

function clearAcceptAttempt(rideId: string): void {
  const i = acceptAttemptedRideIds.indexOf(rideId);
  if (i >= 0) acceptAttemptedRideIds.splice(i, 1);
}

/** Earlier charged trips already said with another trip on screen, in this run of the app. */
const toldChargeIds = new Set<string>();

/**
 * The arrival requests whose yes the driver was told about, or found on the sheet when the ride came on
 * screen (arrivalYes' key, one per request). It lives as long as the app, like toldChargeIds: another ride,
 * another account or a new profile object do not make him hear the same yes twice (TG-403).
 */
const toldArrivalYes = new Set<string>();

/** A state of the arrival wait, said with the words of the sheet (TG-403). */
function sayArrival(kind: 'waiting' | 'rejected' | 'confirmed', target: ArrivalTarget, trip: Ride, withDetail = true): void {
  const words = arrivalWords(kind, target, trip.requester_rides_along === false);
  if (kind !== 'waiting') triggerHaptic(kind === 'confirmed' ? 'success' : 'warning');
  Toast.show({
    type: kind === 'confirmed' ? 'success' : 'info',
    text1: i18next.t(words.titleKey),
    ...(withDetail ? { text2: i18next.t(words.detailKey) } : {}),
    visibilityTime: kind === 'confirmed' ? 6000 : 4000,
  });
}

/** Test seam: forget which notices were said, as a process that dies does. */
export function __forgetTripNotices(): void {
  toldChargeIds.clear();
  toldArrivalYes.clear();
  lastAssignedNoticeAt = 0;
  activeTripBaseline = null;
}

/** This driver's trip, charged: completed, or completed and then disputed by the passenger before he saw it. */
function isChargedTo(row: Ride, driverId: string): boolean {
  return row.driver_id === driverId && (row.status === 'completed' || (row.status === 'disputed' && !!row.completed_at));
}

/** One confirmed payment summary path, also used by settleEndedTrip and both close hooks. */
export async function settleConfirmedClose(row: Ride, owner: TripOwner, marker?: PendingRideClose, partial = false): Promise<void> {
  if (!ownsTrip(owner) || (marker && !sameClose(marker)) || !isChargedTo(row, owner.driverId)) return;
  const store = useDriverRideStore.getState();
  const screen = store.activeTrip;
  if (!screen || screen.id === row.id) {
    const alreadyShown = screen?.id === row.id && screen.status === 'completed';
    if (screen) {
      if (store.applyServerTrip({ ...withServerCompletion(screen, row), version: row.version }, owner, { partial }) === 'stale') return;
      if (useDriverRideStore.getState().activeTrip?.status !== 'completed') return;
    } else {
      store.setActiveTrip(withServerCompletion(row, row));
    }
    store.setFarPinPrompt(null);
    if (!alreadyShown) {
      unbindBgLocationFromRide(owner.driverId);
      triggerHaptic('success');
      playSound('trip_completed');
    }
  }
  // Earlier paid trips remain in openTrip until their summary is dismissed, even with another ride on screen.
  const open = await getOpenTrips(owner.driverId);
  if (!ownsTrip(owner)) return;
  if (!open.some((t) => t.rideId === row.id)) {
    await rememberOpenTrip(owner.driverId, row.id);
    if (screen && screen.id !== row.id) await rememberOpenTrip(owner.driverId, screen.id);
  }
  if (marker && ownsTrip(owner)) await clearPendingRideClose(marker);
}

const closeReconciliations = new Map<string, Promise<void>>();
export function reconcilePendingRideCloses(driverId: string): Promise<void> {
  const running = closeReconciliations.get(driverId);
  if (running) return running;
  const work = (async () => {
    if (!getDriverOnlineStatus() || !await loadPendingRideCloses(driverId)) return;
    for (const marker of [...getPendingRideCloses(driverId)]) {
      const owner = tripOwner(driverId, useDriverRideStore.getState().activeTrip?.id ?? null);
      const row = await readPendingRideClose(marker);
      if (!row || !ownsTrip(owner) || !sameClose(marker)) continue;
      if (isChargedTo(row, driverId)) { await settleConfirmedClose(row, owner, marker); continue; }
      const store = useDriverRideStore.getState();
      if (row.driver_id === driverId && DRIVER_ACTIVE_STATUSES.includes(row.status)) {
        if (!store.activeTrip || store.activeTrip.id === row.id) store.applyServerTrip(row, owner);
        continue;
      }
      if (AppState.currentState !== 'active') continue;
      if (!store.activeTrip || store.activeTrip.id === row.id) {
        const notice = describeLostTrip(row.driver_id !== driverId && row.status !== 'canceled' ? 'searching' : row.status, row.cancellation_reason);
        Toast.show({ type: 'info', text1: notice.title, text2: notice.body });
        if (store.activeTrip?.id === row.id) { unbindBgLocationFromRide(driverId); store.reset(); }
      }
      await clearPendingRideClose(marker);
      await forgetOpenTrip(driverId, marker.rideId);
    }
  })();
  closeReconciliations.set(driverId, work);
  void work.finally(() => { if (closeReconciliations.get(driverId) === work) closeReconciliations.delete(driverId); });
  return work;
}

/** Say that a ride appeared on screen without the driver accepting an offer. */
function announceAssignedRide(trip: Pick<Ride, 'ride_mode' | 'status'>): void {
  lastAssignedNoticeAt = Date.now();
  triggerHaptic('success');
  playSound('new_request');
  // TG-447: a shipment already on its way is the return of a parcel, or this driver's trip on another phone.
  if (trip.ride_mode === 'cargo' && trip.status === 'in_progress') {
    Toast.show({ type: 'info', text1: i18next.t('driver:parcel.in_hand_title'), text2: i18next.t('driver:parcel.in_hand_body'), visibilityTime: 6000 });
    return;
  }
  Toast.show({
    type: 'success',
    text1: i18next.t('driver:trip.support_assigned_title', { defaultValue: 'Soporte te asignó un viaje' }),
    text2: i18next.t('driver:trip.support_assigned_body', {
      defaultValue: 'Ya está en tu pantalla. Ve a recoger al pasajero.',
    }),
    visibilityTime: 6000,
  });
}

/**
 * Initialize driver ride state on mount.
 * Checks for an active trip and restores state.
 */
export function useDriverRideInit() {
  const profile = useDriverStore((s) => s.profile);
  const isInitialized = useAuthStore((s) => s.isInitialized);
  // BUG-219: select setActiveTrip via selector — without it, the destructure
  // re-subscribes to the entire store, so every state change rebuilds
  // setActiveTrip's reference, retriggers the useEffect below, calls
  // checkActive() again, and updates the store, looping infinitely. The
  // visible symptom was activeTrip flickering between truthy/null which
  // unmounted/remounted RideMapView (idle/active variants) repeatedly.
  const setActiveTrip = useDriverRideStore((s) => s.setActiveTrip);
  const channelRef = useRef<{ unsubscribe: () => void } | null>(null);
  const activeChannelIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isInitialized || !profile) return;

    let mounted = true;

    /**
     * The server has no active trip for this driver, and the app had this one: on screen, or kept because
     * he has not closed it (services/openTrip). The one way a trip ends on the app's side when the
     * driver's own action did not say so, whoever finds out first: the poll, the sync (the app coming back,
     * the profile changing, which the charge itself does) or the app opening again. It reads how the trip
     * ended and tells the driver once: the summary with what the server charged (TG-76: the sync used to take the
     * ride off without reading it, and the summary was lost), or why the trip left. Told means seen: in the
     * background the ride leaves the screen and its GPS, and the notice waits for him (the app coming back
     * runs the sync). A summary stays pending until he closes it (clearCompletedTrip).
     *
     * Returns the ride when it is this driver's again (released and given back between the two reads,
     * 00686), for the caller to put on screen.
     */
    async function settleEndedTrip({ rideId, replaced }: OpenTrip, owner: TripOwner): Promise<Ride | null> {
      const driverId = owner.driverId;
      // Something newer than the empty answer reached the screen or left it, or the driver's own
      // cancellation is travelling (cancelTrip clears the screen and speaks for itself).
      const overtaken = () => {
        const store = useDriverRideStore.getState();
        return !mounted || !ownsTrip(owner) || !store.isFreshEmptyAnswer(owner) || store.isDriverCanceling;
      };
      if (overtaken()) return null;
      let row: Ride | null;
      try {
        row = await withActionTimeout(driverService.getTripById(rideId), REREAD_TIMEOUT_MS);
      } catch (rowErr: unknown) {
        // A dropped read says nothing about how the trip ended: clearing the screen here hid a completion,
        // with the cash to collect. The trip stays, and the poll, or the retry below, asks again.
        logger.info('[DriverRide] could not read why the trip left', { ride_id: rideId, error: describeError(rowErr) });
        if (!useDriverRideStore.getState().activeTrip) retryLater();
        return null;
      }
      if (overtaken()) return null;
      const store = useDriverRideStore.getState();
      const screen = store.activeTrip;
      // The screen already shows this state of the ride or a newer one; the next tick looks again.
      if (!row && getPendingRideCloses(driverId).some((m) => m.rideId === rideId)) return null;
      if (typeof row?.version === 'number' && typeof screen?.version === 'number' && row.version < screen.version) return null;

      const mine = row?.driver_id === driverId;
      if (row && isChargedTo(row, driverId)) {
        await settleConfirmedClose(row, owner);
        return null;
      }
      if (row && mine && DRIVER_ACTIVE_STATUSES.includes(row.status)) {
        activeTripBaseline = { profileId: driverId, tripId: row.id };
        return row;
      }

      // He went on with another trip since: a notice now would read as that one's. Only a charge is still
      // news for him. The next one he has not closed, if any, goes now.
      if (replaced) {
        await forgetOpenTrip(driverId, rideId);
        void checkUnseenTrips();
        return null;
      }

      // Nobody is there to read a notice. Off the screen now; said when he comes back.
      if (AppState.currentState !== 'active') {
        logger.info('[DriverRide] active trip left this driver in the background', { ride_id: rideId, terminal_status: row?.status ?? null });
        if (screen) {
          triggerHaptic('warning');
          unbindBgLocationFromRide(driverId);
          store.reset();
        }
        return null;
      }

      // The trip left this driver. WHY it left decides what we say — the ride leaving the driver's active
      // set is NOT the same event as the passenger cancelling, and telling him it was the passenger every
      // time is a lie that reads as "aquí se caen las carreras". The row carries the answer.
      const byThisDriver = row?.status === 'canceled' && !!row.canceled_by && row.canceled_by === profile!.user_id;
      const notice = byThisDriver
        ? { title: i18next.t('driver:trip.cancel_already_closed'), body: undefined }
        // With another driver by now, wherever it is: released from this one.
        : describeLostTrip(row && !mine && row.status !== 'canceled' ? 'searching' : row?.status ?? null, row?.cancellation_reason ?? null);
      triggerHaptic('warning');
      Toast.show({ type: 'info', text1: notice.title, text2: notice.body, visibilityTime: 5000 });
      logger.info('[DriverRide] active trip left this driver', {
        ride_id: rideId, terminal_status: row?.status ?? null, cancellation_reason: row?.cancellation_reason ?? null,
      });
      void forgetOpenTrip(driverId, rideId);
      // Unbind the background task from it.
      unbindBgLocationFromRide(driverId);
      store.reset();
      return null;
    }

    /** With nothing on screen, the sync tells the driver how the next trip he has not closed ended. */
    async function checkUnseenTrips(): Promise<void> {
      if ((await getOpenTrips(profile!.id)).length === 0) return;
      if (mounted && isAccountSignedIn(profile!.id) && !useDriverRideStore.getState().activeTrip) void checkActive();
    }

    // Kept when a trip comes on screen. When one leaves it, there may be an earlier one to tell.
    const keepOpenTrip = (trip: Ride | null) => {
      if (trip?.driver_id === profile!.id && DRIVER_ACTIVE_STATUSES.includes(trip.status)) void rememberOpenTrip(profile!.id, trip.id);
    };
    keepOpenTrip(useDriverRideStore.getState().activeTrip);
    const offTripChange = useDriverRideStore.subscribe(({ activeTrip: now, isAdvancing }, { activeTrip: before, isAdvancing: wasAdvancing }) => {
      if (now?.id === before?.id) {
        if (now !== before || (wasAdvancing && !isAdvancing)) tellArrivalYes();
        return;
      }
      if (now) {
        // It comes with the yes on it: the sheet says it, and it is not news.
        const yes = arrivalYes(now);
        if (yes) toldArrivalYes.add(yes.key);
        keepOpenTrip(now);
        earlierChargeToTell = true;
      }
      else if (AppState.currentState === 'active') void checkUnseenTrips();
    });

    /**
     * The passenger said yes to «Llegué», on a server with 00783 (without it, see reconcileTrip). Said once
     * per request, whoever read it: the poll, the sync of the app coming back, a step's answer. It used to
     * hang from a time that changed between two ticks of the poll, so a yes read by the sync was never told
     * (TG-403). With the app away, or while a tap of the driver travels (its answer may already be the
     * arrival), it waits. Past the distance the server takes a yes at, it does not send him to tap.
     */
    function tellArrivalYes(): void {
      const { activeTrip: trip, isAdvancing } = useDriverRideStore.getState();
      const yes = arrivalYes(trip);
      if (!trip || !yes || toldArrivalYes.has(yes.key) || isAdvancing || AppState.currentState !== 'active') return;
      toldArrivalYes.add(yes.key);
      logger.info('[DriverRide] the passenger confirmed the arrival', { ride_id: trip.id, target: yes.target });
      sayArrival('confirmed', yes.target, trip, !arrivalYesTooFar(trip, yes.target, useLocationStore.getState()));
    }

    /**
     * Another trip is on screen and an earlier one was charged with its summary still to close: say what to
     * collect, with a tap to its detail. The full summary comes when this trip ends. Once per trip and run
     * of the app; a read that fails is tried again on the next tick.
     */
    let earlierChargeToTell = true;
    async function tellEarlierCharge(): Promise<void> {
      // After "Soporte te asignó un viaje", which came with the new trip: a toast replaces the last one.
      if (!earlierChargeToTell || AppState.currentState !== 'active' || Date.now() - lastAssignedNoticeAt < 6_000) return;
      const owner = tripOwner(profile!.id, useDriverRideStore.getState().activeTrip?.id ?? null);
      const earlier = (await getOpenTrips(owner.driverId)).find((t) => t.replaced && !toldChargeIds.has(t.rideId));
      if (!earlier) { earlierChargeToTell = false; return; }
      const row = await driverService.getTripById(earlier.rideId);
      if (!mounted || !ownsTrip(owner) || AppState.currentState !== 'active') return;
      toldChargeIds.add(earlier.rideId);
      if (!row || !isChargedTo(row, owner.driverId)) return;
      const cash = row.payment_method === 'cash' ? row.final_fare_cup : row.payment_method === 'mixed' ? row.cash_amount_cup : null;
      const amount = cash != null ? formatCUP(cash) : driverRideAmount(row, row.final_fare_cup ?? 0);
      triggerHaptic('warning');
      Toast.show({
        type: 'info',
        text1: i18next.t('driver:trip.previous_trip_title', { defaultValue: 'Viaje anterior completado' }),
        text2: cash != null
          ? i18next.t('driver:trip.previous_trip_collect', { amount, defaultValue: 'Cobra {{amount}} en efectivo. Toca para ver el detalle.' })
          : i18next.t('driver:trip.previous_trip_total', { amount, defaultValue: 'Total: {{amount}}. Toca para ver el detalle.' }),
        visibilityTime: 15_000,
        onPress: () => { Toast.hide(); router.push(`/trip/${row.id}`); },
      });
    }

    // One retry waiting at a time, whoever asked for it.
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    function retryLater(): void {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => { if (mounted) void checkActive(); }, 30_000);
    }

    async function checkActive() {
      try {
        // Pre-cache vehicle info for broadcast on accept
        const driverId = profile!.id;
        void loadWorkVehicle(driverId);

        // What the screen had applied when the request left: an answer older than that does not
        // undo it (TG-96). A ride the server released and gave back (00686) restarts at `accepted`
        // with a newer version, so it is taken.
        const owner = tripOwner(driverId, null);
        let trip = await withActionTimeout(driverService.getActiveTrip(driverId), REREAD_TIMEOUT_MS);
        lastActiveTripCheckAt = Date.now();
        if (!mounted || !ownsTrip(owner)) return;
        // Only a run that applies its answer to the store moves the baseline: a run the effect
        // already replaced, or an answer older than the screen, must not make the next run think
        // it had seen this ride.
        const previousServerTripId =
          activeTripBaseline?.profileId === profile!.id ? activeTripBaseline.tripId : undefined;

        if (!trip) {
          if (!useDriverRideStore.getState().isFreshEmptyAnswer(owner)) {
            logger.info('[Reconcile] Ignored an empty answer older than the screen');
            return;
          }
          activeTripBaseline = { profileId: profile!.id, tripId: null };
          const localTrip = useDriverRideStore.getState().activeTrip;
          // A completed trip stays: TripCompleteView is showing the summary.
          const ended: OpenTrip | undefined = localTrip
            ? (localTrip.status === 'completed' ? undefined : { rideId: localTrip.id })
            : (await getOpenTrips(driverId))[0];
          logger.info('[Reconcile] Result', {
            had_local_trip: !!localTrip,
            server_trip: false,
            action: ended ? 'reading_how_it_ended' : localTrip ? 'kept_completed' : 'none',
          });
          if (ended) trip = await settleEndedTrip(ended, { ...owner, rideId: localTrip?.id ?? null });
          if (!trip) return;
        }

        const heldTrip = useDriverRideStore.getState().activeTrip;
        if (useDriverRideStore.getState().applyServerTrip(trip, owner) === 'stale') {
          logger.info('[Reconcile] Ignored an answer older than the screen', {
            ride_id: trip.id, server_status: trip.status, version: trip.version ?? null,
          });
          return;
        }
        activeTripBaseline = { profileId: profile!.id, tripId: trip.id };
        useDriverRideStore.setState((s) => ({ offerNotices: Object.fromEntries(Object.entries(s.offerNotices).filter(([key]) => !key.startsWith(`${driverId}|${trip!.id}|`))) }));

        // A ride the driver did not accept here: support assigned it (push, the idle check or the
        // app coming back). Said only once it is really on screen, whatever brought it.
        if (shouldAnnounceAssignedRide({
          previousServerTripId,
          heldTripId: heldTrip?.id ?? null,
          loadedTripId: trip.id,
          driverTriedToAccept: acceptAttemptedRideIds.includes(trip.id),
          lastNoticeAt: lastAssignedNoticeAt,
          now: Date.now(),
        })) {
          logger.info('[Reconcile] Loaded a ride the driver did not accept here', { ride_id: trip.id });
          announceAssignedRide(trip);
        }

        logger.info('[Reconcile] Result', {
          had_local_trip: !!useDriverRideStore.getState().activeTrip,
          server_trip: true,
          action: 'synced',
        });

        // Subscribe to trip updates (with dedup)
        if (activeChannelIdRef.current === trip.id) {
          logger.info('[Subscription] Dedup prevented', { ride_id: trip.id });
        } else {
          if (channelRef.current) {
            const old = channelRef.current;
            channelRef.current = null;
            old.unsubscribe();
          }
          activeChannelIdRef.current = trip.id;
          const rideOwner = tripOwner(driverId, trip.id);
          channelRef.current = rideService.subscribeToRide(trip.id, (ride) => {
            const store = useDriverRideStore.getState();
            if (ownsTrip(rideOwner)) store.applyServerTrip(ride, store.tripTicket());
          });
        }
      } catch (err: unknown) {
        // BUG-234: Supabase errors aren't Error instances — they're plain
        // objects with `.message`/`.code`/`.details`. Previously we got
        // "[object Object]" in logs which hid the real cause.
        let errorMsg: string;
        if (err instanceof Error) {
          errorMsg = err.message;
        } else if (err && typeof err === 'object') {
          const e = err as Record<string, unknown>;
          errorMsg = String(e.message ?? e.code ?? e.details ?? JSON.stringify(err));
        } else {
          errorMsg = String(err);
        }
        console.warn('[Reconcile] caught error:', errorMsg, err);

        // React Native says "Network request failed": the old check looked for "network" and never retried.
        const noLine = isConnectionFailure(err);

        const isAuthError = errorMsg.includes('JWT') ||
          errorMsg.includes('token') ||
          errorMsg.includes('401') ||
          errorMsg.includes('auth');

        if (noLine) {
          logger.warn('[Reconcile] Network error, keeping local state', { error: errorMsg });
          retryLater();
        } else if (isAuthError) {
          logger.error('[Reconcile] Auth error', { error: errorMsg });
        } else {
          logger.error('[Reconcile] Server error', { error: errorMsg });
          // Only clear if we don't have a local trip
          const localTrip = useDriverRideStore.getState().activeTrip;
          if (localTrip) {
            logger.warn('[Reconcile] Keeping local trip despite server error');
          }
          retryLater();
        }

        logger.info('[Reconcile] Result', {
          had_local_trip: !!useDriverRideStore.getState().activeTrip,
          server_trip: false,
          action: noLine ? 'retry' : 'kept_local',
        });
      } finally {
        if (mounted && isAccountSignedIn(profile!.id)) await reconcilePendingRideCloses(profile!.id);
      }
    }

    void loadPendingRideCloses(profile.id);
    lastActiveTripCheckAt = Date.now();
    checkActive();

    // Support assigned a ride (push with data.event = 'ride_assigned', 00628): load it now.
    // checkActive gives the notice once the ride is actually in the store.
    const offRideAssigned = onRideAssignedPush(() => {
      if (mounted) void checkActive();
    });

    // Bug 36: Re-check active trip when app returns from background
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && mounted) {
        checkActive();
        // A yes the poll read while the app was away.
        tellArrivalYes();
        // #9b: Android throttles the JS heartbeat timer while backgrounded, so
        // a driver returning to foreground can be stale (>3min) and miss/lose
        // offers (find_best_drivers + accept_ride_v2 both gate on heartbeat).
        // Send one beat immediately to heal.
        //
        // 00540: gated on the on-shift toggle. Ungated, this fired on EVERY
        // foreground — including for a driver who had deliberately gone
        // offline and just opened the app to check earnings. Measured: 31% of
        // manual disconnections kept producing heartbeats, 22% of them more
        // than 5 minutes later. That broke the "heartbeat ⇒ on shift"
        // invariant the server-side auto-restore relies on (the marker in
        // 00540 already protects against it; this closes the source).
        if (profile?.id && useDriverStore.getState().profile?.is_online) {
          driverService.sendHeartbeat(profile.id).catch(() => {});
        }
      }
    });

    // BUG-287 fix C — periodic reconcile while a trip is active so the
    // driver can react to server-side changes that don't go through
    // realtime (which is disabled per BUG-277): support moving the ride,
    // the passenger's yes to «Llegué» (told by tellArrivalYes once the
    // snapshot is on screen). Without this poll the driver would sit on
    // the stale status.
    const reconcileTrip = async () => {
      if (!mounted) return;
      if (profile && getPendingRideCloses(profile.id).length) { await checkActive(); if (!mounted) return; }
      const localTrip = useDriverRideStore.getState().activeTrip;
      if (!profile) return;
      // No trip in progress ('completed' keeps rendering TripCompleteView,
      // 'canceled' is cleared): nothing of a trip to poll, but support may
      // assign one (00628). While on shift, look about every 30 s. The
      // check is cheap; the full reconcile runs only when it finds a trip.
      if (!localTrip || localTrip.status === 'completed' || localTrip.status === 'canceled') {
        if (!useDriverStore.getState().isOnline) return;
        if (Date.now() - lastActiveTripCheckAt < IDLE_ACTIVE_TRIP_CHECK_MS) return;
        // Claimed before the await so the next ticks don't pile on a slow request.
        lastActiveTripCheckAt = Date.now();
        const idleOwner = tripOwner(profile.id, null);
        try {
          const found = await driverService.getActiveTrip(profile.id);
          if (!mounted || !ownsTrip(idleOwner)) return;
          if (!found) {
            activeTripBaseline = { profileId: profile.id, tripId: null };
            return;
          }
          // Left to checkActive, which compares it with the previous answer.
          void checkActive();
        } catch { /* best-effort, retry in 30 s */ }
        return;
      }
      // What the screen had applied when this tick's reads left: an answer older than that does
      // not undo it (TG-96).
      tellEarlierCharge().catch(() => { /* the next tick tries again */ });
      const owner = tripOwner(profile.id, localTrip.id);
      try {
        let fresh = await driverService.getActiveTrip(profile.id);
        if (!mounted || !ownsTrip(owner)) return;
        lastActiveTripCheckAt = Date.now();
        // Another ride is this driver's active one now (support released the one on screen and
        // assigned him another; there is only one active ride per driver). Nothing below applies
        // to it: checkActive loads it and announces it. The baseline is left as it was, so that
        // run sees the ride as new.
        if (fresh && fresh.id !== localTrip.id) {
          void checkActive();
          return;
        }
        // Kept current so a ride that leaves this driver and comes back (support assigns it to
        // him again) is announced as new.
        activeTripBaseline = { profileId: profile.id, tripId: fresh?.id ?? null };

        // BUG-active-trip-cancel: realtime is disabled (subscribeToRide is a no-op, BUG-277), so
        // without this the driver kept seeing a canceled trip until they relaunched the app.
        if (!fresh) fresh = await settleEndedTrip({ rideId: localTrip.id }, owner);
        if (!fresh) return;

        // Any newer snapshot of the trip goes on screen: support moved the ride (00660), the
        // driver's own tap landed with its answer lost, the rider added a stop (the fare and the
        // distance change without the status), the rider confirmed the arrival. An older one is
        // dropped by the version (TG-96).
        const before = useDriverRideStore.getState().activeTrip;
        if (useDriverRideStore.getState().applyServerTrip(fresh, owner) !== 'applied') return;
        if (before && fresh.status !== before.status) {
          // A "¿El pasajero ya llegó?" prompt left open belongs to the step the ride has left.
          useDriverRideStore.getState().setFarPinPrompt(null);
          // While the driver's own tap is still in flight its answer confirms it; announcing it
          // here too would read as someone else's change.
          if (!useDriverRideStore.getState().isAdvancing) {
            triggerHaptic('success');
            Toast.show({
              type: 'info',
              text1: i18next.t('driver:trip.trip_updated_title', { defaultValue: 'Tu viaje se actualizó' }),
              text2: i18next.t('driver:trip.trip_updated_msg', { defaultValue: 'Te mostramos el estado actual del viaje.' }),
              visibilityTime: 5000,
            });
            logger.info('[DriverRide] server status changed the screen', {
              ride_id: localTrip.id, local_status: before.status, server_status: fresh.status,
            });
          }
          return;
        }

        // Without 00783 the row does not name the request, so a yes cannot be told by it (tellArrivalYes):
        // it is told when its time changes on the row, as before TG-403. That server takes it for five
        // minutes at either point.
        if (hasArrivalRequestColumns(fresh)) return;
        const target = fresh.status === 'driver_en_route' ? 'pickup' : fresh.status === 'in_progress' ? 'destination' : null;
        if (target && fresh.gps_override_confirmed_at && fresh.gps_override_confirmed_at !== before?.gps_override_confirmed_at) {
          sayArrival('confirmed', target, fresh);
        }
      } catch { /* best-effort, retry next tick */ }
    };
    const offCloseNetwork = subscribeConnectivity(() => { if (getDriverOnlineStatus()) void checkActive(); });
    const pollInterval = setInterval(reconcileTrip, 5_000);
    reconcileTripNow = reconcileTrip;

    return () => {
      mounted = false;
      if (reconcileTripNow === reconcileTrip) reconcileTripNow = null;
      offTripChange();
      offCloseNetwork();
      offRideAssigned();
      channelRef.current?.unsubscribe();
      activeChannelIdRef.current = null;
      appStateSub.remove();
      clearInterval(pollInterval);
      clearTimeout(retryTimer);
    };
  }, [isInitialized, profile, setActiveTrip]);
}

/**
 * Manage incoming ride requests subscription.
 */
export function useIncomingRequests(isOnline: boolean) {
  // BUG-219: same fix as useDriverRideInit — destructure via selectors so
  // these refs stay stable across store updates and don't retrigger the
  // useEffects below.
  const addRequest = useDriverRideStore((s) => s.addRequest);
  const removeRequest = useDriverRideStore((s) => s.removeRequest);
  const removeStaleRequests = useDriverRideStore((s) => s.removeStaleRequests);
  const clearRequests = useDriverRideStore((s) => s.clearRequests);
  const channelRef = useRef<RealtimeChannel | null>(null);

  // Periodically remove stale requests (>30s old) and notify driver
  useEffect(() => {
    const cleanup = setInterval(() => {
      const before = useDriverRideStore.getState().incomingRequests.length;
      removeStaleRequests();
      const after = useDriverRideStore.getState().incomingRequests.length;
      if (after < before) {
        Toast.show({
          type: 'info',
          text1: i18next.t('driver:requests.expired', { defaultValue: 'Oferta expirada' }),
          visibilityTime: 2000,
        });
      }
    }, 15_000);
    return () => clearInterval(cleanup);
  }, [removeStaleRequests]);

  useEffect(() => {
    if (!isOnline) {
      channelRef.current?.unsubscribe();
      channelRef.current = null;
      clearRequests();
      return;
    }

    const refreshOffers = async () => {
      const profileId = useDriverStore.getState().profile?.id;
      if (!profileId || !getDriverOnlineStatus()) return;
      const owner = tripOwner(profileId, null);
      try {
        const assigned = await withActionTimeout(driverService.getActiveTrip(profileId), ACCEPT_REREAD_TIMEOUT_MS);
        const rides = await withActionTimeout(rideService.getSearchingRides(), ACCEPT_REREAD_TIMEOUT_MS);
        if (!ownsTrip(owner)) return;
        if (assigned) {
          useDriverRideStore.getState().applyServerTrip(assigned, owner);
          useDriverRideStore.setState({ offerNotices: {}, offerFailure: null });
          return;
        }
        for (const ride of rides) {
          addRequest(ride, 'poll');
          const key = offerAttemptKey(profileId, ride.id, ride.offer_expires_at);
          const notice = useDriverRideStore.getState().offerNotices[key];
          if (notice && ride.offer_expires_at && Date.parse(ride.offer_expires_at) > serverNowMs()) {
            useDriverRideStore.getState().setOfferNotice(key, notice.message, true);
          }
        }
      } catch { /* A failed read never makes an uncertain offer actionable. */ }
    };
    void refreshOffers();
    const offNetwork = subscribeConnectivity(() => { if (getDriverOnlineStatus()) void refreshOffers(); });
    const offForeground = AppState.addEventListener('change', (state) => { if (state === 'active') void refreshOffers(); });

    // Subscribe to new rides
    channelRef.current = rideService.subscribeToNewRides(
      // On INSERT (new searching ride)
      (ride) => {
        addRequest(ride, 'realtime');
        triggerHaptic('warning');
        playSound('new_request');
        // Android: if the driver is in another app, pull TriciGo on top so
        // the 30s offer window isn't wasted digging through notifications.
        // The SYSTEM_ALERT_WINDOW grant exempts us from background-activity-
        // launch restrictions; without it (or without the native module in
        // the binary) canDrawOverlays() is false and the push-notification
        // path (00332 → send-push) remains the UX. attemptOfferLaunch shares
        // its once-per-offer guard with the data-only push task, so the two
        // paths launch and report once. Only genuine Realtime INSERTs trigger
        // this — the 30s poll fallback below must NOT yank the driver out of
        // another app for offers they already saw.
        void attemptOfferLaunch(ride.id, 'realtime');
      },
      // On UPDATE (ride status changed)
      (ride) => {
        if (ride.status !== 'searching') {
          removeRequest(ride.id);
        }
      },
      // Re-armed offer: the push owns sound and launching; just refresh the list.
      (ride) => addRequest(ride, 'realtime'),
    );

    // Fallback polling every 30s in case realtime disconnects silently
    const pollInterval = setInterval(async () => {
      await refreshOffers();
      // A ride support assigns directly comes with no offer (00628): useDriverRideInit's trip
      // poll looks for it, also over TripCompleteView, where this poll is off.
    }, 30000);

    return () => {
      channelRef.current?.unsubscribe();
      channelRef.current = null;
      clearInterval(pollInterval);
      offNetwork();
      offForeground.remove();
    };
  }, [isOnline, addRequest, removeRequest, clearRequests]);
}

/**
 * Driver ride actions: accept, advance status, cancel.
 */
export function useDriverRideActions() {
  const profile = useDriverStore((s) => s.profile);
  const user = useAuthStore((s) => s.user);
  // BUG-219: stable refs via per-key selectors (see useDriverRideInit).
  const removeRequest = useDriverRideStore((s) => s.removeRequest);
  const reset = useDriverRideStore((s) => s.reset);
  const channelRef = useRef<{ unsubscribe: () => void } | null>(null);
  const activeChannelIdRef = useRef<string | null>(null);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      channelRef.current?.unsubscribe();
      activeChannelIdRef.current = null;
    };
  }, []);

  // TG-96: the step a dropped tap left unconfirmed (services/pendingTripStep, kept across a
  // remount and a restart). It is sent again on its own when the line comes back (NetInfo, or
  // every 15 s, below), but the screen still waits for the server's answer. Without it a dropped
  // "Iniciar viaje" went out only when the driver tapped again, and the server's pickup_at, which
  // ends the paid wait, came that much later.
  const resendStepRef = useRef<(lineIsBack: boolean) => void>(() => {});
  // "Enviar ahora" of the question about a step the phone did not save.
  const sendUnsavedStepRef = useRef<(stepId: string) => void>(() => {});
  const driverId = profile?.id;
  useEffect(() => {
    useDriverRideStore.setState((s) => ({
      offerNotices: Object.fromEntries(Object.entries(s.offerNotices).filter(([key]) => key.startsWith(`${driverId}|`))),
      offerFailure: s.offerFailure?.driverId === driverId ? s.offerFailure : null,
    }));
    if (driverId) void loadPendingTripStep(driverId);
  }, [driverId]);

  // Replay status taps that an older build queued while the driver had no coverage. Since TG-96
  // (2026-12) a failed step is no longer queued (see advanceStatus); this only drains what is
  // left on the phone, 12 h at most (MAX_AGE_MS). Those drivers were told it would be sent.
  // Mirrors the GPS buffer's strategy (locationBuffer, BUG-273 v2): NetInfo
  // only fires on a connectivity STATE change, and on Cuban networks the
  // connection often stays nominally "online" while individual POSTs fail, so
  // a periodic retry is what actually drains the queue.
  useEffect(() => {
    initStatusTransitionBuffer().catch(() => {});

    const send = async (t: BufferedTransition): Promise<FlushVerdict> => {
      try {
        await driverService.updateRideStatus(t.rideId, t.status as RideStatus, {
          driverLat: t.driverLat ?? undefined,
          driverLng: t.driverLng ?? undefined,
        });
        return 'applied';
      } catch (err) {
        if (isNetworkError(err)) return 'retry';
        // The server made a decision — the trip moved on, or it rejected the
        // transition outright. Either way replaying it again would spin, and a
        // toast now would be about something the driver did minutes ago.
        logger.warn('[DriverRide] queued transition rejected on replay', {
          rideId: t.rideId,
          status: t.status,
          error: String((err as { message?: string })?.message ?? err),
        });
        return 'permanent_failure';
      }
    };

    const tryFlush = (lineIsBack = false) => {
      if (!getDriverOnlineStatus()) return;
      flushTransitions(send).catch(() => { /* best effort */ });
      resendStepRef.current(lineIsBack);
    };

    const netUnsubscribe = NetInfo.addEventListener((state) => {
      if (state.isConnected && state.isInternetReachable !== false && getDriverOnlineStatus()) tryFlush(true);
    });
    const offConnectivity = subscribeConnectivity(() => { if (getDriverOnlineStatus()) tryFlush(true); });
    const interval = setInterval(() => tryFlush(), 15_000);
    tryFlush();

    return () => {
      netUnsubscribe();
      offConnectivity();
      clearInterval(interval);
    };
  }, []);

  const completingRef = useRef(false);

  const acceptingRef = useRef(false);

  const acceptRide = useCallback(async (rideId: string) => {
    if (!profile || profile.status !== 'approved' || !getDriverOnlineStatus()) return;
    const offered = useDriverRideStore.getState().incomingRequests.find((r) => r.id === rideId);
    const window = offered?.offer_expires_at;
    if (window && Date.parse(window) <= serverNowMs()) return;
    const noticeKey = offerAttemptKey(profile.id, rideId, window);
    const notice = useDriverRideStore.getState().offerNotices[noticeKey];
    if (notice && !notice.verified) return;
    // Bug 22: Block accept while completing previous ride
    if (completingRef.current) {
      Toast.show({ type: 'info', text1: i18next.t('driver:common.completing_ride', { defaultValue: 'Completando viaje anterior...' }) });
      return;
    }
    // BUG-005 fix: Prevent double-tap race condition
    if (acceptingRef.current || useDriverRideStore.getState().acceptingOffer) return;
    acceptingRef.current = true;
    useDriverRideStore.setState({ acceptingOffer: noticeKey });
    const acceptDeadline = performance.now() + STEP_TIMEOUT_MS;
    // A reconcile can load this ride before the accept's reply arrives, or after a dropped
    // connection lost it: the driver accepted it, so it is not announced as assigned by support.
    // Cleared once the server answers; an earlier attempt with no answer keeps it.
    const earlierAttemptPending = acceptAttemptedRideIds.includes(rideId);
    markAcceptAttempt(rideId);
    // Who the accept is for, and what the screen had applied when it left: its answer, or its
    // read-back, goes on screen only if it is newer (TG-96).
    const owner = tripOwner(profile.id, null, { kind: 'accept', n: useDriverRideStore.getState().beginAttempt('accept') });

    // The ride is this driver's: from the accept's own answer, or from a read-back that found the
    // accept had landed although its answer got lost (TG-96 point 1).
    const showAccepted = (ride: Awaited<ReturnType<typeof driverService.acceptRideWithEligibility>>) => {
      if (!ownsTrip(owner)) return;
      const currentOffer = useDriverRideStore.getState().incomingRequests.find((r) => r.id === rideId);
      if (currentOffer && currentOffer.offer_expires_at !== window) return;
      if (ride.id !== rideId || ride.driver_id !== profile.id) return;
      if (useDriverRideStore.getState().applyServerTrip(ride, owner) === 'stale') {
        logger.info('[Accept] answer older than the screen, not shown', { ride_id: rideId });
        return;
      }
      // PR G — emit lifecycle log on accept (mirrors the rider side's
      // [MAP:ride] feed so grep can correlate both perspectives).
      mapLogger.tripLifecycle({
        event: 'accept',
        ride_id: rideId,
        app: 'driver',
      });

      // 2. Only broadcast AFTER DB confirms success (BUG-005 fix)
      const user = useAuthStore.getState().user;
      const loc = useLocationStore.getState();
      const vehicle = vehicleToAnnounce(profile.id, ride.vehicle_id);
      if (user && loc.latitude && loc.longitude) {
        const broadcastData: DriverAcceptedBroadcast = {
          type: 'driver_accepted',
          driverId: profile.id,
          name: user.full_name,
          avatarUrl: user.avatar_url,
          vehicleType: vehicle?.type ?? '',
          rating: profile.rating_avg ?? null,
          location: { latitude: loc.latitude, longitude: loc.longitude },
          vehicleMake: vehicle?.make ?? null,
          vehicleModel: vehicle?.model ?? null,
          vehicleColor: vehicle?.color ?? null,
          vehiclePlate: vehicle?.plate_number ?? null,
        };
        presenceService.broadcastDriverAccepted(rideId, broadcastData);
      }
      clearAcceptAttempt(rideId);
      useDriverRideStore.setState((s) => ({ offerFailure: null, offerNotices: Object.fromEntries(Object.entries(s.offerNotices).filter(([key]) => !key.startsWith(`${profile.id}|${rideId}|`))) }));
      removeRequest(rideId);
      triggerHaptic('success');
      playSound('ride_accepted');

      // Clean up previous subscription before creating new one (with dedup)
      if (activeChannelIdRef.current === ride.id) {
        logger.info('[Subscription] Dedup prevented', { ride_id: ride.id });
      } else {
        if (channelRef.current) {
          const oldChannel = channelRef.current;
          channelRef.current = null;
          oldChannel.unsubscribe();
        }
        activeChannelIdRef.current = ride.id;
        const rideOwner = tripOwner(profile.id, ride.id);
        channelRef.current = rideService.subscribeToRide(ride.id, (updated) => {
          const store = useDriverRideStore.getState();
          if (ownsTrip(rideOwner)) store.applyServerTrip(updated, store.tripTicket());
        });
      }
    };

    try {
      const uncertainEarlierWindow = Object.keys(useDriverRideStore.getState().offerNotices).some((key) => key.startsWith(`${profile.id}|${rideId}|`));
      if (uncertainEarlierWindow) {
        const assignment = await withActionTimeout(driverService.getActiveTrip(profile.id), ACCEPT_REREAD_TIMEOUT_MS);
        if (!ownsTrip(owner)) return;
        if (assignment) { if (assignment.id === rideId) showAccepted(assignment); else useDriverRideStore.getState().applyServerTrip(assignment, owner); return; }
        const pendingOffers = await withActionTimeout(rideService.getSearchingRides(), ACCEPT_REREAD_TIMEOUT_MS);
        if (!ownsTrip(owner) || !pendingOffers.some((r) => r.id === rideId && r.offer_expires_at === window
            && !!window && Date.parse(window) > serverNowMs())) return;
      }
      // #9b: refresh heartbeat right before accepting. Android throttles the
      // JS heartbeat timer in background, so accept_ride_v2's >3min stale gate
      // can reject an otherwise-valid accept. One fresh beat heals that race.
      //
      // Time-boxed: this beat is a courtesy, and an un-bounded await let it
      // hold the whole accept hostage. Measured on driver 438528b0
      // (2026-08-14): connectivity blackouts of 28-99s straddling both of his
      // offer windows, offers that expired in his hand, and ZERO
      // accept_ride_v2 attempts logged server-side — the taps never left the
      // phone. If the beat can't land in time we go straight to the accept;
      // worst case the stale gate trips and the driver gets the existing
      // "Reconectando… toca aceptar de nuevo" toast, which is honest.
      await withTimeout(
        driverService.sendHeartbeat(profile.id),
        ACCEPT_PREFLIGHT_TIMEOUT_MS,
      ).catch(() => {});

      // 1. RPC call FIRST — database determines who wins the race
      if (!ownsTrip(owner) || !getDriverOnlineStatus() || performance.now() >= acceptDeadline || (window && Date.parse(window) <= serverNowMs())
          || useDriverRideStore.getState().incomingRequests.find((r) => r.id === rideId)?.offer_expires_at !== window) return;
      const ride = await withActionTimeout(driverService.acceptRideWithEligibility(rideId, profile.id), Math.max(1, acceptDeadline - performance.now()));
      showAccepted(ride);
    } catch (err: unknown) {
      if (!ownsTrip(owner)) return;
      // Supabase postgrest and network errors are plain objects (not Error instances) with
      // shape { code, message, details, hint }; RPC business errors thrown from
      // driver.service.ts are Error with .message = server error code. A network failure has
      // code '' (TG-96 point 1: the old `code ?? message` read it as the empty code).
      const rawMsg = acceptErrorCode(err) ?? '';
      const errorMessages: Record<string, { title: string; subtitle?: string; type: 'error' | 'info' }> = {
        ride_already_taken: {
          title: i18next.t('driver:common.ride_already_accepted'),
          type: 'info',
        },
        offer_not_found_or_expired: {
          title: i18next.t('driver:common.offer_expired', { defaultValue: 'La oferta expiró' }),
          subtitle: i18next.t('driver:common.offer_expired_sub', { defaultValue: 'Espera la próxima oferta.' }),
          type: 'info',
        },
        ride_not_found: {
          title: i18next.t('driver:common.ride_not_found', { defaultValue: 'Viaje no disponible' }),
          type: 'error',
        },
        driver_not_online: {
          title: i18next.t('driver:common.driver_not_online', { defaultValue: 'Debes estar en línea para aceptar viajes' }),
          type: 'error',
        },
        // #11: this is a transient timing race (the JS heartbeat lapsed while
        // backgrounded), not the driver's internet. The pre-accept beat above
        // usually heals it; if it still trips, one retry tap succeeds. Honest,
        // actionable copy beats the misleading "connection lost".
        driver_stale_heartbeat: {
          title: i18next.t('driver:common.driver_stale_heartbeat', { defaultValue: 'Reconectando…' }),
          subtitle: i18next.t('driver:common.driver_stale_heartbeat_sub', { defaultValue: 'Consulta la oferta antes de volver a aceptar.' }),
          type: 'info',
        },
        driver_has_active_ride: {
          title: i18next.t('driver:common.driver_has_active_ride', { defaultValue: 'Ya tienes un viaje activo' }),
          type: 'error',
        },
        driver_not_found: {
          title: i18next.t('driver:common.driver_not_found_profile', { defaultValue: 'Perfil de conductor no encontrado' }),
          type: 'error',
        },
        service_config_missing: {
          title: i18next.t('driver:common.service_config_missing', { defaultValue: 'Servicio temporalmente no disponible' }),
          subtitle: i18next.t('driver:common.service_config_missing_sub', { defaultValue: 'Intenta con otra oferta en unos segundos.' }),
          type: 'error',
        },
        unauthorized: {
          title: i18next.t('driver:common.unauthorized', { defaultValue: 'Sesión inválida' }),
          type: 'error',
        },
        unauthenticated: {
          title: i18next.t('driver:common.unauthorized', { defaultValue: 'Sesión inválida' }),
          type: 'error',
        },
        insufficient_balance: {
          title: i18next.t('driver:common.insufficient_balance', {
            defaultValue: 'Saldo insuficiente para aceptar',
          }),
          subtitle: i18next.t('driver:common.insufficient_balance_sub', {
            defaultValue: 'Recarga tu billetera antes de aceptar este viaje.',
          }),
          type: 'error',
        },
        // 00337 (PR-CORP-4): corporate ride belongs to a fleet_owner
        // corp and this driver isn't a member of its fleet. The dispatch
        // (00336) shouldn't have offered it, but a race or out-of-band
        // accept attempt can still hit here. Toast explains it clearly.
        not_in_fleet: {
          title: i18next.t('driver:common.not_in_fleet', {
            defaultValue: 'Este viaje es de una flota',
          }),
          subtitle: i18next.t('driver:common.not_in_fleet_sub', {
            defaultValue: 'No perteneces a la flota corporativa que paga este viaje.',
          }),
          type: 'info',
        },
        // 00861: his vehicle changed as he accepted. Saved a moment earlier, the offer is just gone.
        vehicle_cannot_carry: {
          title: i18next.t('driver:common.vehicle_cannot_carry'),
          subtitle: i18next.t('driver:common.vehicle_cannot_carry_sub'),
          type: 'info',
        },
      };
      const entry = errorMessages[rawMsg];
      // TG-96 point 1: no answer is not a "no". The accept may have landed with its answer lost:
      // ask the server for this driver's trip. If it is not this ride, say so and keep the card;
      // its own countdown removes it when the offer runs out.
      if (!entry && isConnectionFailure(err)) {
        recheckConnectivity();
        useDriverRideStore.getState().setOfferNotice(noticeKey, i18next.t('driver:home.accept_unconfirmed'));
        logger.warn('[Accept] no answer from the server', { ride_id: rideId, error: describeError(err) });
        let landed: Awaited<ReturnType<typeof driverService.getActiveTrip>> = null;
        try {
          const trip = await withActionTimeout(driverService.getActiveTrip(profile.id), ACCEPT_REREAD_TIMEOUT_MS);
          if (trip?.id === rideId) landed = trip;
        } catch (rereadErr: unknown) {
          logger.warn('[Accept] read-back failed', { ride_id: rideId, error: describeError(rereadErr) });
        }
        if (!ownsTrip(owner)) return;
        if (landed) {
          showAccepted(landed);
          return;
        }
        Toast.show({
          type: 'error',
          text1: i18next.t('driver:common.accept_offline_title', { defaultValue: 'No se pudo aceptar: sin conexión' }),
          text2: i18next.t('driver:common.accept_offline_body', {
            defaultValue: 'No pudimos confirmar que aceptaste esta oferta.',
          }),
          visibilityTime: 6000,
        });
        return;
      }
      // A known code is the server's "no". After an earlier attempt that got no answer, though,
      // a retry's "no" (already taken, offer gone) may mean that attempt went through.
      if (entry && !earlierAttemptPending) clearAcceptAttempt(rideId);
      // Enrich insufficient_balance subtitle with the actual numbers so the
      // driver sees exactly how much they need. We read the payload the
      // service stashed on the Error instance (driver.service.ts).
      if (entry && rawMsg === 'insufficient_balance') {
        const payload = (err as { rpcPayload?: { balance_trc?: number; required_trc?: number } })
          ?.rpcPayload;
        const bal = payload?.balance_trc;
        const req = payload?.required_trc;
        if (typeof bal === 'number' && typeof req === 'number') {
          entry.subtitle = i18next.t('driver:common.insufficient_balance_detail', {
            defaultValue: 'Necesitas {{req}} TriciCoin. Tu saldo actual: {{bal}} TriciCoin.',
            req,
            bal,
          });
        }
      }
      if (entry) {
        useDriverRideStore.setState({ offerFailure: { driverId: profile.id, message: [entry.title, entry.subtitle].filter(Boolean).join('. ') } });
        Toast.show({ type: entry.type, text1: entry.title, text2: entry.subtitle });
      } else {
        // Unknown error — do NOT fall back to "ride_already_accepted".
        // Surface the real reason so drivers aren't misled when the RPC
        // never even fired (e.g. RLS denied a pre-RPC SELECT, network error).
        Toast.show({
          type: 'error',
          text1: i18next.t('driver:common.accept_failed', { defaultValue: 'No se pudo aceptar el viaje' }),
          text2: rawMsg ? String(rawMsg).slice(0, 120) : undefined,
        });
        logger.error('[Accept] unknown failure', { ride_id: rideId, error: describeError(err) });
      }
      removeRequest(rideId);
    } finally {
      acceptingRef.current = false;
      if (useDriverRideStore.getState().acceptingOffer === noticeKey) useDriverRideStore.setState({ acceptingOffer: null });
    }
  }, [profile, removeRequest]);

  const advanceStatus = useCallback(async (advOpts?: { confirmFar?: boolean; resend?: boolean; keptStepId?: string }) => {
    // Prevent double execution. A tap while the previous one is still travelling sends nothing:
    // on a slow line the step would otherwise go twice (TG-96 point 4).
    if (completingRef.current || useDriverRideStore.getState().isAdvancing) return;
    const closeState = useDriverRideStore.getState();
    if (profile && closeState.activeTrip && (closeState.closeClaims[`${profile.id}|${closeState.activeTrip.id}`] || getPendingRideCloses(profile.id).some((m) => m.rideId === closeState.activeTrip?.id))) return;
    const { activeTrip } = useDriverRideStore.getState();
    if (!activeTrip || !profile) return;
    // The automatic resend of a dropped step: only while the trip is still where the tap left it.
    // It is silent unless the server takes the step.
    const resend = advOpts?.resend === true;
    let confirmFar = advOpts?.confirmFar === true;
    let stepId: string | null = null;
    // A step that is already kept: the resend, or the driver's own "Enviar ahora" of one the phone did
    // not save (keptStepId), which is a tap like any other from here on.
    if (resend || advOpts?.keptStepId !== undefined) {
      const pending = getPendingTripStep(profile.id);
      if (!pending || pending.rideId !== activeTrip.id || pending.fromStatus !== activeTrip.status) {
        clearPendingTripStep(profile.id);
        return;
      }
      if (advOpts?.keptStepId !== undefined && pending.id !== advOpts.keptStepId) return;
      if (!canSendPendingTripStep(profile.id, pending.id)) return;
      // "El pasajero ya llegó" is sent again as the driver confirmed it (00537).
      confirmFar = pending.confirmFar === true;
      stepId = pending.id;
    }

    const nextStatus = NEXT_STATUS[activeTrip.status];
    if (!nextStatus) {
      console.warn('[DriverRide] No valid next status for:', activeTrip.status);
      return;
    }

    // TG-160: a destination request still waits for the passenger. Another ordinary «Llegué» from
    // outside the radius would only be gated again: nothing is sent, and the sheet keeps the wait.
    // "El pasajero ya llegó" (confirmFar) and the audited manual arrival are their own paths.
    if (nextStatus === 'arrived_at_destination' && !confirmFar) {
      const loc = useLocationStore.getState();
      if (holdsDestinationArrival(activeTrip, useDriverRideStore.getState().arrivalWait, loc)) {
        if (resend) clearPendingTripStep(profile.id);
        else sayArrival('waiting', 'destination', activeTrip);
        return;
      }
    }

    // Immediate visual feedback: the spinner on the button. The button is shared by every mounted
    // copy of these actions: only this attempt frees it (TG-96).
    const token = useDriverRideStore.getState().beginAdvance();
    // Who this step is for: this account, this ride, this attempt. Every result below passes ownsTrip
    // before it touches or says anything.
    let owner = tripOwner(profile.id, activeTrip.id, { kind: 'step', n: token });
    let completingHere = false;
    const release = () => {
      if (completingHere) completingRef.current = false;
      useDriverRideStore.getState().endAdvance(token);
    };

    // TG-96: the step is on the phone before it is sent, so a process that dies while it travels (or
    // while its read-back does) still sends it again after a restart. It is cleared once the server
    // takes it, refuses it, or the trip is no longer where the tap left it.
    if (nextStatus !== 'completed' && stepId === null) {
      const kept = getPendingTripStep(profile.id);
      const context = stepEpochs.get(profile.id);
      const sameEpoch = !context || context.step !== kept || context.epoch === owner.epoch;
      const step = kept?.rideId === activeTrip.id && kept.fromStatus === activeTrip.status && sameEpoch
        ? { id: kept.id, stored: savePendingTripStep(profile.id) }
        : setPendingTripStep({
          driverId: profile.id, rideId: activeTrip.id, fromStatus: activeTrip.status, ...(confirmFar ? { confirmFar } : {}),
        });
      stepEpochs.set(profile.id, { step: getPendingTripStep(profile.id), epoch: owner.epoch });
      stepId = step.id;
      const stored = await withActionTimeout(step.stored, STEP_STORE_TIMEOUT_MS).catch(() => false);
      // The trip left the screen, or moved, while the step was being stored: nothing to send.
      if (!ownsTrip(owner) || useDriverRideStore.getState().activeTrip?.status !== activeTrip.status) {
        clearPendingTripStep(profile.id, step.id);
        release();
        return;
      }
      // The phone did not save it (no space, a stuck storage). It does not go out on its own until it is
      // saved: the write that is running, or the resend's next attempt, sends it then. A phone like that
      // must not stop the trip, so the driver can send it now, told what it takes.
      if (!stored) {
        logger.warn('[DriverRide] the step is not saved on the phone yet, not sent', { ride_id: activeTrip.id, next_status: nextStatus });
        release();
        const tapOwner = owner;
        void step.stored.then((saved) => {
          if (saved && ownsTrip(tapOwner)) resendStepRef.current(true);
        });
        triggerHaptic('warning');
        Alert.alert(
          i18next.t('driver:trip.step_not_saved_title', { defaultValue: 'No pudimos guardar el paso' }),
          i18next.t('driver:trip.step_not_saved_body', {
            defaultValue: 'Tu teléfono no lo guardó, quizás porque le falta espacio. Seguimos intentando y lo enviamos cuando se guarde. Si lo envías ahora, no cierres la app hasta que se confirme.',
          }),
          [
            { text: i18next.t('driver:trip.step_not_saved_wait', { defaultValue: 'Esperar' }), style: 'cancel' },
            {
              text: i18next.t('driver:trip.step_not_saved_send', { defaultValue: 'Enviar ahora' }),
              onPress: () => { if (ownsTrip(tapOwner)) sendUnsavedStepRef.current(step.id); },
            },
          ],
        );
        return;
      }
    }
    if (nextStatus !== 'completed' && !getDriverOnlineStatus()) { release(); return; }
    if (nextStatus !== 'completed') markTripStepSent(profile.id);

    // The same owner, with what the screen has applied now that the step leaves: its answer, or its
    // read-back, goes on screen only if it is newer (TG-96).
    owner = tripOwner(owner.driverId, owner.rideId, owner.attempt);

    // Only this tap's step: a later tap on this trip keeps its own.
    const clearMyStep = () => {
      if (stepId !== null) clearPendingTripStep(profile.id, stepId);
    };

    // What the driver feels and reads once the server has the step: from its own answer, or from
    // a read-back that found the step already there (TG-76).
    const announceStep = (status: RideStatus) => {
      // PR G — surface lifecycle transitions on the [MAP:ride] tag so
      // QA can correlate driver-side status changes with map/route/GPS
      // events filtered by the same prefix.
      const lifecycleEvent: 'driver_en_route' | 'arrived_pickup' | 'started' | 'arrived_dropoff' | 'completed' =
        status === 'driver_en_route' ? 'driver_en_route'
        : status === 'arrived_at_pickup' ? 'arrived_pickup'
        : status === 'in_progress' ? 'started'
        : status === 'arrived_at_destination' ? 'arrived_dropoff'
        : 'completed';
      mapLogger.tripLifecycle({
        event: lifecycleEvent,
        ride_id: activeTrip.id,
        app: 'driver',
      });
      // UX: confirm the status change with haptic + a context-specific toast.
      // Previously only the final "completed" step had feedback — drivers
      // had no cue whether their tap registered, especially at
      // arrived_at_pickup / in_progress which matter operationally
      // (passenger has arrived; trip is now metered).
      useDriverRideStore.setState({ tripNotice: null });
      triggerHaptic('success');
      if (status === 'arrived_at_pickup') {
        Toast.show({
          type: 'info',
          text1: i18next.t('driver:trip.arrived_pickup_title', { defaultValue: 'Llegaste al pasajero' }),
          text2: i18next.t('driver:trip.arrived_pickup_sub', { defaultValue: 'Espera al pasajero y toca "Iniciar viaje"' }),
          visibilityTime: 2500,
        });
      } else if (status === 'in_progress') {
        Toast.show({
          type: 'success',
          text1: i18next.t('driver:trip.started_title', { defaultValue: 'Viaje iniciado' }),
          visibilityTime: 1500,
        });
      } else if (status === 'arrived_at_destination') {
        Toast.show({
          type: 'info',
          text1: i18next.t('driver:trip.at_dest_title', { defaultValue: 'Llegaste al destino' }),
          text2: i18next.t('driver:trip.at_dest_sub', { defaultValue: 'Toca "Finalizar viaje" para cobrar' }),
          visibilityTime: 2500,
        });
      }
    };

    // The server took the step. Puts its snapshot of this trip on screen (the step's own answer, or a
    // read-back that found the step there) through the version gate, and says what is on screen: the
    // step's confirmation when the screen shows the step, "Tu viaje se actualizó" when it shows another
    // status (a newer snapshot took it further while the step travelled), nothing on a finished trip.
    // The kept step is done unless the screen has something newer: then the trip on screen decides. If
    // it is back where the tap left it (given back at accepted, 00686) the step is sent again;
    // otherwise the resend finds the trip moved and drops it.
    const showServerStep = (serverTrip: Ride, opts?: { partial?: boolean }) => {
      if (useDriverRideStore.getState().applyServerTrip(serverTrip, owner, opts) !== 'stale') clearMyStep();
      const shown = useDriverRideStore.getState().activeTrip;
      if (!shown) return;
      if (shown.status === nextStatus) {
        announceStep(nextStatus);
      } else if (shown.status !== activeTrip.status && !isFinishedTripStatus(shown.status)) {
        triggerHaptic('success');
        Toast.show({
          type: 'info',
          text1: i18next.t('driver:trip.trip_updated_title', { defaultValue: 'Tu viaje se actualizó' }),
          text2: i18next.t('driver:trip.trip_updated_msg', { defaultValue: 'Te mostramos el estado actual del viaje.' }),
          visibilityTime: 5000,
        });
      }
    };

    // Captured outside the try: the far-pin prompt in the catch measures the
    // distance from where the driver was when he tapped.
    let tapLat: number | null = null;
    let tapLng: number | null = null;

    try {
      if (nextStatus === 'completed') {
        completingRef.current = true;
        completingHere = true;
        const close = await runRideClose(owner, 'regular', async (deadline, canDispatch) => {
          // Sent for the signature only: since 00744 the server measures the duration itself, from
          // pickup_at to the arrival at the destination, and answers it (actual_duration_s). This one
          // runs on the phone's clock, which can be an hour off; it is shown only when the server
          // does not answer (a server without 00744).
          const pickupTime = activeTrip.pickup_at
            ? new Date(activeTrip.pickup_at).getTime()
            : activeTrip.accepted_at
              ? new Date(activeTrip.accepted_at).getTime()
              : Date.now() - 60000;
          const actualDurationS = Math.round((Date.now() - pickupTime) / 1000);

          // Calculate distance from GPS trail, fall back to estimate
          let actualDistanceM = activeTrip.estimated_distance_m;
          let gpsPointCount = 0;
          try {
            const distResult = await withActionTimeout(locationService.calculateRideDistance(activeTrip.id), Math.max(1, deadline - performance.now()), 'FINISH_TIMEOUT');
            gpsPointCount = distResult.point_count ?? 0;
            if (gpsPointCount >= 2) {
              actualDistanceM = distResult.distance_m;
            }
          } catch {
            // Fall back to estimated distance
          }
          if (!canDispatch()) throw Object.assign(new Error('Close preparation expired'), { code: 'FINISH_TIMEOUT' });

          // BUG-291: defensive sanity clamp on the GPS-derived distance.
          // Until the SQL-side fixes ship (calculate_ride_distance currently
          // sums haversine across NULL/0,0 points which produces multi-thousand-km
          // garbage when a single sample is corrupt; complete_ride_and_pay
          // applies no cap on actual_distance_m), an absurd value would flow
          // straight into the fare formula. QA Round 2 produced 24,619 km on a
          // 2km Vedado trip and charged the customer 1,440 CUP. Clamp to
          // estimated × 1.5 with an absolute 100km ceiling (Cuba is ~1,200 km
          // long; a single ride does not realistically exceed 100km in-app).
          // Result: even if the GPS / SQL fails, the rider and driver see
          // sensible numbers and the driver still gets credit for the trip.
          const estimatedM = activeTrip.estimated_distance_m ?? 0;
          const HARD_DISTANCE_CEILING_M = 100_000; // 100 km
          const sanityCap = estimatedM > 0
            ? Math.min(estimatedM * 1.5, HARD_DISTANCE_CEILING_M)
            : HARD_DISTANCE_CEILING_M;
          if (actualDistanceM > sanityCap) {
            console.warn(
              `[DriverRide] GPS distance ${actualDistanceM}m exceeds sanity cap ${sanityCap}m (estimated ${estimatedM}m) — clamping`,
            );
            // Prefer the estimate when it's available; otherwise the ceiling.
            actualDistanceM = estimatedM > 0 ? estimatedM : sanityCap;
          }

          // Warn if GPS trail is suspiciously sparse per-km (possible fraud or GPS issue)
          const distanceKm = actualDistanceM / 1000;
          const pointsPerKm = distanceKm > 0 ? gpsPointCount / distanceKm : 0;
          // TG-109: told after the server answers, with the fare it charged (below). Before, a toast
          // said "la tarifa se ajustará automáticamente" here, cut with "…", and on a ride with the
          // estimate snapshot the GPS does not change the fare at all (TG-96).
          const lowGps = pointsPerKm < 3 && estimatedM > 0 && actualDistanceM < estimatedM * 0.5;
          if (lowGps) {
            console.warn(`[DriverRide] Low GPS quality: ${gpsPointCount} points, actual=${actualDistanceM}m vs estimated=${estimatedM}m`);
          }


          if (!canDispatch() || !getDriverOnlineStatus()
              || useDriverRideStore.getState().activeTrip?.status !== activeTrip.status) {
            throw Object.assign(new Error('Close preparation expired'), { code: 'FINISH_TIMEOUT' });
          }
          const payment = await driverService.completeRide({ rideId: activeTrip.id, driverId: profile.id, actualDistanceM, actualDurationS });
          if (!payment || !Number.isFinite(payment.final_fare_cup) || payment.final_fare_cup < 0) throw new Error('Unconfirmed payment result');
          return { ...payment, preparedDistanceM: actualDistanceM, preparedDurationS: actualDurationS, lowGps };
        });
        if (!ownsTrip(owner)) return;
        if (close.kind !== 'result') {
          release();
          if (close.kind === 'not_saved') useDriverRideStore.setState({ tripNotice: { rideId: activeTrip.id, message: i18next.t('driver:trip.close_not_sent') } });
          if (close.kind === 'pending') await reconcilePendingRideCloses(profile.id);
          return;
        }
        const result = close.value;
        await settleConfirmedClose({
          ...withServerCompletion(activeTrip, {
            final_fare_cup: result.final_fare_cup, payment_method: result.payment_method ?? activeTrip.payment_method,
            cash_amount_cup: result.cash_amount_cup ?? undefined, wallet_amount_cup: result.wallet_amount_cup ?? undefined,
            wait_time_charge_cup: result.wait_time_charge_cup ?? undefined, wait_time_minutes: result.wait_time_minutes ?? undefined,
            // The commission the server charged, for the close (TG-109: a company with a lower rate, a rate that
            // changed since the ride was created) and for the home's last earning (TG-110 B1).
            commission_amount: Number.isFinite(result.commission_amount) ? result.commission_amount : undefined,
          }),
          version: typeof result.ride_version === 'number' ? result.ride_version : undefined,
          actual_distance_m: result.actual_distance_m ?? result.server_distance_m ?? result.preparedDistanceM,
          actual_duration_s: result.actual_duration_s !== undefined ? result.actual_duration_s : result.preparedDurationS,
          excess_distance_uncharged_m: result.excess_distance_uncharged_m ?? 0,
          share_token: result.share_token,
          completed_at: new Date().toISOString(),
        }, owner, close.marker, true);
        if ((result.wait_time_charge_cup ?? 0) > 0 && result.wait_time_minutes == null) fillWaitMinutes(activeTrip.id, owner);
        // TG-109: "GPS limitado" only when the fare came from the GPS trail (a ride without the
        // estimate snapshot, complete_ride_and_pay's legacy path), and with that fare, whole. With the
        // snapshot the fare is the agreed one, whatever the GPS recorded, so there is nothing to say.
        if (result.lowGps && result.strict_parity_applied === false && ownsTrip(owner)) {
          // In the ride's unit, as DriverPaymentLine shows it: credit-only rides in TriciCoin.
          const charged = result.payment_method === 'tricicoin' || result.payment_method === 'corporate'
            ? formatTRC(result.final_fare_cup)
            : formatCUP(result.final_fare_cup);
          Toast.show({
            type: 'info',
            text1: i18next.t('driver:trip.low_gps_title', { defaultValue: 'GPS limitado' }),
            text2: i18next.t('driver:trip.low_gps_fare', { amount: charged, defaultValue: 'La tarifa quedó en {{amount}}' }),
            visibilityTime: 6000,
          });
        }
      } else {
        // BUG-244: send driver GPS coords for proximity gate when transitioning
        // to arrived_at_pickup or arrived_at_destination. Other transitions
        // (driver_en_route, in_progress) pass without geo check.
        const needsGeoCheck = nextStatus === 'arrived_at_pickup' || nextStatus === 'arrived_at_destination';
        const driverLat = useLocationStore.getState().latitude;
        const driverLng = useLocationStore.getState().longitude;
        tapLat = needsGeoCheck ? driverLat ?? null : null;
        tapLng = needsGeoCheck ? driverLng ?? null : null;
        // TG-76: bounded, so the button cannot spin for a minute. Past the limit the catch reads
        // the ride back: the step may have landed with its answer still on the way.
        const result = await withActionTimeout(driverService.updateRideStatus(activeTrip.id, nextStatus, {
          driverLat: tapLat ?? undefined,
          driverLng: tapLng ?? undefined,
          // 00537 far-pin override: only meaningful on arrived_at_destination
          // (the server rejects it elsewhere by design).
          confirmFar: confirmFar && nextStatus === 'arrived_at_destination',
        }), resend ? STEP_RESEND_TIMEOUT_MS : STEP_TIMEOUT_MS);
        if (!ownsTrip(owner)) return;
        // 00537: the override went through — close the modal if it was open.
        if (result?.far_from_pin_override) {
          useDriverRideStore.getState().setFarPinPrompt(null);
        }
        // If gated by proximity, the backend stored gps_override_requested_at
        // and is awaiting rider confirmation. Show driver a waiting state.
        if (result?.gated && result.reason === 'pending_rider_confirmation') {
          // TG-160: keep the wait on the sheet, not only in a 4 s toast. The request UUID (00783)
          // lets the sheet ask the server whether the audited destination arrival is available.
          const wait: ArrivalWait = {
            rideId: activeTrip.id,
            target: result.target === 'pickup' || result.target === 'destination' ? result.target : null,
            requestId: typeof result.request_id === 'string' ? result.request_id : null,
            answer: result.answer === 'rejected' ? 'rejected' : 'pending',
            rejectionId: typeof result.rejection_id === 'string' ? result.rejection_id : null,
            // What the wait is for, so a later row that cleared the request retires it (review B1).
            rideVersion: typeof result.ride_version === 'number' ? result.ride_version : null,
            dropoff: activeTrip.dropoff_location ?? null,
          };
          useDriverRideStore.getState().setArrivalWait(wait);
          logger.info('[DriverRide] arrival waits for the passenger', { ride_id: activeTrip.id, target: result.target ?? null });
          // The notice says what the sheet shows (TG-403). The passenger may have said no before, and the
          // server keeps it; or yes while this answer travelled, which tellArrivalYes tells once the button is free.
          // No distance here: the server's is a straight line, and the screen already gives the one of the road (TG-78).
          const shown = destinationConfirmationState(useDriverRideStore.getState().activeTrip, wait, null, null);
          if (shown.kind === 'waiting' || shown.kind === 'rejected') sayArrival(shown.kind, shown.target, activeTrip);
          // The row on screen may still carry an earlier answer that ran out: this one is the server's word.
          else if (shown.kind === 'none') {
            sayArrival(wait.answer === 'rejected' ? 'rejected' : 'waiting', wait.target ?? (nextStatus === 'arrived_at_pickup' ? 'pickup' : 'destination'), activeTrip);
          }
          // Don't update local trip status — wait for rider confirmation
          clearMyStep();
          release();
          return;
        }
        // The step's own answer, with the version update_ride_status_versioned read after it (00731).
        // It does not bring the rest of the row (driver_arrived_at, pickup_at, a fare changed just
        // before): partial, so the next read of the ride, at the same version, completes it.
        showServerStep({
          ...(useDriverRideStore.getState().activeTrip ?? activeTrip),
          status: result.ride_status ?? nextStatus,
          version: typeof result.ride_version === 'number' ? result.ride_version : undefined,
        }, { partial: true });
      }
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      logger.error('[DriverRide] advanceStatus failed', { error: describeError(err), nextStatus });

      if (!ownsTrip(owner)) return;

      // 00537 (incident b428022b): the dropoff pin can be geocoded far from the
      // real destination — the driver IS there but the proximity gate rejects
      // with DETAIL too_far_for_bypass. Instead of a dead-end error toast (which
      // once made a driver drive 1.6 km back to a phantom pin), offer the
      // explicit override: "the passenger already arrived — finish here".
      // Destination only; a pickup too-far keeps the plain server message.
      if (
        (err as { code?: string })?.code === 'TOO_FAR_FOR_BYPASS' &&
        nextStatus === 'arrived_at_destination' &&
        !advOpts?.confirmFar &&
        !resend
      ) {
        const dropoff = activeTrip.dropoff_location;
        const distanceM =
          tapLat != null && tapLng != null && dropoff
            ? Math.round(haversineDistance(
                { latitude: tapLat, longitude: tapLng },
                dropoff,
              ))
            : null;
        // Telemetry the server can't record (its RAISE rolls back): every
        // blocked attempt becomes visible in validation_events / admin.
        logRideValidationEvent(activeTrip.id, 'complete_blocked_distance', {
          distance_m: distanceM,
        }).catch(() => { /* fire-and-forget */ });
        useDriverRideStore.getState().setFarPinPrompt({ distanceM });
        clearMyStep();
        release();
        return;
      }

      // TG-96 / TG-76: the screen never moves ahead of the server. A step that failed, or had no
      // answer in time, may still have landed (its answer lost or slow, or a second tap after the
      // first one did land): read the ride back before saying anything.
      //
      // Until 2026-12 a dropped step was queued and the screen moved on. The queue kept one step
      // per ride, so "Voy en camino" then "Llegué" offline replayed a jump the server refuses
      // (accepted -> arrived_at_pickup), and checkActive put the screen back at "Aceptado". The
      // case that queue was for, the dropoff with no data, is covered by the server: 00521 takes
      // the GPS trail as proof of arrival and "Ya terminé el viaje" (00697) walks every missing
      // step from it. Payments use read-only pending checks and are never replayed.
      // A resend that still had no answer stays pending, without a read-back: the 5 s trip poll
      // picks up a step that lands late, and a short resend holds the button less.
      if (isConnectionFailure(err)) recheckConnectivity();
      if (resend && isConnectionFailure(err)) {
        markTripStepSent(profile.id);
        return;
      }
      if (nextStatus !== 'completed') {
        let fresh: Awaited<ReturnType<typeof driverService.getActiveTrip>> = null;
        let rereadOk = false;
        try {
          fresh = await withActionTimeout(driverService.getActiveTrip(profile.id), REREAD_TIMEOUT_MS);
          rereadOk = true;
        } catch (rereadErr: unknown) {
          logger.warn('[DriverRide] step read-back failed', { error: describeError(rereadErr), nextStatus });
        }
        if (!ownsTrip(owner)) return;
        if (rereadOk && fresh?.id === activeTrip.id && stepLanded(fresh.status, nextStatus)) {
          logger.info('[DriverRide] step landed although its answer did not', {
            ride_id: activeTrip.id, next_status: nextStatus, server_status: fresh.status,
          });
          showServerStep(fresh);
          return;
        }
        if (rereadOk && fresh?.id !== activeTrip.id) {
          // The trip is no longer this driver's active one: the trip poll says why within 5 s.
          // A refusal the server made is still shown below.
          clearMyStep();
          if (isConnectionFailure(err) || resend) return;
        } else if (isConnectionFailure(err)) {
          // A newer snapshot the read-back found (the ride given back at `accepted`, 00686) goes on
          // screen; the resend then sees the trip moved and drops the step.
          if (rereadOk && fresh) useDriverRideStore.getState().applyServerTrip(fresh, owner);
          // Still no answer. The step stays kept (since before it was sent) for the automatic
          // resend; say so, once: the resend itself is silent until the server takes the step.
          markTripStepSent(profile.id);
          if (!resend) {
            triggerHaptic('warning');
            Toast.show({
              type: 'error',
              text1: i18next.t('driver:trip.step_not_sent_title', { defaultValue: 'No se pudo confirmar el paso' }),
              text2: i18next.t('driver:trip.step_not_sent_body', {
                defaultValue: 'Todavía no está confirmado. Lo reenviamos cuando vuelva la señal, o puedes tocar de nuevo.',
              }),
              visibilityTime: 6000,
            });
          }
          return;
        }
      }

      // A refusal the server made (too far, GPS required, ...): the driver needs its message.
      clearMyStep();
      useDriverRideStore.setState({ tripNotice: { rideId: activeTrip.id, message: `${i18next.t('driver:trip.status_update_failed')}. ${errMsg}` } });
      if (resend) {
        logger.warn('[DriverRide] resent step refused', { error: describeError(err), nextStatus });
        return;
      }
      Toast.show({
        type: 'error',
        text1: i18next.t('driver:trip.status_update_failed'),
        text2: errMsg,
      });
    } finally {
      release();
    }
  }, [profile]);

  // `expected` is the consequence the cancel sheet showed (00726): the server cancels nothing when it
  // is no longer its verdict, and the outcome 'verdict_changed' keeps the sheet open to show the new one.
  const cancelTrip = useCallback(async (
    reason: CancellationReasonCode,
    note?: string | null,
    expected?: DriverCancellationExpectation | null,
  ): Promise<DriverCancelOutcome> => {
    const { activeTrip } = useDriverRideStore.getState();
    if (activeTrip && driverId && (useDriverRideStore.getState().closeClaims[`${driverId}|${activeTrip.id}`] || getPendingRideCloses(driverId).some((m) => m.rideId === activeTrip.id))) return 'failed';
    if (!activeTrip || !driverId) return 'already_closed';

    // Mark the driver's own cancel so the foreground poll doesn't mistake
    // the vanishing active trip for a passenger cancellation. clearTrip()
    // clears it via reset(); the catch clears it if the RPC failed.
    useDriverRideStore.getState().setDriverCanceling(true);
    // Who the cancellation is for. Its ride can leave the screen before the answer comes (support took
    // it and assigned another, another driver signed in): whoever took it off cleaned up after it.
    const owner = tripOwner(driverId, activeTrip.id, { kind: 'cancel', n: useDriverRideStore.getState().beginAttempt('cancel') });

    const clearTrip = () => {
      // F3 — unbind the background location task on cancel so it doesn't keep
      // uploading to a ride that no longer exists. Cancelling a trip does not
      // end the shift, so an on-shift driver keeps the service and its
      // heartbeat and stays matchable.
      unbindBgLocationFromRide(driverId);
      void forgetOpenTrip(driverId, activeTrip.id);
      channelRef.current?.unsubscribe();
      channelRef.current = null;
      activeChannelIdRef.current = null;
      reset();
    };

    try {
      const loaded = await withActionTimeout(loadPendingRideCloses(driverId), 2000).catch(() => false);
      if (!ownsTrip(owner)) return 'failed';
      if (!loaded || getPendingRideCloses(driverId).some((m) => m.rideId === activeTrip.id)) {
        useDriverRideStore.getState().setDriverCanceling(false);
        return 'failed';
      }
      // 00726 (TG-64): the reason, the driver's text, and the pause of offers it may start.
      const { driverCancellation } = await rideService.driverCancelRide(activeTrip.id, reason, note, expected ?? null);
      const cancelledHere = ownsTrip(owner);
      if (cancelledHere) clearTrip();
      // The pause of offers is the driver's, not the ride's.
      if (!isAccountSignedIn(driverId)) return 'cancelled';
      const until = driverCancellation?.pause_until ?? null;
      const toast = pauseToast(until, driverCancellation?.pause_minutes ?? 0,
        (key, opts) => i18next.t(key, opts), formatTime);
      if (until && toast) {
        useOfferPauseStore.getState().setPausedUntil(until);
        Toast.show({ type: 'info',
          text1: cancelledHere ? i18next.t('driver:trip.cancel_success') : toast,
          text2: cancelledHere ? toast : undefined,
          visibilityTime: 6000 });
      } else if (cancelledHere) {
        Toast.show({ type: 'info', text1: i18next.t('driver:trip.cancel_success') });
      }
      return 'cancelled';
    } catch (err: unknown) {
      if (!ownsTrip(owner)) return 'already_closed';
      const outcome = cancelErrorOutcome(err);
      // The ride was already terminal before this call landed: the passenger or
      // an admin cancelled it first, or this is a double-tap. The trip IS gone,
      // so tear down exactly like a success. Reporting "cancel failed" here
      // would be a lie AND would strand a dead trip on the driver's screen.
      if (outcome === 'already_closed') {
        clearTrip();
        Toast.show({
          type: 'info',
          text1: i18next.t('driver:trip.cancel_already_closed'),
        });
        return outcome;
      }
      // The server's verdict is no longer the one the sheet showed (00726): nothing was cancelled.
      // The trip goes on, and the sheet asks again and shows the new verdict.
      if (outcome === 'verdict_changed') {
        logger.info('[DriverRide] cancelTrip: the verdict changed, nothing cancelled', { rideId: activeTrip.id });
        useDriverRideStore.getState().setDriverCanceling(false);
        return outcome;
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      logger.error('[DriverRide] cancelTrip failed', { error: errMsg, rideId: activeTrip.id });
      useDriverRideStore.getState().setDriverCanceling(false);
      // The sheet only sends what the server accepts; these come from an older server or a race.
      const code = (err as { code?: string })?.code;
      const text2 = code === 'DRIVER_CANCEL_NOTE_REQUIRED'
        ? i18next.t('driver:trip.cancel_note_required', { defaultValue: 'Escribe qué pasó para poder cancelar.' })
        : code === 'PARCEL_ON_BOARD' ? i18next.t('driver:parcel.cancel_refused') : undefined;
      Toast.show({ type: 'error', text1: i18next.t('driver:trip.cancel_failed'), text2 });
      return 'failed';
    }
  }, [reset, driverId]);

  const clearCompletedTrip = useCallback(() => {
    channelRef.current?.unsubscribe();
    channelRef.current = null;
    activeChannelIdRef.current = null;
    // The only thing that ends a charged trip for the app (TG-76).
    const { activeTrip, setActiveTrip } = useDriverRideStore.getState();
    // TG-110 m3 B1: the ride's owner is its driver_id, not the profile on screen now. A ride of the
    // previous account still on screen after a change of account is forgotten from that account's
    // open trips and never feeds the current one's "+2.210 CUP" (nor its late snapshot read).
    const owner = activeTrip?.driver_id ?? driverId;
    if (owner && activeTrip) void forgetOpenTrip(owner, activeTrip.id);
    if (driverId && activeTrip && activeTrip.driver_id === driverId) {
      // The home's "+2.210 CUP" (TG-110): only a figure the server stands behind.
      const netCup = reliableRideNet(activeTrip);
      useLastRideStore.getState().setLast({ driverId, rideId: activeTrip.id, netCup });
      // TG-110 B1: a close confirmed by reading the ride (lost answer, offline replay, support) has no
      // commission on the row, and no row has the subsidy of a promotion (TG-36). The server recorded
      // both (the read of the summary, getDriverFareMoney): ask once, and only fill this ride's figure
      // if it is still the last one closed, by this owner, and he is still on screen.
      if (netCup === null && reliableRideNet({ ...activeTrip, commission_amount: 0, promo_subsidy_cup: 0 }) !== null) {
        const closed = activeTrip as typeof activeTrip & { commission_amount?: number | null };
        void Promise.resolve().then(() => rideService.getDriverFareMoney(closed.id)).then((money) => {
          const figure = reliableRideNet({
            ...closed, commission_amount: money.commissionCup ?? closed.commission_amount, promo_subsidy_cup: money.subsidyCup,
          });
          const last = useLastRideStore.getState().last;
          if (figure === null || last?.rideId !== closed.id || last.driverId !== driverId) return;
          if (useDriverStore.getState().profile?.id !== driverId) return;
          useLastRideStore.getState().fillNet(driverId, closed.id, figure);
        }).catch((err) => console.warn('[DriverRide] Could not read what the last ride left:', err));
      }
    }
    setActiveTrip(null);
  }, [driverId]);

  // 00537: driver dismissed the far-pin override modal without finishing.
  // Log it (telemetry parity with complete_blocked_distance) and close.
  const dismissFarPinPrompt = useCallback(() => {
    const { activeTrip, farPinPrompt } = useDriverRideStore.getState();
    if (activeTrip && farPinPrompt) {
      logRideValidationEvent(activeTrip.id, 'far_pin_override_canceled', {
        distance_m: farPinPrompt.distanceM,
      }).catch(() => { /* fire-and-forget */ });
    }
    useDriverRideStore.getState().setFarPinPrompt(null);
  }, []);

  // The flush effect's timer and NetInfo listener resend a dropped step through this (TG-96).
  resendStepRef.current = (lineIsBack: boolean) => {
    if (!getDriverOnlineStatus()) return;
    const pending = profile ? getPendingTripStep(profile.id) : null;
    if (!pending) return;
    // After a restart the trip loads from the server a moment later: wait for it, the resend is
    // checked against it.
    const trip = useDriverRideStore.getState().activeTrip;
    if (!trip) return;
    // The distance in time, in either direction: a phone clock set back an hour (common in Cuba when
    // the line returns) must not stop the resend for that hour.
    if (!lineIsBack && Math.abs(Date.now() - lastTripStepSendAt(pending.driverId)) < STEP_RESEND_EVERY_MS) return;
    // "Iniciar viaje" sent from the dropoff would bill the trip as waiting: "Ya terminé el viaje"
    // is offered there.
    if (pending.fromStatus === 'arrived_at_pickup' && madeTheTrip(trip, useLocationStore.getState())) {
      useDriverRideStore.setState({ tripNotice: { rideId: trip.id, message: i18next.t('driver:trip.pending_start_at_destination') } });
      return;
    }
    // The phone has not saved it yet: save it first, and send it once it is there.
    if (!canSendPendingTripStep(pending.driverId, pending.id)) {
      const owner = tripOwner(pending.driverId, trip.id);
      void savePendingTripStep(pending.driverId).then((saved) => {
        if (saved && ownsTrip(owner)) resendStepRef.current(true);
      });
      return;
    }
    // Sent without saving by the driver's choice: it is saved as soon as the phone can.
    void savePendingTripStep(pending.driverId);
    void advanceStatus({ resend: true });
  };
  sendUnsavedStepRef.current = (stepId: string) => {
    if (!driverId) return;
    allowUnsavedTripStep(driverId, stepId);
    void advanceStatus({ keptStepId: stepId });
  };
  const isAdvancing = useDriverRideStore((s) => s.isAdvancing);
  const farPinPrompt = useDriverRideStore((s) => s.farPinPrompt);

  return { acceptRide, advanceStatus, cancelTrip, clearCompletedTrip, dismissFarPinPrompt, isAdvancing, farPinPrompt };
}
