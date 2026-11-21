import { useCallback, useEffect, useRef, useState } from 'react';
import { driverService, notificationService, rideService } from '@tricigo/api';
import { isFinishAwaitingRider, playSound, triggerHaptic } from '@tricigo/utils';
import i18next from 'i18next';
import Toast from 'react-native-toast-message';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { withServerCompletion } from '@/utils/completedTrip';
import { unbindBgLocationFromRide } from './useDriverRide';
import { finishRideFailure, type FinishRidePhase } from './finishRidePhase';

export type { FinishRidePhase } from './finishRidePhase';

const POLL_MS = 5000;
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

  // fromPoll: the 5 s check while waiting for the passenger. A dropped connection there is
  // expected (Cuba) and retried by the next tick, so it must not toast every 5 s.
  const finishWith = useCallback(async (cashFallback: boolean, fromPoll = false) => {
    const local = useDriverRideStore.getState().activeTrip;
    const state = useDriverRideStore.getState();
    if (!local || inFlightRef.current || state.isAdvancing || state.isDriverCanceling
        || ['completed', 'canceled', 'disputed'].includes(local.status)) return;
    inFlightRef.current = true;
    setBusy(true);
    const isCurrent = () => mountedRef.current && useDriverRideStore.getState().activeTrip?.id === local.id;
    try {
      let expectedStatus = local.status;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const result = await driverService.finishRide(local.id, expectedStatus, { cashFallback });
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

          // Mirror normal completion: keep the on-shift heartbeat and send the receipt without blocking.
          unbindBgLocationFromRide(useDriverStore.getState().profile?.id);
          notificationService.sendRideReceipt(local.id, local.customer_id)
            .catch((error: unknown) => console.warn('[Receipt] email failed:', error));
          triggerHaptic('success');
          playSound('trip_completed');
          // Payment fields come from the RPC even if the summary refresh fails or is stale.
          const completedAt = new Date().toISOString();
          useDriverRideStore.getState().updateActiveTrip({
            ...withServerCompletion(local, { ...result, completed_at: completedAt }),
            finished_via: result.finished_via,
          });
          setPhase('idle');
          setVisible(false);
          closedRideRef.current = local.id;
          void rideService.getRideWithDriver(local.id).then((row) => {
            if (!isCurrent() || !row?.completed_at) return;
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
      if (mountedRef.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (phase !== 'awaiting_rider') return;
    const updateCash = () => setCashAvailable(cashAtRef.current !== null && Date.now() >= cashAtRef.current);
    updateCash();
    const clock = setInterval(updateCash, 1000);
    const poll = setInterval(() => { void finishWith(false, true); }, POLL_MS);
    return () => { clearInterval(clock); clearInterval(poll); };
  }, [phase, finishWith]);

  return {
    phase, visible, busy, cashAvailable,
    open: () => {
      if (inFlightRef.current) return;
      setPhase((current) => current === 'awaiting_rider' ? current : 'confirm');
      setVisible(true);
    },
    close: () => { if (!inFlightRef.current) setVisible(false); },
    confirm: () => { void finishWith(false); },
    collectCash: () => { if (cashAvailable) void finishWith(true); },
  };
}