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

/**
 * Taken when a request that may answer with the active trip leaves (TG-96). Its answer is compared
 * with what the screen applied since: `version` is the last ride version applied when the request
 * left, `epoch` counts the times the app took the trip off the screen itself.
 */
export interface TripTicket {
  epoch: number;
  version: number;
}

/**
 * What applyServerTrip did with a snapshot: put it on screen, found it equal to the screen (same
 * ride, same version), or dropped it as older than the screen.
 */
export type ApplyOutcome = 'applied' | 'current' | 'stale';

interface DriverRideState {
  incomingRequests: TimestampedRide[];
  /** Rides refused this session, with the fare refused (see dismissRequest). */
  dismissedRequests: Record<string, number | null>;
  activeTrip: Ride | null;
  /**
   * The greatest ride version (rides.version, 00731) the screen has applied. It never goes down,
   * also when the trip leaves the screen: an answer with a version at or below it was written
   * before something the screen already showed (TG-96).
   */
  lastAppliedVersion: number;
  /** Goes up each time the app takes the trip off the screen itself (reset, a closed summary). */
  tripEpoch: number;
  isAdvancing: boolean;
  /**
   * Which trip action holds the step button. Every mounted copy of the trip actions (the home
   * screen and the trip screen each mount one) shares it, so only the action that took the
   * button frees it (TG-96).
   */
  advanceOwner: number;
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
  /** Puts a trip on screen as is, or takes it off (null). Server answers go through applyServerTrip. */
  setActiveTrip: (trip: Ride | null) => void;
  /**
   * Merges local fields into the trip on screen (same ride). It keeps the screen's status and
   * version: moving the trip is applyServerTrip's job.
   */
  updateActiveTrip: (trip: Ride) => void;
  /** A ticket for a request that may answer with the active trip. Take it before sending. */
  tripTicket: () => TripTicket;
  /**
   * The one way a server snapshot of a ride reaches the screen (TG-96). Applied when its version is
   * greater than every version applied so far, and the app has not taken the trip off the screen
   * since the request left. A snapshot without a version (a server without 00731) is applied as
   * before, only for the epoch.
   */
  applyServerTrip: (trip: Ride, ticket: TripTicket) => ApplyOutcome;
  /** An empty answer ("no active trip") is news only if nothing was applied or cleared while it travelled. */
  isFreshEmptyAnswer: (ticket: TripTicket) => boolean;
  /** Takes the step button for one action; returns the action's token. */
  beginAdvance: () => number;
  /** Frees the step button, only if `token` still holds it. */
  endAdvance: (token: number) => void;
  setIsAdvancing: (v: boolean) => void;
  setDriverCanceling: (v: boolean) => void;
  setFarPinPrompt: (v: { distanceM: number | null } | null) => void;
  reset: () => void;
}

function versionOf(trip: Ride | null | undefined): number | null {
  const v = trip?.version;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export const useDriverRideStore = create<DriverRideState>((set, get) => ({
  incomingRequests: [],
  /** Offers the driver explicitly turned down this session. */
  dismissedRequests: {},
  activeTrip: null,
  lastAppliedVersion: 0,
  tripEpoch: 0,
  isAdvancing: false,
  advanceOwner: 0,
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

  setActiveTrip: (activeTrip) => set((s) => ({
    activeTrip,
    lastAppliedVersion: Math.max(s.lastAppliedVersion, versionOf(activeTrip) ?? 0),
    tripEpoch: activeTrip ? s.tripEpoch : s.tripEpoch + 1,
  })),

  updateActiveTrip: (trip) => {
    const { activeTrip } = get();
    if (!activeTrip || activeTrip.id !== trip.id) return;
    set({ activeTrip: { ...trip, status: activeTrip.status, version: activeTrip.version } });
  },

  tripTicket: () => {
    const { tripEpoch, lastAppliedVersion } = get();
    return { epoch: tripEpoch, version: lastAppliedVersion };
  },

  applyServerTrip: (trip, ticket) => {
    const s = get();
    if (ticket.epoch !== s.tripEpoch) {
      logger.info('[DriverRide] dropped an answer that left before the trip left the screen', { ride_id: trip.id });
      return 'stale';
    }
    const version = versionOf(trip);
    if (version === null) {
      set({ activeTrip: trip });
      return 'applied';
    }
    if (version === s.lastAppliedVersion && s.activeTrip?.id === trip.id && versionOf(s.activeTrip) === version) {
      return 'current';
    }
    if (version <= s.lastAppliedVersion) {
      logger.info('[DriverRide] dropped an older answer', {
        ride_id: trip.id, version, last_applied: s.lastAppliedVersion, status: trip.status,
      });
      return 'stale';
    }
    set({ activeTrip: trip, lastAppliedVersion: version });
    return 'applied';
  },

  isFreshEmptyAnswer: (ticket) => {
    const s = get();
    return ticket.epoch === s.tripEpoch && ticket.version === s.lastAppliedVersion;
  },

  beginAdvance: () => {
    const token = get().advanceOwner + 1;
    set({ advanceOwner: token, isAdvancing: true });
    return token;
  },

  endAdvance: (token) => {
    if (get().advanceOwner !== token) return;
    set({ isAdvancing: false });
  },

  reset: () => set((s) => ({
    incomingRequests: [], activeTrip: null, tripEpoch: s.tripEpoch + 1,
    isAdvancing: false, advanceOwner: s.advanceOwner + 1, isDriverCanceling: false, farPinPrompt: null,
  })),
}));
