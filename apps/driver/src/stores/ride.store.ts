import { AppState } from 'react-native';
import { offerReceivedProps, reportOfferReceived, type OfferSource } from '@/utils/offerEvents';
import { create } from 'zustand';
import * as Notifications from 'expo-notifications';
import type { Ride } from '@tricigo/types';
import { logger } from '@tricigo/utils';
import { serverNowMs } from '@tricigo/api/serverClock';
import { decideIncomingOffer } from '@/utils/incomingOffer';

/** Ride with a local timestamp for TTL expiry */
type TimestampedRide = Ride & { _receivedAt: number };

interface DriverRideState {
  incomingRequests: TimestampedRide[];
  /** Rides refused this session, with the fare refused (see dismissRequest). */
  dismissedRequests: Record<string, number | null>;
  activeTrip: Ride | null;
  /**
   * Goes up each time the active trip changes ride or status. A server answer that left before
   * the latest change compares it to tell an old snapshot from news (TG-96).
   */
  tripVersion: number;
  isAdvancing: boolean;
  isDriverCanceling: boolean;
  /** 00537 far-pin override: set when arrived_at_destination was rejected with
   *  too_far_for_bypass (>500 m from a possibly mis-geocoded dropoff pin).
   *  DriverTripView renders the "¿El pasajero ya llegó?" modal from this. */
  farPinPrompt: { distanceM: number | null } | null;

  addRequest: (ride: Ride, source?: OfferSource) => void;
  removeRequest: (rideId: string) => void;
  /** Explicit refusal — also remembered so the poll cannot re-add it. */
  dismissRequest: (rideId: string) => void;
  removeStaleRequests: () => void;
  clearRequests: () => void;
  setActiveTrip: (trip: Ride | null) => void;
  updateActiveTrip: (trip: Ride) => void;
  setIsAdvancing: (v: boolean) => void;
  setDriverCanceling: (v: boolean) => void;
  setFarPinPrompt: (v: { distanceM: number | null } | null) => void;
  reset: () => void;
}

function nextTripVersion(s: Pick<DriverRideState, 'activeTrip' | 'tripVersion'>, trip: Ride | null): number {
  const prev = s.activeTrip;
  return prev?.id === trip?.id && prev?.status === trip?.status ? s.tripVersion : s.tripVersion + 1;
}

export const useDriverRideStore = create<DriverRideState>((set, get) => ({
  incomingRequests: [],
  /** Offers the driver explicitly turned down this session. */
  dismissedRequests: {},
  activeTrip: null,
  tripVersion: 0,
  isAdvancing: false,
  isDriverCanceling: false,
  farPinPrompt: null,

  addRequest: (ride, source = 'poll') => {
    let added = false;
    set((s) => {
      const cached = s.incomingRequests.find((r) => r.id === ride.id) ?? null;
      // Remember the fare the driver refused so an ordinary re-offer cannot
      // resurrect it. Only a higher fare makes a dismissed offer eligible again.
      //
      // The same offer is heard many times (realtime, then every poll), but a
      // copy that expires LATER than the one on screen is a newer offer:
      // support extended or re-armed it (00628), or re-offered it at a new
      // type and price. It replaces the old copy; see decideIncomingOffer.
      const action = decideIncomingOffer(
        ride.offer_expires_at,
        cached ? { expiresAt: cached.offer_expires_at } : null,
        ride.id in s.dismissedRequests ? { fareCup: s.dismissedRequests[ride.id] ?? null } : null,
        // Offer expiries are server timestamps: compare with the server's clock.
        serverNowMs(),
        ride.estimated_fare_cup ?? null,
      );
      if (action === 'ignore') return s;
      const fresh: TimestampedRide = { ...ride, _receivedAt: Date.now() };
      // Still on screen: refresh it in place (the card restarts its countdown
      // from the new expiry). No notification, the driver is looking at it.
      if (action === 'replace') {
        return { incomingRequests: s.incomingRequests.map((r) => (r.id === ride.id ? fresh : r)) };
      }
      added = true;
      // Local notification for new ride request
      Notifications.scheduleNotificationAsync({
        content: {
          title: 'TriciGo',
          body: 'Nueva solicitud de viaje',
        },
        trigger: null,
      }).catch(() => { /* best-effort: local notification */ });
      return { incomingRequests: [fresh, ...s.incomingRequests.filter((r) => r.id !== ride.id)] };
    });
    // TG-34 funnel: the offer reached the app. Reported outside set() so the
    // store update stays free of side effects.
    if (added) {
      reportOfferReceived(
        ride.id,
        offerReceivedProps(ride.offer_expires_at, source, AppState.currentState ?? 'unknown', serverNowMs()),
      );
    }
  },

  removeRequest: (rideId) =>
    set((s) => ({
      incomingRequests: s.incomingRequests.filter((r) => r.id !== rideId),
    })),

  // Explicit "No me sirve". Kept separate from `removeRequest` (which also
  // runs for expiry and for accept) so only a deliberate refusal is
  // remembered at its current fare. Cap the history for long shifts.
  dismissRequest: (rideId) =>
    set((s) => {
      const fare = s.incomingRequests.find((r) => r.id === rideId)?.estimated_fare_cup ?? null;
      const entries = [
        [rideId, fare] as const,
        ...Object.entries(s.dismissedRequests).filter(([id]) => id !== rideId),
      ];
      return {
        incomingRequests: s.incomingRequests.filter((r) => r.id !== rideId),
        dismissedRequests: Object.fromEntries(entries.slice(0, 50)),
      };
    }),

  /**
   * Remove expired requests.
   *
   * Prefers the server-issued `offer_expires_at` (ride_offers.expires_at)
   * when present — this is the authoritative expiry for the offer window.
   * Falls back to a 30s TTL on `_receivedAt` for rides created before
   * the ride_offers migration or when the field is missing.
   */
  removeStaleRequests: () =>
    set((s) => {
      const now = Date.now();
      // offer_expires_at is a server timestamp: a phone an hour ahead
      // (Cuba, 2026-11-01) dropped every offer the moment it arrived.
      const serverNow = serverNowMs();
      const fresh = s.incomingRequests.filter((r) => {
        if (r.offer_expires_at) {
          return new Date(r.offer_expires_at).getTime() > serverNow;
        }
        return now - r._receivedAt < 30_000;
      });
      if (fresh.length === s.incomingRequests.length) return s;
      return { incomingRequests: fresh };
    }),

  clearRequests: () => set({ incomingRequests: [] }),

  setIsAdvancing: (v) => set({ isAdvancing: v }),

  setDriverCanceling: (v) => set({ isDriverCanceling: v }),

  setFarPinPrompt: (v) => set({ farPinPrompt: v }),

  setActiveTrip: (activeTrip) => set((s) => ({ activeTrip, tripVersion: nextTripVersion(s, activeTrip) })),

  updateActiveTrip: (trip) => {
    const { activeTrip } = get();
    if (!activeTrip || activeTrip.id !== trip.id) return;
    // BUG-262: stale-update guard with status forward-progress override.
    //
    // Original guard: ignore any realtime payload whose `updated_at` is
    // older than the local one. Problem: realtime delivery can arrive
    // out-of-order (replication lag, retry, multi-tab) and a *legitimate*
    // status change (e.g. arrived → in_progress) might carry an
    // updated_at slightly older than the local row that received an
    // unrelated touch from a trigger. NTP drift between server and
    // device adds up to ~2 s of false negatives.
    //
    // New rule: keep the timestamp guard but ALWAYS accept the payload
    // when (a) it's a status forward transition or (b) the timestamp
    // delta is within a 2-second tolerance window (NTP drift).
    if (activeTrip && trip.updated_at && activeTrip.updated_at) {
      const localTime = new Date(activeTrip.updated_at).getTime();
      const recvTime  = new Date(trip.updated_at).getTime();
      const driftMs   = localTime - recvTime;
      // Forward status transitions always win (immune to clock skew).
      // 'disputed' at the end: a `completed → disputed` update (once
      // formal_disputes_enabled is on; valid_transitions added the edge in
      // 00409) must count as forward so it isn't ignored as a stale update.
      const STATUS_ORDER = [
        'searching','accepted','driver_en_route','arrived_at_pickup',
        'in_progress','arrived_at_destination','completed','disputed',
      ];
      const localIdx = STATUS_ORDER.indexOf(activeTrip.status);
      const recvIdx  = STATUS_ORDER.indexOf(trip.status);
      const isForward = recvIdx > localIdx || trip.status === 'canceled';
      const NTP_TOLERANCE_MS = 2_000;
      if (driftMs > NTP_TOLERANCE_MS && !isForward) {
        logger.warn('[Realtime] Stale update ignored', {
          ride_id: trip.id,
          local_updated: activeTrip.updated_at,
          received_updated: trip.updated_at,
          drift_ms: driftMs,
        });
        return;
      }
    }
    set((s) => ({ activeTrip: trip, tripVersion: nextTripVersion(s, trip) }));
  },

  reset: () => set((s) => ({
    incomingRequests: [], activeTrip: null, tripVersion: nextTripVersion(s, null),
    isAdvancing: false, isDriverCanceling: false, farPinPrompt: null,
  })),
}));
