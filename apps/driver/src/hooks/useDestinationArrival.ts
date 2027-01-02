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
import { serverNowMs } from '@tricigo/api/serverClock';
import { logger, usablePosition } from '@tricigo/utils';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { useLocationStore } from '@/stores/location.store';
import { ownsTrip, tripOwner } from '@/stores/tripOwner';
import { destinationConfirmationState, secondsLeft, type DestinationConfirmationState } from '@/utils/destinationConfirmation';
import { REREAD_TIMEOUT_MS, STEP_TIMEOUT_MS, withActionTimeout } from '@/utils/rideActionOutcome';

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
 * win. A read that failed (null: transport error, missing RPC, an answer that does not parse) has
 * no version, so the order in which the reads were sent decides: a failure sent after the held
 * answer replaces it and hides the manual action, and one sent before it (arriving late) does not.
 */
export function newerEligibility(held: HeldEligibility | null, next: HeldEligibility): boolean {
  if (!held || held.rideId !== next.rideId || held.requestId !== next.requestId) return true;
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
  // A refusal the server answered for a request is final for it: kept apart from the held answer,
  // so a later failed read, which hides the manual action, does not hide the refusal too.
  const [refused, setRefused] = useState<{ rideId: string; requestId: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const base = destinationConfirmationState(trip, wait, null, null);
  const rideId = trip?.id ?? null;
  // Once the passenger said yes there is nothing left to ask the server (TG-403).
  const requestId = (base.kind === 'waiting' || base.kind === 'rejected') && base.target === 'destination' ? base.requestId : null;

  // The yes runs out by itself, with nothing else changing on screen: draw again when it does.
  const yesUntilMs = base.kind === 'confirmed' ? base.validUntilMs : null;
  useEffect(() => {
    if (yesUntilMs === null) return;
    const timer = setTimeout(() => setNowMs(Date.now()), Math.max(0, yesUntilMs - serverNowMs()));
    return () => clearTimeout(timer);
  }, [yesUntilMs]);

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
    if (value && (value.answer === 'rejected' || !!value.rejectionId)) setRefused({ rideId: forRide, requestId: forRequest });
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

  const isRefused = !!refused && refused.rideId === rideId && refused.requestId === requestId;
  const state = destinationConfirmationState(trip, wait, current?.value ?? null, remaining, isRefused);

  const confirmManual = useCallback(async () => {
    const st = useDriverRideStore.getState();
    const screen = st.activeTrip;
    const driverId = useDriverStore.getState().profile?.id;
    const decision = destinationConfirmationState(screen, st.arrivalWait, current?.value ?? null, remaining, isRefused);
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
      // The same limits as every trip step (TG-76): 20 s for the write, then the read-back below.
      const result = await withActionTimeout(
        driverService.manualDestinationArrival(screen.id, decision.requestId, position), STEP_TIMEOUT_MS);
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
        const fresh = await withActionTimeout(driverService.getTripById(screen.id), REREAD_TIMEOUT_MS);
        if (fresh && ownsTrip(owner)) useDriverRideStore.getState().applyServerTrip(fresh, owner);
      } catch { /* the 5 s poll reads it */ }
      if (ownsTrip(owner)) void read(screen.id, decision.requestId);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [current, remaining, isRefused, read]);

  return { state, confirmManual, submitting };
}
