// TG-160: the driver sheet while an arrival waits for the passenger (00783).
//
// Reads the server's eligibility every 5 s while a destination request is open, counts down the
// server's remaining seconds, and asks again at zero. Nothing here sends an arrival on a timer:
// the audited destination arrival goes out only from confirmManual, after the driver's explicit
// second confirmation. It records the arrival only; it never completes the ride or charges.
import { useCallback, useEffect, useRef, useState } from 'react';
import Toast from 'react-native-toast-message';
import i18next from 'i18next';
import { driverService, type DestinationArrivalEligibility } from '@tricigo/api';
import { logger, usablePosition } from '@tricigo/utils';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { useLocationStore } from '@/stores/location.store';
import { ownsTrip, tripOwner } from '@/stores/tripOwner';
import { destinationConfirmationState, secondsLeft, type DestinationConfirmationState } from '@/utils/destinationConfirmation';

const POLL_MS = 5_000;

interface HeldEligibility {
  rideId: string;
  requestId: string;
  value: DestinationArrivalEligibility | null;
  receivedAtMs: number;
  /** The order in which the reads were sent: breaks a tie when the versions do not tell. */
  seq: number;
}

/**
 * Which of two answers for the same ride and request is newer. The ride version the server read
 * them at decides; only when it cannot (equal, or one of them unknown) does the later-sent read
 * win. An answer that lost (null) never replaces one that the server gave.
 */
export function newerEligibility(held: HeldEligibility | null, next: HeldEligibility): boolean {
  if (!held || held.rideId !== next.rideId || held.requestId !== next.requestId) return true;
  if (next.value === null && held.value !== null) return false;
  const a = held.value?.rideVersion ?? null;
  const b = next.value?.rideVersion ?? null;
  if (a !== null && b !== null && a !== b) return b > a;
  return next.seq > held.seq;
}

export function useDestinationArrival(): {
  state: DestinationConfirmationState;
  confirmManual: () => Promise<void>;
  submitting: boolean;
} {
  const trip = useDriverRideStore((s) => s.activeTrip);
  const wait = useDriverRideStore((s) => s.arrivalWait);
  const [held, setHeld] = useState<HeldEligibility | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const base = destinationConfirmationState(trip, wait, null, null);
  const rideId = trip?.id ?? null;
  const requestId = base.kind !== 'none' && base.target === 'destination' ? base.requestId : null;

  const seqRef = useRef(0);
  const read = useCallback(async (forRide: string, forRequest: string) => {
    const seq = ++seqRef.current;
    const driverId = useDriverStore.getState().profile?.id ?? null;
    const owner = driverId ? tripOwner(driverId, forRide) : null;
    const value = await driverService.getDestinationArrivalEligibility(forRide);
    // Only for what it was asked for: the same account and ride still on screen.
    if (owner ? !ownsTrip(owner) : useDriverRideStore.getState().activeTrip?.id !== forRide) return;
    // An answer about another request says nothing about this one.
    if (value?.requestId && value.requestId !== forRequest) return;
    const next: HeldEligibility = { rideId: forRide, requestId: forRequest, value, receivedAtMs: Date.now(), seq };
    setHeld((prev) => (newerEligibility(prev, next) ? next : prev));
  }, []);

  useEffect(() => {
    if (!rideId || !requestId) { setHeld(null); return; }
    void read(rideId, requestId);
    const timer = setInterval(() => { void read(rideId, requestId); }, POLL_MS);
    return () => clearInterval(timer);
  }, [rideId, requestId, read]);

  // The countdown ticks only while the server said "too soon".
  const counting = !!held && held.value?.reason === 'too_soon' && held.value.manualEnabled;
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [counting]);

  const current = held && held.rideId === rideId && held.requestId === requestId ? held : null;
  const remaining = current ? secondsLeft(current.value?.remainingS ?? null, current.receivedAtMs, nowMs) : null;

  // At zero, ask the server again; the phone never unlocks the action by itself.
  const askedAtZero = useRef<string | null>(null);
  useEffect(() => {
    if (!rideId || !requestId || !counting || remaining !== 0) return;
    const key = `${requestId}:${current?.receivedAtMs ?? 0}`;
    if (askedAtZero.current === key) return;
    askedAtZero.current = key;
    void read(rideId, requestId);
  }, [rideId, requestId, counting, remaining, current?.receivedAtMs, read]);

  const state = destinationConfirmationState(trip, wait, current?.value ?? null, remaining);

  const confirmManual = useCallback(async () => {
    const st = useDriverRideStore.getState();
    const screen = st.activeTrip;
    const driverId = useDriverStore.getState().profile?.id;
    const decision = destinationConfirmationState(screen, st.arrivalWait, current?.value ?? null, remaining);
    if (!screen || !driverId || submittingRef.current) return;
    if (decision.kind !== 'waiting' || !decision.manualAvailable || !decision.requestId) return;
    const loc = useLocationStore.getState();
    const position = usablePosition(loc.latitude, loc.longitude);
    if (!position) {
      Toast.show({ type: 'error', text1: i18next.t('driver:trip.arrival_manual_no_gps') });
      return;
    }
    const owner = tripOwner(driverId, screen.id);
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const result = await driverService.manualDestinationArrival(screen.id, decision.requestId, position);
      if (!ownsTrip(owner)) return;
      const now = useDriverRideStore.getState().activeTrip ?? screen;
      useDriverRideStore.getState().applyServerTrip({
        ...now,
        status: result.ride_status as typeof now.status,
        version: result.ride_version ?? undefined,
      }, owner, { partial: true });
      useDriverRideStore.getState().setArrivalWait(null);
    } catch (err) {
      if (!ownsTrip(owner)) return;
      logger.warn('[DriverRide] manual destination arrival failed', { ride_id: screen.id, code: (err as { code?: string }).code ?? null });
      Toast.show({ type: 'error', text1: i18next.t('driver:trip.arrival_manual_failed') });
      // A lost answer may hide a saved arrival: read the ride back before offering the action again.
      try {
        const fresh = await driverService.getTripById(screen.id);
        if (fresh && ownsTrip(owner)) useDriverRideStore.getState().applyServerTrip(fresh, owner);
      } catch { /* the 5 s poll reads it */ }
      if (ownsTrip(owner)) void read(screen.id, decision.requestId);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [current, remaining, read]);

  return { state, confirmManual, submitting };
}
