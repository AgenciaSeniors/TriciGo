import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { driverService } from '@tricigo/api';
import { isFinishAwaitingRider } from '@tricigo/utils';
import i18next from 'i18next';
import type { Ride } from '@tricigo/types';
import { useDriverRideStore } from '@/stores/ride.store';
import { ownsTrip, tripOwner } from '@/stores/tripOwner';
import { useDriverStore } from '@/stores/driver.store';
import { withServerCompletion } from '@/utils/completedTrip';
import { reconcilePendingRideCloses, settleConfirmedClose } from './useDriverRide';
import { finishRideFailure, type FinishRidePhase } from './finishRidePhase';
import { withActionTimeout, REREAD_TIMEOUT_MS } from '@/utils/rideActionOutcome';
import { getDriverOnlineStatus, subscribeConnectivity } from '@/lib/connectivity';
import {
  clearPendingRideClose, closeCallOutstanding, closeRevision, getPendingRideCloses, loadPendingRideCloses,
  readPendingRideClose, runRideClose, sameClose, savePendingRideClose, subscribeRideClose,
  type PendingRideClose,
} from '@/services/pendingRideClose';

export type { FinishRidePhase } from './finishRidePhase';

/**
 * The first GPS finish ('checking', never a continuation) asked the passenger: the server row holds an
 * unanswered or answered request in the same step it left. Only that call can have created it.
 */
function isLostRiderRequest(marker: PendingRideClose, row: Ride): boolean {
  return marker.phase === 'checking' && marker.path === 'gps' && row.status === marker.fromStatus
    && Number.isFinite(Date.parse(row.finish_requested_at ?? ''));
}
const CASH_AFTER_MS = 60_000;

export function useFinishRide() {
  const trip = useDriverRideStore((s) => s.activeTrip);
  const driverId = useDriverStore((s) => s.profile?.id);
  const claim = useDriverRideStore((s) => trip && driverId ? s.closeClaims[`${driverId}|${trip.id}`] : undefined);
  const queued = useDriverRideStore((s) => s.queuedFinish);
  const advancing = useDriverRideStore((s) => s.isAdvancing);
  useSyncExternalStore(subscribeRideClose, closeRevision, closeRevision);
  const marker = driverId ? getPendingRideCloses(driverId).find((m) => m.rideId === trip?.id) : undefined;
  const [phase, setPhase] = useState<FinishRidePhase>('idle');
  const [visible, setVisible] = useState(false);
  const [cashAvailable, setCashAvailable] = useState(false);
  const inFlight = useRef(false);
  const answeredRequests = useRef(new Set<string>());
  const cashNotBefore = useRef(0);
  const mounted = useRef(true);
  const busy = !!claim || queued?.rideId === trip?.id && !!queued;

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { setPhase('idle'); setVisible(false); setCashAvailable(false); }, [trip?.id, driverId]);
  useEffect(() => { if (driverId) void loadPendingRideCloses(driverId); }, [driverId]);

  useEffect(() => {
    if (!trip || trip.status === 'completed' || trip.status === 'canceled' || trip.status === 'disputed') {
      setPhase('idle'); setVisible(false); return;
    }
    if (marker && marker.phase !== 'awaiting_rider') {
      if (!claim && !inFlight.current) setPhase('pending');
      return;
    }
    if (marker?.phase === 'awaiting_rider' || isFinishAwaitingRider(trip)) setPhase('awaiting_rider');
  }, [trip, marker, claim]);

  const finishWith = useCallback(async (cashFallback: boolean, continuation?: PendingRideClose) => {
    const store = useDriverRideStore.getState();
    const local = store.activeTrip;
    const profileId = useDriverStore.getState().profile?.id;
    // A second confirm is dropped even before React can repaint either mounted copy.
    if (!local || !profileId || inFlight.current || store.closeClaims[`${profileId}|${local.id}`]
        || store.isDriverCanceling || !getDriverOnlineStatus() || ['completed', 'canceled', 'disputed'].includes(local.status)) return;
    const pending = getPendingRideCloses(profileId).find((m) => m.rideId === local.id);
    if (pending && (!continuation || pending.attemptId !== continuation.attemptId || pending.phase !== 'awaiting_rider')) return;
    if (store.isAdvancing) {
      // Only one intentional tap waits for a nonpayment step. An outage never creates a queued finish.
      if (!pending && !store.queuedFinish) useDriverRideStore.setState({ queuedFinish: { driverId: profileId, rideId: local.id, cashFallback, epoch: store.tripEpoch } });
      return;
    }
    inFlight.current = true;
    const owner = tripOwner(profileId, local.id, { kind: 'finish', n: store.beginAttempt('finish') });
    try {
      const outcome = await runRideClose(owner, 'gps', async (deadline, canDispatch) => {
        if (continuation) {
          const fresh = await withActionTimeout(driverService.getTripById(local.id), Math.min(REREAD_TIMEOUT_MS, Math.max(1, deadline - performance.now())));
          const asked = Date.parse(continuation.requestedAt ?? '');
          if (!fresh || fresh.id !== local.id || fresh.driver_id !== profileId || fresh.status !== local.status
              || Date.parse(fresh.finish_requested_at ?? '') !== asked
              || Date.parse(fresh.finish_rejected_at ?? '') >= asked
              || (!cashFallback && !(Date.parse(fresh.finish_confirmed_at ?? '') >= asked))
              || (typeof fresh.version === 'number' && typeof local.version === 'number' && fresh.version < local.version)) {
            throw new Error('The finish request needs another check');
          }
        }
        if (!canDispatch() || !getDriverOnlineStatus()
            || useDriverRideStore.getState().activeTrip?.status !== local.status) throw new Error('Close changed before dispatch');
        const result = await driverService.finishRide(local.id, local.status, { cashFallback });
        if (result?.status === 'awaiting_rider' && Number.isFinite(Date.parse(result.requested_at))) return result;
        if (result?.status === 'completed' && Number.isFinite(result.final_fare_cup) && result.final_fare_cup >= 0) return result;
        throw new Error('Unconfirmed payment result');
      }, continuation ? { continuation, requestedAt: continuation.requestedAt } : undefined);
      if (!ownsTrip(owner)) return;
      if (outcome.kind === 'blocked') return;
      if (outcome.kind === 'not_saved') {
        useDriverRideStore.setState({ tripNotice: { rideId: local.id, message: i18next.t('driver:trip.close_not_sent') } });
        if (mounted.current) setPhase('not_saved');
        return;
      }
      if (outcome.kind === 'pending') {
        if (mounted.current) setPhase('pending');
        await reconcilePendingRideCloses(profileId);
        return;
      }
      if (outcome.kind === 'refused') {
        const failure = finishRideFailure(outcome.error);
        if (failure.action === 'wait') {
          const row = await readPendingRideClose(outcome.marker);
          if (!ownsTrip(owner) || !sameClose(outcome.marker)) return;
          const requestedAt = continuation?.requestedAt ?? row?.finish_requested_at;
          if (requestedAt) {
            await savePendingRideClose({ ...outcome.marker, phase: 'awaiting_rider', requestedAt }, outcome.marker.attemptId);
            cashNotBefore.current = Date.now() + failure.retryAfterS * 1000;
            if (mounted.current) { setCashAvailable(failure.retryAfterS === 0); setPhase('awaiting_rider'); }
          }
          return;
        }
        if (continuation?.requestedAt) answeredRequests.current.add(`${local.id}|${continuation.requestedAt}`);
        await clearPendingRideClose(outcome.marker);
        if (mounted.current && ownsTrip(owner)) setPhase(failure.action === 'phase' ? failure.phase : 'error');
        return;
      }
      const result = outcome.value;
      if (result.status === 'awaiting_rider') {
        useDriverRideStore.getState().applyServerTrip({
          ...local, finish_requested_at: result.requested_at,
          version: typeof result.ride_version === 'number' ? result.ride_version : undefined,
        }, owner, { partial: true });
        await savePendingRideClose({ ...outcome.marker, phase: 'awaiting_rider', requestedAt: result.requested_at }, outcome.marker.attemptId);
        if (mounted.current && ownsTrip(owner)) setPhase('awaiting_rider');
        return;
      }
      await settleConfirmedClose({
        ...withServerCompletion(local, { ...result, completed_at: new Date().toISOString() }),
        finished_via: result.finished_via,
        version: typeof result.ride_version === 'number' ? result.ride_version : undefined,
      }, owner, outcome.marker, true);
      if (mounted.current) { setPhase('idle'); setVisible(false); }
      // A full read enriches the same summary with server distance, wait and duration.
      void withActionTimeout(driverService.getTripById(local.id), REREAD_TIMEOUT_MS).then((row) => {
        if (row?.completed_at && ownsTrip(owner)) return settleConfirmedClose(row, owner);
      }).catch(() => {});
    } finally { inFlight.current = false; }
  }, []);

  useEffect(() => {
    if (advancing) return;
    const store = useDriverRideStore.getState();
    const intent = store.queuedFinish;
    if (!intent) return;
    useDriverRideStore.setState({ queuedFinish: null });
    if (intent.epoch === store.tripEpoch && intent.driverId === driverId && intent.rideId === store.activeTrip?.id
        && getDriverOnlineStatus()) void finishWith(intent.cashFallback);
  }, [advancing, driverId, finishWith]);

  useEffect(() => {
    if (!driverId || !trip || trip.status === 'completed') return;
    let alive = true;
    const tick = async () => {
      if (!getDriverOnlineStatus()) return;
      let current = getPendingRideCloses(driverId).find((m) => m.rideId === trip.id);
      // Restore a pre-upgrade unanswered request as a check, never a payment payload.
      if (!current && isFinishAwaitingRider(trip) && !answeredRequests.current.has(`${trip.id}|${trip.finish_requested_at}`)) {
        await savePendingRideClose({ driverId, rideId: trip.id, attemptId: `awaiting:${trip.finish_requested_at}`,
          path: 'gps', fromStatus: trip.status, phase: 'awaiting_rider', requestedAt: trip.finish_requested_at! }, null);
        return;
      }
      if (!current) return;
      const owner = tripOwner(driverId, trip.id);
      const row = await readPendingRideClose(current);
      if (!alive || !row || !ownsTrip(owner) || !sameClose(current)) return;
      if (row.driver_id !== driverId || ['completed', 'canceled', 'disputed'].includes(row.status)) {
        await reconcilePendingRideCloses(driverId); return;
      }
      if (isLostRiderRequest(current, row) && !closeCallOutstanding(current)) {
        // The first GPS finish committed a passenger request and its reply was lost. Record that request
        // before any continuation. A consumed continuation ('continuing') is never recovered this way.
        const recovered: PendingRideClose = { ...current, phase: 'awaiting_rider', requestedAt: row.finish_requested_at! };
        if (!await savePendingRideClose(recovered, current.attemptId) || !alive || !ownsTrip(owner) || !sameClose(recovered)) return;
        current = recovered;
      }
      if (current.phase !== 'awaiting_rider' || !current.requestedAt
          || Date.parse(row.finish_requested_at ?? '') !== Date.parse(current.requestedAt)) return;
      const asked = Date.parse(current.requestedAt);
      if (Date.parse(row.finish_rejected_at ?? '') >= asked) {
        answeredRequests.current.add(`${row.id}|${current.requestedAt}`);
        useDriverRideStore.getState().applyServerTrip(row, owner);
        await clearPendingRideClose(current);
        if (mounted.current && ownsTrip(owner)) setPhase('rider_rejected');
        return;
      }
      if (alive) setCashAvailable(Date.now() >= Math.max(asked + CASH_AFTER_MS, cashNotBefore.current));
      if (Date.parse(row.finish_confirmed_at ?? '') >= asked) {
        // The consumed phase is persisted by runRideClose before the one continuation can leave.
        await finishWith(false, current);
      }
    };
    void tick();
    const timer = setInterval(() => { void tick(); }, visible ? 5000 : 30_000);
    const offNetwork = subscribeConnectivity(() => { if (getDriverOnlineStatus()) void tick(); });
    const foreground = AppState.addEventListener('change', (state) => { if (state === 'active') void tick(); });
    return () => { alive = false; clearInterval(timer); offNetwork(); foreground.remove(); };
  }, [driverId, trip, visible, finishWith]);

  useEffect(() => {
    if (marker?.phase !== 'awaiting_rider' || !marker.requestedAt) return;
    const update = () => setCashAvailable(Date.now() >= Math.max(Date.parse(marker.requestedAt!) + CASH_AFTER_MS, cashNotBefore.current));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [marker]);

  return {
    phase, visible, busy, cashAvailable,
    open: () => { if (busy) return; setPhase(marker ? marker.phase === 'awaiting_rider' ? 'awaiting_rider' : 'pending' : 'confirm'); setVisible(true); },
    close: () => { if (!busy) setVisible(false); },
    confirm: () => { void finishWith(false); },
    collectCash: () => { if (cashAvailable && marker?.phase === 'awaiting_rider') void finishWith(true, marker); },
  };
}
