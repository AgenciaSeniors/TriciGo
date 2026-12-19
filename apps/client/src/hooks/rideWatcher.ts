/**
 * The rider's ride watcher: recovers the active ride when the app starts and
 * keeps it in step with the server while the app runs.
 *
 * Lifted out of useRideInit (useRide.ts) so it is reachable by tests:
 * apps/client has no React Native renderer, so logic that only lives inside a
 * hook body cannot be tested. useRideInit starts it once there is a user.
 */
import { AppState } from 'react-native';
import i18next from 'i18next';
import Toast from 'react-native-toast-message';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { rideService } from '@tricigo/api';
import { triggerHaptic, trackEvent, logger, isWaitingForItsTime } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore, rideVehicleKey, rideDetailKey, unresolvedDetailGroups } from '@/stores/ride.store';
import { shouldSendSearchHeartbeat } from '@/hooks/searchHeartbeat';
import { fireRideStatusEffects } from '@/hooks/rideStatusEffects';
import type { Ride, RideWithDriver } from '@tricigo/types';

/** With no ride in memory, how often the watcher asks the server for one. */
export const ACTIVE_RIDE_LOOKUP_MS = 20_000;
/** How soon a lookup that failed (no network, a timeout) is tried again. */
export const ACTIVE_RIDE_RETRY_MS = 5_000;

/**
 * Is it time to ask the server for an active ride the app does not have?
 *
 * The rider's active ride is looked up once when the app starts. That one
 * request used to be the only one: if it failed, nothing asked again, because
 * the 3 s poll and the foreground check only refresh a ride that is already in
 * memory. On 2026-11-16 an iPhone on ETECSA data reopened the app three times
 * during a trip and the first requests after each cold start never reached the
 * server: the ride, the driver and the vehicle were gone for the rest of the
 * trip while the driver's app showed it normally.
 */
export function isActiveRideLookupDue(lastLookupAt: number, lastLookupFailed: boolean, now: number): boolean {
  return now - lastLookupAt >= (lastLookupFailed ? ACTIVE_RIDE_RETRY_MS : ACTIVE_RIDE_LOOKUP_MS);
}

/**
 * TG-170: how long a watcher waits before reading a partial driver card again (some reads of its
 * name, profile or vehicle failed on the network). The last delay repeats with no attempt limit
 * while the ride is active and assigned.
 */
export const DRIVER_DETAIL_RETRY_DELAYS_MS = [3_000, 6_000, 12_000, 30_000] as const;

const DETAIL_TERMINAL = new Set(['completed', 'canceled', 'disputed']);

/**
 * When a watcher reads the driver card again (TG-170), shared by both watchers.
 *
 * - No matching card (none, another ride, driver or vehicle): every tick, as before.
 * - A matching card with unresolved groups: after 3, 6, 12, then every 30 s (capped, no limit).
 *   Coming to the foreground allows one at once; a new (ride, driver, vehicle) key starts over.
 * - One read in flight at a time per ride; it never delays the status poll (the caller does not await it).
 * - A finished ride (a review picked from the rating queue) still gets the read it always had when
 *   no matching card is shown: once per selection, again on a foreground check (selecting it,
 *   coming back to the app). A read that failed or brought no card is retried by the poll after
 *   3, 6, 12, then every 30 s (B1); once a card landed it is never read on a timer, unless its driver
 *   identity is still pending after a transient failure (B1 v6): that card is read on the same backoff
 *   until driver_user_id arrives or a definitive answer does.
 */
export function createDriverDetailRetry(userId: string, isStopped: () => boolean) {
  // Rides with a read in flight: one at a time per ride, so a slow read of one review cannot
  // block the read of the next one selected (its late answer is dropped by stillCurrent).
  const inFlight = new Set<string>();
  let key: string | null = null;
  let failures = 0;
  let nextAt = 0;
  // The finished rides read this session (TG170-P1-01): `done` while the last read landed a card;
  // after a failed read (also of a key that landed before) the poll reads it again on the backoff (B1).
  // `done` only says the last read landed: without a matching card on screen it is never trusted.
  const terminalRead = new Map<string, { done: boolean; failures: number; nextAt: number }>();

  /**
   * A finished ride's card whose driver identity a transient failure left unread (B1 v6): rating
   * needs driver_user_id, so it is not a usable card yet. A definitive null (no 'driver' group) is.
   */
  function identityPending(card: RideWithDriver): boolean {
    return !card.driver_user_id && unresolvedDetailGroups(card).includes('driver');
  }

  function cardMatches(ride: Ride, shown: RideWithDriver | null): shown is RideWithDriver {
    return !!shown && shown.id === ride.id && shown.driver_id === ride.driver_id
      && (!Object.prototype.hasOwnProperty.call(ride, 'vehicle_id') || rideVehicleKey(shown) === rideVehicleKey(ride));
  }

  /** Should the card of `ride` be read now? */
  function due(ride: Ride, now: number, foreground: boolean): boolean {
    if (!ride.driver_id || inFlight.has(ride.id)) return false;
    const shown = useRideStore.getState().rideWithDriver;
    if (DETAIL_TERMINAL.has(ride.status)) {
      if (cardMatches(ride, shown) && !identityPending(shown)) return false;
      const read = terminalRead.get(rideDetailKey(ride));
      // A `done` read whose card is no longer on screen (another review was selected, then this
      // one again) is lost: read it now, even if the list read before it failed (review v5, B1).
      return foreground || !read || read.done || now >= read.nextAt;
    }
    if (!cardMatches(ride, shown)) return true;
    if (unresolvedDetailGroups(shown).length === 0) { key = null; failures = 0; return false; }
    const k = rideDetailKey(ride);
    if (k !== key) { key = k; failures = 0; nextAt = now; }
    return foreground || now >= nextAt;
  }

  /** The watcher committed (or tried to commit) a card read for `ride`. */
  function noteResult(ride: Ride, loaded: RideWithDriver | null, now: number): void {
    const k = rideDetailKey(ride);
    if (k !== key) { key = k; failures = 0; }
    if (loaded && unresolvedDetailGroups(loaded).length === 0) { failures = 0; nextAt = now; return; }
    failures += 1;
    nextAt = now + DRIVER_DETAIL_RETRY_DELAYS_MS[Math.min(failures, DRIVER_DETAIL_RETRY_DELAYS_MS.length) - 1]!;
  }

  /** Is `ride` still the one on screen, for this account, so an answer about it may land? */
  function stillCurrent(ride: Ride): boolean {
    if (isStopped()) return false;
    const user = useAuthStore.getState().user;
    if (!user || user.id !== userId) return false;
    const held = useRideStore.getState().activeRide;
    return !!held && held.id === ride.id && held.driver_id === ride.driver_id
      && (!DETAIL_TERMINAL.has(held.status) || DETAIL_TERMINAL.has(ride.status))
      && (!Object.prototype.hasOwnProperty.call(held, 'vehicle_id') || rideVehicleKey(held) === rideVehicleKey(ride));
  }

  /** Read the card of `ride` if it is due; never throws. */
  async function load(ride: Ride, foreground = false): Promise<void> {
    if (!due(ride, Date.now(), foreground)) return;
    inFlight.add(ride.id);
    let loaded: RideWithDriver | null = null;
    try {
      loaded = await rideService.getRideWithDriver(ride.id);
    } catch {
      loaded = null; // Retried later: every tick without a card, on the backoff with one.
    } finally {
      inFlight.delete(ride.id);
    }
    const current = stillCurrent(ride);
    if (current && loaded) useRideStore.getState().setRideWithDriver(loaded);
    if (DETAIL_TERMINAL.has(ride.status)) {
      const landedCard = useRideStore.getState().rideWithDriver;
      noteTerminal(ride, current && cardMatches(ride, landedCard) && !identityPending(landedCard));
    } else if (current) {
      noteLoaded(ride);
    }
  }

  /** A finished ride's read ended: done with a card on screen, else wait on the backoff (B1). */
  function noteTerminal(ride: Ride, landed: boolean): void {
    const k = rideDetailKey(ride);
    const read = terminalRead.get(k) ?? { done: false, failures: 0, nextAt: 0 };
    // `done` describes the last read, not any read: a key that landed a card before and then fails
    // (A, then B, then back to A with no network) must still be retried on the backoff (B1).
    if (landed) { read.done = true; read.failures = 0; }
    else {
      read.done = false;
      read.failures += 1;
      read.nextAt = Date.now()
        + DRIVER_DETAIL_RETRY_DELAYS_MS[Math.min(read.failures, DRIVER_DETAIL_RETRY_DELAYS_MS.length) - 1]!;
    }
    terminalRead.set(k, read);
  }

  /** Back off only while a matching card is on screen; without one every tick asks again. */
  function noteLoaded(ride: Ride): void {
    const shown = useRideStore.getState().rideWithDriver;
    if (cardMatches(ride, shown)) noteResult(ride, shown, Date.now());
  }

  return { load, noteLoaded, isLoading: () => inFlight.size > 0 };
}

/**
 * Start watching `userId`'s rides. Returns the function that stops it.
 */
export function startRideWatcher(userId: string): () => void {
  // BUG-277: subscribeToRide is now a no-op that returns { unsubscribe }.
  // Use a minimal interface so the type stays correct without depending on
  // the full RealtimeChannel surface.
  let channel: { unsubscribe: () => void } | null = null;
  let mounted = true;

  let lookupInFlight = false;
  let lastLookupAt = 0;
  let lastLookupFailed = false;
  const detail = createDriverDetailRetry(userId, () => !mounted);
  /** Still running for this account: every answer that can change the screen checks it after its await (B3). */
  const stillWatching = () => mounted && useAuthStore.getState().user?.id === userId;
  // The acceptance read goes through the shared detail read, with its session and selection checks (B3).
  const effects = { loadDriverDetail: (ride: Ride) => { void detail.load(ride, true); } };

  /**
   * Ask the server for the rider's active ride and show it. Runs at startup
   * and again whenever there is no ride in memory (isActiveRideLookupDue, and
   * every time the app comes back to the foreground).
   */
  async function lookUpActiveRide(): Promise<void> {
    if (lookupInFlight) return;
    lookupInFlight = true;
    lastLookupAt = Date.now();
    // The ride on screen when the lookup started. If the rider starts or ends a
    // ride before the answer arrives, the answer describes a state that is gone.
    const startedWith = useRideStore.getState().activeRide?.id ?? null;
    try {
      const active = await rideService.getActiveRide(userId);
      lastLookupFailed = false;
      if (!stillWatching()) return;
      const now = useRideStore.getState();
      if ((now.activeRide?.id ?? null) !== startedWith || (!startedWith && now.isLoading)) return;
      // BUG-220: clear stale local activeRide if server says no active ride.
      // This handles the case where the ride was canceled/completed
      // server-side but the realtime channel never delivered the UPDATE
      // event (CHANNEL_ERROR loop), leaving the customer stuck on the
      // "in-progress" UI with all pickup/dropoff inputs blocked.
      // BUG-257: but FIRST check if the pinned ride just completed —
      // we need to route the user to the rating screen, not just clear.
      if (!active && mounted) {
        const existing = useRideStore.getState().activeRide;
        if (existing) {
          // TG-170 B4: an inconclusive read keeps the ride; the next lookup asks again.
          let final: RideWithDriver | null;
          try {
            final = await rideService.getRideWithDriver(existing.id);
          } catch {
            lastLookupFailed = true;
            return;
          }
          // Stopped, or the rider moved on while this read was out (a second booking opened, B1).
          if (!stillWatching() || useRideStore.getState().activeRide?.id !== existing.id) return;
          if (final?.status === 'completed') {
            // eslint-disable-next-line no-console
            console.log('[useRideInit] ride completed since last check — routing to rating', { ride_id: existing.id });
            useRideStore.getState().updateRideFromRealtime(final);
            useRideStore.getState().setRideWithDriver(final);
            return;
          }
          // eslint-disable-next-line no-console
          console.log('[useRideInit] clearing stale local ride', {
            ride_id: existing.id,
            final_status: final?.status ?? 'not_found',
          });
          useRideStore.getState().setFlowStep('idle');
          useRideStore.getState().setActiveRide(null);
          useRideStore.getState().setRideWithDriver(null);
        }
        return;
      }
      if (!active || !mounted) return;

      // BUG-212 (9): the previous version set flowStep='searching'
      // whenever the DB read returned status='searching', and
      // overwrote the local activeRide unconditionally. This
      // produced a visible "looking for drivers" revert when the
      // hook re-ran AFTER a driver had already accepted — e.g. on
      // auth refresh or app foregrounded. The stale fetch
      // overwrote the realtime-updated state.
      //
      // Two guards:
      //   1. If the ride has a driver_id assigned, force
      //      flowStep='active' regardless of status (status may
      //      still be 'searching' for a moment between the realtime
      //      hop and the read replica catching up).
      //   2. Use updateRideFromRealtime when an activeRide is
      //      already in the store — its forward-only validation
      //      prevents a 'searching' from clobbering 'accepted'.
      const existing = useRideStore.getState().activeRide;
      if (existing && existing.id === active.id) {
        if (!useRideStore.getState().updateRideFromRealtime(active)) return;
      } else {
        useRideStore.getState().setActiveRide(active);
      }

      const hasDriver = !!active.driver_id;
      if (active.status === 'searching' && !hasDriver) {
        useRideStore.getState().setFlowStep('searching');
      } else if (active.status === 'completed') {
        useRideStore.getState().setFlowStep('completed');
      } else if (active.status === 'canceled') {
        useRideStore.getState().setFlowStep('idle');
      } else {
        useRideStore.getState().setFlowStep('active');
      }

      // Subscribe to updates
      channel?.unsubscribe();
      // BUG-075: Wrap subscription in try-catch to prevent leaked null reference on error
      try {
        channel = rideService.subscribeToRide(active.id, (ride) => {
          useRideStore.getState().updateRideFromRealtime(ride);
        });
      } catch (subErr) {
        logger.error('Failed to subscribe to ride updates', { error: String(subErr), rideId: active.id });
      }

      // Load driver info if assigned (TG-170: shared retry rule, never blocks the lookup).
      if (active.driver_id) void detail.load(active, true);
    } catch (err) {
      lastLookupFailed = true;
      logger.warn('No active ride or failed to check', { error: String(err) });
    } finally {
      lookupInFlight = false;
    }
  }

  /**
   * Load the driver's name, photo and vehicle for `ride` when they are missing or partial. They
   * arrive with the ride at startup and on 'accepted' (fireRideStatusEffects), each a single
   * request: if it failed, the trip screen stayed without the details of who is coming to pick
   * the rider up (TG-170: a partial card is read again on a capped backoff).
   */
  function loadDriverDetailsIfMissing(ride: Ride, foreground = false): void {
    void detail.load(ride, foreground);
  }

  async function checkActive() {
    await lookUpActiveRide();

    // F009: Check for pending review from a previous completed ride
    try {
      const pendingReviewId = await AsyncStorage.getItem('@tricigo/pending_review_ride_id');
      if (pendingReviewId && mounted) {
        const rwd = await rideService.getRideWithDriver(pendingReviewId);
        if (!stillWatching()) return;
        if (rwd && rwd.status === 'completed') {
          useRideStore.getState().setActiveRide(rwd);
          useRideStore.getState().setRideWithDriver(rwd);
          useRideStore.getState().setFlowStep('completed');
        } else {
          // Ride no longer exists or not completed — clean up
          await AsyncStorage.removeItem('@tricigo/pending_review_ride_id');
        }
      }
    } catch {
      // Best-effort: don't block app startup
    }
  }

  checkActive();

  // BUG-226 + BUG-247 (definitive fix for phantom rides):
  // Triple-layer freshness guarantee so the user is NEVER stuck in a
  // "locked input" state after a ride is canceled/completed.
  //
  //   Layer 1 — Aggressive polling: every 3s while pinned ride exists
  //             (was 10s — too slow when realtime channel is dead).
  //             With no ride in memory the same tick asks the server for
  //             one every ACTIVE_RIDE_LOOKUP_MS (ACTIVE_RIDE_RETRY_MS after a
  //             failure), so a ride the startup lookup missed comes back.
  //   Layer 2 — AppState foreground listener: re-check immediately when
  //             user brings the app to foreground (covers the case
  //             where ride got canceled while phone was in background).
  //   Layer 3 — Pre-render check on store mutation: any time the store
  //             mutation function runs and activeRide age > 30s without
  //             a recent DB confirmation, force a re-fetch.
  //
  // This watcher also carries the persistent-search HEARTBEAT (see below).
  let lastBeatAt = 0;

  const runCheck = async (foreground = false): Promise<void> => {
    if (!mounted || !userId) return;
    const { activeRide: pinned, flowStep: fs, isLoading } = useRideStore.getState();
    if (!pinned) {
      // No ride in memory: ask the server whether there is one (the startup
      // lookup may have failed). Not while the rider is creating a ride — that
      // request puts its own ride in memory.
      if (!isLoading && (foreground || isActiveRideLookupDue(lastLookupAt, lastLookupFailed, Date.now()))) {
        await lookUpActiveRide();
      }
      return;
    }
    if (fs === 'idle') return;
    if (fs === 'completed') {
      // B1: a finished ride whose card read failed is read again on the backoff; with its card shown, never.
      if (pinned.driver_id && DETAIL_TERMINAL.has(pinned.status)) void detail.load(pinned, foreground);
      return;
    }

    // Persistent-search heartbeat. `cleanup_orphan_searching_rides` cancels
    // any ride whose `searching_seen_at` went stale, so with no beat EVERY
    // ride that no driver accepts is killed at `searching_abandon_seconds`
    // (600s) while the rider is still watching the search screen — and the
    // next tap on "Cancelar" then hits `ride_already_closed`.
    //
    // The beat used to live in the 3s polling loop that confirmRide starts,
    // but that interval is owned by ReviewingView/SelectingView, and the
    // `setFlowStep('searching')` inside confirmRide unmounts them — their
    // cleanup cleared the interval before its first tick, so the beat never
    // fired even once. Prod bore that out: across 114 rides, not one real
    // ride ever had `searching_seen_at > created_at` (the only 3 rows that
    // do are seeded demo data, with day-long offsets). The web app never
    // had the bug — it beats from its own hook, useSearchingRide.
    //
    // It belongs here because useRideInit is mounted once in
    // app/_layout.tsx and outlives every view swap. Backgrounding the app
    // still suspends these timers, so a genuinely abandoned search is still
    // reaped — which is the point of the feature.
    if (shouldSendSearchHeartbeat(fs, lastBeatAt, Date.now())) {
      lastBeatAt = Date.now();
      // Fire-and-forget: touchSearchingRide swallows its own errors, and a
      // missed beat is harmless (the next one is 30s away).
      void rideService.touchSearchingRide(pinned.id);
    }

    try {
      const fresh = await rideService.getActiveRide(userId);
      // The ride changed while this poll was in flight (cancelled by the
      // rider, e.g. "Cambiar a Moto" restoring the draft): its answer is
      // about a ride that is no longer on screen, so drop it. Same after a
      // logout, an account switch or a stopped watcher (B3).
      if (!stillWatching() || useRideStore.getState().activeRide?.id !== pinned.id) return;
      if (!fresh) {
        // BUG-257: getActiveRide filters by ACTIVE statuses only
        // (searching/accepted/.../in_progress/arrived_at_destination).
        // If our pinned ride is no longer in that list, it might have
        // just completed — in which case we MUST route the user to the
        // completion + rating screen, not just clear to idle. Fetch the
        // ride directly by id (no status filter) to find out.
        // TG-170 B4: a failed read says nothing about the ride. Turning it into null cleared a ride
        // that had just completed, so the next tick never found it again and the rating was lost.
        // Keep the ride pinned and ask again on the next tick.
        let final: RideWithDriver | null;
        try {
          final = await rideService.getRideWithDriver(pinned.id);
        } catch (err) {
          console.warn('[Watcher] final read failed, keeping the ride', { ride_id: pinned.id, error: String(err) });
          return;
        }
        // Same check after the second answer: the rider's own cancel may have
        // landed while it was on its way, and its reset (with the code it keeps
        // for the next booking, TG-106) is the one that counts.
        if (!stillWatching() || useRideStore.getState().activeRide?.id !== pinned.id) return;
        if (final?.status === 'completed') {
          // eslint-disable-next-line no-console
          console.log('[Watcher] ride completed — routing to rating', { ride_id: pinned.id });
          // Fire while pinned.status is still the PREVIOUS status — the
          // store update below overwrites it.
          if (!useRideStore.getState().updateRideFromRealtime(final)) return;
          if (pinned.status !== 'completed') fireRideStatusEffects(pinned.status, final, effects);
          useRideStore.getState().setRideWithDriver(final);
          return;
        }
        // Canceled (by driver, dispatcher, or auto-cleanup) or
        // genuinely gone — clear local state.
        // eslint-disable-next-line no-console
        console.log('[Watcher] DB has no active ride — clearing stale local', {
          ride_id: pinned.id,
          final_status: final?.status ?? 'not_found',
        });
        // Say WHY the trip disappeared. Wiping the screen in silence is what
        // made a server-side cancellation look like the app losing the trip;
        // the rider was left to discover it by tapping "Cancelar" and getting
        // `ride_already_closed` back.
        if (final?.status === 'canceled' && pinned.status !== 'canceled') {
          if (!useRideStore.getState().updateRideFromRealtime(final)) return;
          fireRideStatusEffects(pinned.status, final, effects);
        } else if (useRideStore.getState().activeRide !== pinned) {
          return;
        }
        useRideStore.getState().setFlowStep('idle');
        useRideStore.getState().setActiveRide(null);
        useRideStore.getState().setRideWithDriver(null);
        // Sticky-serviceType fix: also reset the draft so a system-canceled
        // mensajería order doesn't leave serviceType stuck on the next trip.
        useRideStore.getState().resetDraft();
      } else if (fresh.id === pinned.id) {
        // BUG-287 fix B — detect mid-trip column changes that don't touch
        // status/driver_id but DO drive UI (gps_override_requested_at
        // surfaces the rider confirmation modal; gps_override_confirmed_at
        // dismisses it). Without these checks the modal could lag up to 3 s
        // OR sit open indefinitely until status changed.
        const gpsReqChanged =
          (fresh as { gps_override_requested_at?: string | null }).gps_override_requested_at !==
          (pinned as { gps_override_requested_at?: string | null }).gps_override_requested_at;
        const gpsConfChanged =
          (fresh as { gps_override_confirmed_at?: string | null }).gps_override_confirmed_at !==
          (pinned as { gps_override_confirmed_at?: string | null }).gps_override_confirmed_at;
        // TG-160 (00783): a new request, a leg change or a saved refusal can keep the status
        // and the request time; the card follows the request UUID and its answer.
        const arrivalRequestChanged =
          (fresh.gps_override_request_id ?? null) !== (pinned.gps_override_request_id ?? null)
          || (fresh.gps_override_target ?? null) !== (pinned.gps_override_target ?? null)
          || (fresh.gps_override_rejection_id ?? null) !== (pinned.gps_override_rejection_id ?? null);
        const driverGpsStatusChanged =
          (fresh as { driver_gps_status?: string | null }).driver_gps_status !==
          (pinned as { driver_gps_status?: string | null }).driver_gps_status;
        // Add-stop: the recalc trigger updates estimated_fare_cup /
        // estimated_distance_m / estimated_duration_s WITHOUT changing
        // status. Without detecting these, the new fare/ETA never reaches
        // the screen during in_progress (realtime is disabled, BUG-277).
        const estimatedChanged =
          (fresh as { estimated_fare_cup?: number | null }).estimated_fare_cup !==
            (pinned as { estimated_fare_cup?: number | null }).estimated_fare_cup
          || (fresh as { estimated_distance_m?: number | null }).estimated_distance_m !==
            (pinned as { estimated_distance_m?: number | null }).estimated_distance_m
          || (fresh as { estimated_duration_s?: number | null }).estimated_duration_s !==
            (pinned as { estimated_duration_s?: number | null }).estimated_duration_s;

        // Support can switch a searching ride to another vehicle type (00628): a new
        // service_type and fare with the same status, and the fare can even stay equal.
        const serviceChanged =
          fresh.service_type !== pinned.service_type
          || fresh.estimated_fare_trc !== pinned.estimated_fare_trc;

        // Payment can flip pending→paid without touching status (the driver
        // confirms cash, or a wallet debit settles). Without this the
        // confirmation toast never fires.
        const prevPaymentStatus =
          (pinned as { payment_status?: string | null }).payment_status ?? null;
        const newPaymentStatus =
          (fresh as { payment_status?: string | null }).payment_status ?? null;
        const paymentStatusChanged = prevPaymentStatus !== newPaymentStatus;

        // 00697 "Ya terminé el viaje": the driver's request and the passenger's answer
        // change none of the columns above, and the card depends on them.
        const finishChanged =
          fresh.finish_requested_at !== pinned.finish_requested_at
          || fresh.finish_confirmed_at !== pinned.finish_confirmed_at
          || fresh.finish_rejected_at !== pinned.finish_rejected_at;

        // The share link (R2-06): "Dejar de compartir" shows only with the token
        // in the store. Without this, a poll that left before a re-share put null
        // back and no later poll fixed it (dispatch review of #1261).
        const shareTokenChanged = (fresh.share_token ?? null) !== (pinned.share_token ?? null);

        // Fare split (R9-01): an invite made outside the sheet sets is_split with
        // no status change, and the ride screen waits for it to listen to the
        // splits channel and read the list.
        const splitChanged = (fresh.is_split ?? false) !== (pinned.is_split ?? false);

        if (
          fresh.status !== pinned.status
          || fresh.driver_id !== pinned.driver_id
          || gpsReqChanged
          || gpsConfChanged
          || arrivalRequestChanged
          || driverGpsStatusChanged
          || estimatedChanged
          || serviceChanged
          || paymentStatusChanged
          || finishChanged
          || shareTokenChanged
          || splitChanged
          || (fresh as { driver_redispatch_at?: string | null }).driver_redispatch_at !== pinned.driver_redispatch_at
        ) {
          // eslint-disable-next-line no-console
          console.log('[Watcher] ride changed', {
            from: pinned.status,
            to: fresh.status,
            gps_req_changed: gpsReqChanged,
            gps_conf_changed: gpsConfChanged,
            driver_gps_status_changed: driverGpsStatusChanged,
            estimated_changed: estimatedChanged,
            service_changed: serviceChanged,
            payment_status_changed: paymentStatusChanged,
            finish_changed: finishChanged,
            split_changed: splitChanged,
          });

          // Capture the previous status BEFORE the store update overwrites it.
          const prevStatus = pinned.status;
          if (!useRideStore.getState().updateRideFromRealtime(fresh)) return;

          // The rider's in-app feedback for this leg of the trip. Terminal
          // statuses (completed / canceled) never reach here — getActiveRide
          // filters them out — they are handled in the `!fresh` branch above.
          if (fresh.status !== prevStatus) {
            fireRideStatusEffects(prevStatus, fresh, effects);
          } else {
            // TG-170: an unrelated column change is still a tick for a missing or partial card.
            loadDriverDetailsIfMissing(fresh, foreground);
          }

          if (prevPaymentStatus === 'pending' && newPaymentStatus === 'paid') {
            triggerHaptic('success');
            Toast.show({
              type: 'success',
              text1: i18next.t('rider:payment.confirmed', { defaultValue: 'Pago confirmado' }),
            });
            trackEvent('ride_payment_confirmed', { ride_id: fresh.id });
          }
        } else {
          // Nothing changed. A change to 'accepted' fetches the driver itself
          // (fireRideStatusEffects), so only an unchanged ride is checked here.
          if (useRideStore.getState().updateRideFromRealtime(fresh)) loadDriverDetailsIfMissing(fresh, foreground);
        }
      } else {
        // The pinned id no longer matches the active ride — clear
        // eslint-disable-next-line no-console
        console.log('[Watcher] pinned ride id mismatch — clearing', { pinned_id: pinned.id, fresh_id: fresh.id });
        useRideStore.getState().setFlowStep('idle');
        useRideStore.getState().setActiveRide(null);
        useRideStore.getState().setRideWithDriver(null);
        // Sticky-serviceType fix: reset the draft on stale-state clear too.
        useRideStore.getState().resetDraft();
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('[Watcher] check failed', String(err));
    }
  };

  // One check at a time (QA R5-09). Returning to the app ran the foreground
  // check while the 3 s tick was still in flight, and on a slow network two
  // ticks overlapped: each saw the same status change and fired its toast,
  // sound and notification. Every request has a timeout (makeTimeoutFetch),
  // so a check cannot hold this forever.
  //
  // A foreground request that arrives during a check is queued, not dropped (TG-170 review
  // P1-01): the check in flight may have read its state before the app came back, and only a
  // foreground check allows the immediate driver read. It runs once, right after.
  let checkInFlight = false;
  let foregroundQueued = false;
  const checkAndClearStale = async (foreground = false): Promise<void> => {
    if (checkInFlight) {
      if (foreground) foregroundQueued = true;
      return;
    }
    checkInFlight = true;
    try {
      await runCheck(foreground);
    } finally {
      checkInFlight = false;
      if (foregroundQueued && mounted) {
        foregroundQueued = false;
        void checkAndClearStale(true);
      }
    }
  };

  // Layer 1: aggressive 3s polling
  const watcherInterval = setInterval(() => { void checkAndClearStale(); }, 3_000);

  // Layer 2: re-check on app foreground
  const appStateSub = AppState.addEventListener('change', (state) => {
    if (state === 'active' && mounted) {
      // Fire immediately when user returns to the app
      void checkAndClearStale(true);
    }
  });

  return () => {
    mounted = false;
    clearInterval(watcherInterval);
    appStateSub.remove();
    channel?.unsubscribe();
  };
}

/** Keep one owner list fresh while the app shows a ride, a review or a booking draft. */
/** Where the plural watcher keeps the rides this account still has to rate (one key per account). */
export function pendingRideReviewsKey(userId: string): string {
  return '@tricigo/pending_ride_reviews/' + userId;
}

/** Whether this account saved rides to rate: only the plural watcher restores and shows them. */
export async function hasSavedRideReviews(userId: string): Promise<boolean> {
  const stored = await AsyncStorage.getItem(pendingRideReviewsKey(userId)).catch(() => null);
  let ids: unknown;
  try { ids = stored ? JSON.parse(stored) : []; } catch { ids = []; }
  return Array.isArray(ids) && ids.some((id) => typeof id === 'string');
}

export function startGuestRideWatcher(userId: string): () => void {
  let running = false;
  let stopped = false;
  let lastLookupAt = -Infinity;
  let lastLookupFailed = false;
  let reviewIdsRestored = false;
  const detail = createDriverDetailRetry(userId, () => stopped);
  /** Still running for this account: checked after every await that can change the screen (B3). */
  const stillWatching = () => !stopped && useAuthStore.getState().user?.id === userId;
  // The acceptance read shares the detail read (B3): one read in flight per ride, never for a ride
  // that is not on screen, dropped after a logout or an account switch.
  const effects = {
    loadDriverDetail: (ride: Ride) => {
      if (useRideStore.getState().activeRide?.id === ride.id) void detail.load(ride, true);
    },
  };
  // A foreground request (a ride selected, the app back in front) that arrives while a check is
  // in flight. Dropping it lost the one read a finished ride gets (TG-170 review P1-01, round 2):
  // the check in flight ends with a periodic read, which a review already read never repeats.
  let foregroundQueued = false;
  const heartbeatAt = new Map<string, number>();
  // The last status announced for each ride, so a change is told once whichever path sees it first.
  const announced = new Map<string, string>();
  const announce = (previousStatus: string, ride: Ride) => {
    if (ride.status === previousStatus || announced.get(ride.id) === ride.status) return;
    announced.set(ride.id, ride.status);
    fireRideStatusEffects(previousStatus, ride, effects);
  };
  const reviewKey = pendingRideReviewsKey(userId);
  let reviewWrites = Promise.resolve();
  const saveReviews = () => {
    if (useAuthStore.getState().user?.id !== userId) return;
    const ids = Object.values(useRideStore.getState().pendingReviewsById)
      .filter((ride) => ride.customer_id === userId).map((ride) => ride.id);
    reviewWrites = reviewWrites.then(() => AsyncStorage.setItem(reviewKey, JSON.stringify(ids))).catch(() => {});
  };

  const unsubscribe = useRideStore.subscribe((state, previous) => {
    if (state.selectedRideId !== previous.selectedRideId && state.selectedRideId) void check(true);
    if (reviewIdsRestored && state.pendingReviewsById !== previous.pendingReviewsById) saveReviews();
  });

  async function check(foreground = false) {
    if (stopped || AppState.currentState === 'background') return;
    if (running) {
      if (foreground) foregroundQueued = true;
      return;
    }
    const before = useRideStore.getState();
    const previous = before.activeRidesById;
    if (!foreground && Object.keys(previous).length === 0
      && !isActiveRideLookupDue(lastLookupAt, lastLookupFailed, Date.now())) return;
    running = true;
    lastLookupAt = Date.now();
    for (const ride of Object.values(previous)) {
      if (ride.status === 'searching' && shouldSendSearchHeartbeat('searching', heartbeatAt.get(ride.id) ?? 0, Date.now())) {
        heartbeatAt.set(ride.id, Date.now());
        void rideService.touchSearchingRide(ride.id);
      }
    }
    try {
      const rows = await rideService.getActiveRides(userId);
      if (!stillWatching()) return;
      lastLookupFailed = false;
      const incoming = Object.fromEntries(rows.map((ride) => [ride.id, ride]));
      const current = useRideStore.getState();
      const merged: Record<string, Ride> = {};
      for (const ride of rows) {
        const local = current.activeRidesById[ride.id];
        // A local dismiss that happened while the read was in flight wins.
        if (!local && previous[ride.id]) continue;
        merged[ride.id] = local && (local.version ?? 0) > (ride.version ?? 0) ? local : ride;
      }
      for (const ride of Object.values(current.activeRidesById)) {
        // Keep a just-booked ride and retain a missing ride until its exact outcome is known.
        if (!incoming[ride.id]) merged[ride.id] = ride;
      }
      current.replaceActiveRides(merged);
      const selected = current.activeRide;
      const fresh = selected && incoming[selected.id] ? merged[selected.id] : undefined;
      if (selected && fresh) {
        if ((fresh.version ?? 0) >= (selected.version ?? 0)) {
          current.updateRideFromRealtime(fresh);
          if (useRideStore.getState().activeRide?.status === fresh.status) announce(selected.status, fresh);
        }
      } else if (!selected && current.flowStep === 'idle' && !current.isLoading && rows[0] && merged[rows[0].id]) {
        current.selectRide(rows[0].id);
      }
      // The rides not on screen change too (review v2, R1): the driver taken, arrived, the trip started.
      for (const ride of rows) {
        const before = previous[ride.id];
        if (before && ride.id !== selected?.id && merged[ride.id] === ride) announce(before.status, ride);
      }

      const checked = Object.values(previous).filter((ride) => !incoming[ride.id] && merged[ride.id]);
      await Promise.all(checked.map(async (ride) => {
        const exact = await rideService.getRideWithDriver(ride.id).catch(() => undefined);
        if (!stillWatching() || exact === undefined) return;
        const state = useRideStore.getState();
        const local = state.activeRidesById[ride.id];
        if (!local || (exact?.version != null && exact.version < (local.version ?? 0))) return;
        if (exact?.status === 'completed') {
          state.queueRideReview(exact);
          const next = { ...state.activeRidesById };
          delete next[ride.id];
          state.replaceActiveRides(next);
          if (state.selectedRideId === ride.id) {
            state.updateRideFromRealtime(exact);
            state.setRideWithDriver(exact);
          }
          announce(ride.status, exact);
        } else if (!exact || exact.status === 'canceled' || exact.status === 'disputed') {
          if (exact?.status === 'canceled') announce(ride.status, exact);
          state.dismissRide(ride.id);
        } else if (isWaitingForItsTime(exact)) {
          // TG-90: a ride for later taken early and given back before its search opened waits for
          // its time again. It is not an active ride; it comes back when its search opens.
          state.dismissRide(ride.id);
        }
        if (!useRideStore.getState().activeRidesById[ride.id]) {
          heartbeatAt.delete(ride.id);
          announced.delete(ride.id);
        }
      }));

      if (!reviewIdsRestored) {
        const stored = await AsyncStorage.getItem(reviewKey);
        let ids: unknown;
        try { ids = stored ? JSON.parse(stored) : []; } catch { ids = []; }
        const legacy = await AsyncStorage.getItem('@tricigo/pending_review_ride_id');
        const reviewIds = new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []);
        if (legacy) reviewIds.add(legacy);
        const results = await Promise.all([...reviewIds].map((id) => rideService.getRideById(id, userId)));
        if (!stillWatching()) return;
        reviewIdsRestored = true;
        for (const review of results) {
          if (review?.status === 'completed') useRideStore.getState().queueRideReview(review);
        }
        // A ride this first read saw complete was queued before the restore, when nothing was saved:
        // save the whole queue now, even if nothing changes after (TG-10 review v3, R2).
        saveReviews();
        if (legacy && results.some((ride) => ride?.id === legacy && ride.status === 'completed')) {
          await AsyncStorage.removeItem('@tricigo/pending_review_ride_id');
        }
      }

      // TG-170: a missing card every tick, a partial one on the capped backoff; never awaited, so
      // a slow detail read cannot hold the next status poll.
      // A selection made while this check was in flight is served here, with its foreground read.
      const queued = foregroundQueued;
      foregroundQueued = false;
      const ride = useRideStore.getState().activeRide;
      if (!stopped && ride?.driver_id) void detail.load(ride, foreground || queued);
    } catch {
      lastLookupFailed = true;
    } finally {
      running = false;
      // The check ended before serving a queued request (an early return, a failed read): run it now.
      if (foregroundQueued && !stopped) {
        foregroundQueued = false;
        void check(true);
      }
    }
  }
  void check(true);
  const timer = setInterval(() => { void check(); }, 3_000);
  const foreground = AppState.addEventListener('change', (state) => {
    if (state === 'active') void check(true);
  });
  return () => {
    stopped = true;
    clearInterval(timer);
    foreground.remove();
    unsubscribe();
  };
}
