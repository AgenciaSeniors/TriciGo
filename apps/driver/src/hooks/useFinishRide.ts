import { useCallback, useEffect, useRef, useState } from 'react';
import { driverService, notificationService, rideService } from '@tricigo/api';
import { isFinishAwaitingRider, playSound, triggerHaptic } from '@tricigo/utils';
import i18next from 'i18next';
import Toast from 'react-native-toast-message';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { withServerCompletion } from '@/utils/completedTrip';
import { unbindBgLocationFromRide } from './useDriverRide';
import { FINISH_TIMEOUT_MS, finishRideFailure, withFinishTimeout, type FinishRidePhase } from './finishRidePhase';
import { REREAD_TIMEOUT_MS, describeError, withActionTimeout } from '@/utils/rideActionOutcome';

export type { FinishRidePhase } from './finishRidePhase';

const POLL_MS = 5000;
// With the sheet closed the driver is not looking: ask less often. Each call locks the ride
// and writes a log row (seen on the emulator: 309 calls in 45 min at 5 s).
const POLL_HIDDEN_MS = 30_000;
const CASH_AFTER_MS = 60_000;

export function useFinishRide() {
  const trip = useDriverRideStore((s) => s.activeTrip);
  const [phase, setPhase] = useState<FinishRidePhase>('idle');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cashAvailable, setCashAvailable] = useState(false);
  const cashAtRef = useRef<number | null>(null);
  const serverCashAtRef = useRef(0);
  const inFlightRef = useRef(false);
  // Only the driver's own request: a background poll in flight must not swallow a tap on the
  // banner (seen on the emulator, where a poll took 16 s and the first tap did nothing).
  const tapInFlightRef = useRef(false);
  // A tap that arrives while a background poll is in flight, or while a step travels (the automatic
  // resend of a dropped one holds the button up to 10 s), runs right after it.
  // Tied to the ride it was tapped on: it never runs against another ride.
  const queuedRef = useRef<{ rideId: string; cashFallback: boolean } | null>(null);
  const runQueuedRef = useRef<() => void>(() => {});
  const mountedRef = useRef(true);
  const closedRideRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    setPhase('idle');
    setVisible(false);
    setCashAvailable(false);
    cashAtRef.current = null;
    serverCashAtRef.current = 0;
    closedRideRef.current = null;
  }, [trip?.id]);

  // Restore an unanswered request after a remount, but do not reopen a sheet the driver dismissed.
  useEffect(() => {
    if (!trip || closedRideRef.current === trip.id) return;
    if (['completed', 'canceled', 'disputed'].includes(trip.status)) {
      setPhase('idle');
      setVisible(false);
    } else if (isFinishAwaitingRider(trip)) {
      const asked = Date.parse(trip.finish_requested_at ?? '');
      cashAtRef.current ??= (Number.isFinite(asked) ? asked : Date.now()) + CASH_AFTER_MS;
      setPhase((current) => current === 'idle' ? 'awaiting_rider' : current);
    }
  }, [trip]);

  // fromPoll: the background check while waiting for the passenger. A dropped connection there
  // is expected (Cuba) and retried by the next tick, so it must not toast on every tick.
  const finishWith = useCallback(async (cashFallback: boolean, fromPoll = false) => {
    const local = useDriverRideStore.getState().activeTrip;
    const state = useDriverRideStore.getState();
    if (!local || state.isDriverCanceling
        || ['completed', 'canceled', 'disputed'].includes(local.status)) {
      // A queued tap that finds the ride already closed must not leave the buttons busy.
      if (!fromPoll && !inFlightRef.current) {
        tapInFlightRef.current = false;
        if (mountedRef.current) setBusy(false);
      }
      return;
    }
    if (inFlightRef.current || state.isAdvancing) {
      if (!fromPoll) {
        queuedRef.current = { rideId: local.id, cashFallback };
        tapInFlightRef.current = true;
        setBusy(true);
      }
      return;
    }
    inFlightRef.current = true;
    // Only the driver's own taps show as busy: a background poll must not disable the buttons.
    if (!fromPoll) {
      tapInFlightRef.current = true;
      setBusy(true);
    }
    // What the screen had applied when the finish left: its answer, or the read-back, goes on
    // screen only if it is newer (TG-96).
    const ticket = useDriverRideStore.getState().tripTicket();
    // Still this trip, and not the same ride back after the app cleared the screen: an answer from
    // before says nothing about it.
    const isCurrent = () => {
      const store = useDriverRideStore.getState();
      return mountedRef.current && store.activeTrip?.id === local.id && store.tripTicket().epoch === ticket.epoch;
    };
    // The ride is completed on the server: from the RPC's answer, or from the read-back below.
    const showCompleted = (completed: typeof local) => {
      useDriverRideStore.getState().applyServerTrip(completed, ticket, { partial: true });
      const shown = useDriverRideStore.getState().activeTrip;
      // Something newer than this answer is on screen (it never moves the screen back).
      if (shown?.id !== local.id || shown.status !== 'completed') return;
      // Mirror normal completion: keep the on-shift heartbeat and send the receipt without blocking.
      unbindBgLocationFromRide(useDriverStore.getState().profile?.id);
      notificationService.sendRideReceipt(local.id, local.customer_id)
        .catch((error: unknown) => console.warn('[Receipt] email failed:', error));
      triggerHaptic('success');
      playSound('trip_completed');
      setPhase('idle');
      setVisible(false);
      closedRideRef.current = local.id;
    };
    /**
     * TG-76: the call failed or had no answer in FINISH_TIMEOUT_MS, but the server may have done it
     * (seen on 2026-12-06: "Sin conexión" with the trip already charged). Read the ride before
     * saying so. True when the read-back explained the outcome. It never calls the server again:
     * a second driver_finish_ride on a completed ride would answer ride_changed, never charge.
     */
    const settleFromServer = async (): Promise<boolean> => {
      let row: Awaited<ReturnType<typeof driverService.getTripById>> = null;
      try {
        row = await withActionTimeout(driverService.getTripById(local.id), REREAD_TIMEOUT_MS);
      } catch (rereadErr: unknown) {
        console.warn('[FinishRide] read-back failed:', describeError(rereadErr));
        return false;
      }
      if (!row || !isCurrent()) return false;
      if (row.status === 'completed') {
        showCompleted({
          ...withServerCompletion(local, row),
          finished_via: row.finished_via ?? local.finished_via,
          version: row.version,
        });
        return true;
      }
      if (row.status === 'canceled' || row.status === 'disputed') {
        Toast.show({
          type: 'info',
          text1: i18next.t('driver:trip.finish_ride_closed', { defaultValue: 'Este viaje ya se cerró' }),
        });
        closedRideRef.current = local.id;
        setVisible(false);
        setPhase('idle');
        return true;
      }
      if (isFinishAwaitingRider(row)) {
        const asked = Date.parse(row.finish_requested_at ?? '');
        cashAtRef.current = Math.max(
          (Number.isFinite(asked) ? asked : Date.now()) + CASH_AFTER_MS,
          serverCashAtRef.current,
        );
        setCashAvailable(Date.now() >= cashAtRef.current);
        setPhase('awaiting_rider');
        return true;
      }
      return false;
    };
    try {
      let expectedStatus = local.status;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const result = await withFinishTimeout(
            driverService.finishRide(local.id, expectedStatus, { cashFallback }),
            FINISH_TIMEOUT_MS,
          );
          if (!isCurrent()) return;
          if (result.status === 'awaiting_rider') {
            const asked = Date.parse(result.requested_at);
            cashAtRef.current = Math.max(
              (Number.isFinite(asked) ? asked : Date.now()) + CASH_AFTER_MS,
              serverCashAtRef.current,
            );
            setCashAvailable(Date.now() >= cashAtRef.current);
            setPhase('awaiting_rider');
            return;
          }

          // Payment fields come from the RPC even if the summary refresh fails or is stale.
          const completedAt = new Date().toISOString();
          showCompleted({
            ...withServerCompletion(local, { ...result, completed_at: completedAt }),
            finished_via: result.finished_via,
            // driver_finish_ride_versioned reads it after the charge (00731; without it, as before).
            version: typeof result.ride_version === 'number' ? result.ride_version : undefined,
          });
          // The trip screen unmounts as soon as the trip shows completed, so this refresh
          // checks the store's trip, not mountedRef: it brings the distance and duration
          // the server recorded (seen on the emulator: "0.0 km" without it).
          void rideService.getRideWithDriver(local.id).then((row) => {
            if (useDriverRideStore.getState().activeTrip?.id !== local.id || !row?.completed_at) return;
            const current = useDriverRideStore.getState().activeTrip;
            if (current?.status !== 'completed') return;
            useDriverRideStore.getState().updateActiveTrip(withServerCompletion(current, {
              ...row, ...result, completed_at: row.completed_at,
            }));
          }).catch(() => { /* The completed RPC already supplied the charge. */ });
          return;
        } catch (error: unknown) {
          if (!isCurrent()) return;
          const failure = finishRideFailure(error, attempt > 0);
          if (failure.action === 'retry') {
            expectedStatus = failure.status;
            continue;
          }
          if (failure.action === 'notice' && fromPoll) {
            return;
          }
          if (failure.action === 'notice' && failure.key === 'trip.finish_offline') {
            if (await settleFromServer()) return;
            // The driver left this trip during the read-back: nothing to say about it.
            if (!isCurrent()) return;
          }
          if (failure.action === 'notice' || failure.action === 'close') {
            const defaults = {
              'trip.finish_offline': 'Sin conexión, prueba de nuevo',
              'trip.finish_retry': 'No se pudo terminar ahora, prueba de nuevo',
              'trip.finish_ride_closed': 'Este viaje ya se cerró',
            };
            Toast.show({ type: 'info', text1: i18next.t(`driver:${failure.key}`, { defaultValue: defaults[failure.key] }) });
            if (failure.action === 'close') {
              closedRideRef.current = local.id;
              setVisible(false);
              setPhase('idle');
            }
          } else if (failure.action === 'wait') {
            serverCashAtRef.current = Date.now() + failure.retryAfterS * 1000;
            cashAtRef.current = serverCashAtRef.current;
            setCashAvailable(failure.retryAfterS === 0);
            setPhase('awaiting_rider');
          } else {
            setPhase(failure.phase);
          }
          return;
        }
      }
    } finally {
      inFlightRef.current = false;
      if (!fromPoll) tapInFlightRef.current = false;
      if (mountedRef.current && !fromPoll) setBusy(false);
      runQueuedRef.current();
    }
  }, []);
  runQueuedRef.current = () => {
    const queued = queuedRef.current;
    if (!queued) return;
    queuedRef.current = null;
    if (mountedRef.current && useDriverRideStore.getState().activeTrip?.id === queued.rideId) {
      void finishWith(queued.cashFallback, false);
    } else {
      tapInFlightRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  // The step that held the button is done: the tap that waited for it goes now.
  const isAdvancing = useDriverRideStore((s) => s.isAdvancing);
  useEffect(() => {
    if (!isAdvancing && !inFlightRef.current) runQueuedRef.current();
  }, [isAdvancing]);

  useEffect(() => {
    if (phase !== 'awaiting_rider') return;
    const updateCash = () => setCashAvailable(cashAtRef.current !== null && Date.now() >= cashAtRef.current);
    updateCash();
    const clock = setInterval(updateCash, 1000);
    const poll = setInterval(() => { void finishWith(false, true); }, visible ? POLL_MS : POLL_HIDDEN_MS);
    return () => { clearInterval(clock); clearInterval(poll); };
  }, [phase, finishWith, visible]);

  return {
    phase, visible, busy, cashAvailable,
    open: () => {
      if (tapInFlightRef.current) return;
      setPhase((current) => current === 'awaiting_rider' ? current : 'confirm');
      setVisible(true);
    },
    close: () => { if (!tapInFlightRef.current) setVisible(false); },
    confirm: () => { void finishWith(false); },
    collectCash: () => { if (cashAvailable) void finishWith(true); },
  };
}