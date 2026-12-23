import { AppState } from 'react-native';
import { offerReceivedProps, reportOfferReceived, type OfferSource } from '@/utils/offerEvents';
import { create } from 'zustand';
import * as Notifications from 'expo-notifications';
import i18next from 'i18next';
import type { Ride } from '@tricigo/types';
import { logger } from '@tricigo/utils';
import { serverNowMs } from '@tricigo/api/serverClock';
import { decideIncomingOffer } from '@/utils/incomingOffer';
import { isStatusAhead } from '@/utils/tripStatusOrder';
import type { ArrivalWait } from '@/utils/destinationConfirmation';

/** Ride with a local timestamp for TTL expiry */
type TimestampedRide = Ride & { _receivedAt: number };

/**
 * Taken when a request that may answer with the active trip leaves (TG-96). `epoch` counts the
 * times the app took the trip off the screen itself; `seq` counts the snapshots that reached the
 * screen. An answer of a request that left before the epoch moved is dropped, and an empty answer
 * is news only if `seq` did not move either.
 */
export interface TripTicket {
  epoch: number;
  seq: number;
}

/**
 * What applyServerTrip did with a snapshot: put it on screen, found it equal to the screen (same
 * ride, same version), or dropped it (older than the screen, or another ride that is not this
 * driver's active one).
 */
export type ApplyOutcome = 'applied' | 'current' | 'stale';

/** What a driver can start with a tap on a trip. Each kind counts its attempts (see stores/tripOwner). */
export type TripActionKind = 'step' | 'finish' | 'cancel' | 'accept';

const STEP_LABELS: Record<string, string> = {
  accepted: 'step_accepted', driver_en_route: 'step_en_route', arrived_at_pickup: 'step_arrived',
  in_progress: 'step_in_progress', arrived_at_destination: 'step_at_destination',
};

export const offerAttemptKey = (driverId: string, rideId: string, expires: string | null | undefined) => `${driverId}|${rideId}|${expires ?? ''}`;

interface DriverRideState {
  offerNotices: Record<string, { message: string; verified: boolean; at: number }>;
  offerFailure: { driverId: string; message: string } | null;
  setOfferNotice: (key: string, message: string, verified?: boolean) => void;
  acceptingOffer: string | null;
  queuedFinish: { driverId: string; rideId: string; cashFallback: boolean; epoch: number } | null;
  closeClaims: Record<string, string>;
  claimClose: (driverId: string, rideId: string) => string | null;
  releaseClose: (driverId: string, rideId: string, id: string) => void;
  incomingRequests: TimestampedRide[];
  /** Rides refused this session, with the fare refused (see dismissRequest). */
  dismissedRequests: Record<string, number | null>;
  activeTrip: Ride | null;
  /**
   * The greatest ride version (rides.version, 00731) applied from a snapshot of a ride that was
   * active for this driver, since the app last took a trip off the screen; -1 when there is none
   * (rides not written since 00731 are at version 0). A snapshot of another ride is put on screen
   * only if it is active for this driver and newer than this (TG-96). Snapshots of rides that are no
   * longer the driver's do not count: a ride keeps taking versions after it leaves him (a dispute on
   * a completed ride, the rider's heartbeat on a released one).
   * It starts over when the app takes the trip off the screen: the epoch drops every answer that
   * left before, and the same ride may have to come back with the version it had (the driver signed
   * out and in again in the middle of a trip, or another driver did on this phone).
   */
  lastActiveVersion: number;
  /**
   * The trip on screen was put together by the app from an answer that is not the whole row (the
   * step's own answer brings the status and the version, not driver_arrived_at or pickup_at). The
   * full row of the same version replaces it.
   */
  tripIsPartial: boolean;
  /** Counts the snapshots put on screen (see TripTicket). */
  applySeq: number;
  /** Goes up each time the app takes the trip off the screen itself (reset, a closed summary). */
  tripEpoch: number;
  isAdvancing: boolean;
  tripNotice: { rideId: string; message: string } | null;
  /**
   * The last attempt of each action. An earlier one has nothing left to say (stores/tripOwner).
   * `step` is also who holds the step button: every mounted copy of the trip actions (the home
   * screen and the trip screen each mount one) shares it, so only the attempt that took the button
   * frees it (TG-96).
   */
  attempts: Record<TripActionKind, number>;
  isDriverCanceling: boolean;
  /** 00537 far-pin override: set when arrived_at_destination was rejected with
   *  too_far_for_bypass (>500 m from a possibly mis-geocoded dropoff pin).
   *  DriverTripView renders the "¿El pasajero ya llegó?" modal from this. */
  farPinPrompt: { distanceM: number | null } | null;
  /** TG-160: what a gated «Llegué» answered about the passenger's confirmation (destinationConfirmation). */
  arrivalWait: ArrivalWait | null;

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
   * The one way a server snapshot of a ride reaches the screen (TG-96). Dropped if the app took the
   * trip off the screen since the request left. Then:
   * - the ride on screen: applied when its version is greater than the screen's (one ride's
   *   versions follow its commits, under the row lock), or equal when the screen is partial and this
   *   is the full row;
   * - another ride, or nothing on screen: applied only when it is active for this driver and its
   *   version is greater than lastActiveVersion. A driver has one active ride at a time, and the
   *   next one is written only after the previous one left him, so between two snapshots taken
   *   while each ride was his the greater version is the later ride.
   * Without a version on one side (a server without 00731), an answer that travelled while something
   * else reached the screen neither takes the ride on screen back to an earlier status nor replaces
   * it with another ride.
   * `partial`: the snapshot was put together by the app from an action's answer, not read whole (see
   * tripIsPartial). It only speaks of the ride on screen: it never brings another one.
   */
  applyServerTrip: (trip: Ride, ticket: TripTicket, opts?: { partial?: boolean }) => ApplyOutcome;
  /** An empty answer ("no active trip") is news only if nothing was applied or cleared while it travelled. */
  isFreshEmptyAnswer: (ticket: TripTicket) => boolean;
  /** Counts a new attempt of an action; returns its number. */
  beginAttempt: (kind: TripActionKind) => number;
  /** Takes the step button for one action; returns the attempt's number. */
  beginAdvance: () => number;
  /** Frees the step button, only if `token` still holds it. */
  endAdvance: (token: number) => void;
  setIsAdvancing: (v: boolean) => void;
  setDriverCanceling: (v: boolean) => void;
  setFarPinPrompt: (v: { distanceM: number | null } | null) => void;
  setArrivalWait: (v: ArrivalWait | null) => void;
  reset: () => void;
}

function versionOf(trip: Ride | null | undefined): number | null {
  const v = trip?.version;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export const DRIVER_ACTIVE_STATUSES: readonly string[] = [
  'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination',
];

/**
 * A ride this driver is driving now. A driver reads only his own rides and the ones with a pending
 * offer to him (RLS), and an offered ride has no driver yet, so an active status with a driver is
 * his.
 */
function isActiveForDriver(trip: Ride | null | undefined): boolean {
  return !!trip && !!trip.driver_id && DRIVER_ACTIVE_STATUSES.includes(trip.status);
}

/** The trip at `status` is an earlier state of one that is at `screen`. */
function isEarlierStatus(status: string, screen: string): boolean {
  if (!DRIVER_ACTIVE_STATUSES.includes(screen)) return DRIVER_ACTIVE_STATUSES.includes(status);
  return isStatusAhead(screen, status);
}

/** lastActiveVersion with nothing applied: below every version, also the 0 of old rows. */
const NO_VERSION_YET = -1;

/** lastActiveVersion after `trip` reaches the screen. */
function activeMark(current: number, trip: Ride | null | undefined): number {
  const v = versionOf(trip);
  return v !== null && isActiveForDriver(trip) ? Math.max(current, v) : current;
}

/**
 * What belongs to the ride on screen and leaves with it: the step button (an action still travelling
 * must not hold the next ride's), the driver's cancellation and the far-pin question.
 */
function rideLeft(s: DriverRideState) {
  return {
    isAdvancing: false,
    tripNotice: null,
    attempts: { ...s.attempts, step: s.attempts.step + 1 },
    isDriverCanceling: false,
    farPinPrompt: null,
    arrivalWait: null,
  };
}

export const useDriverRideStore = create<DriverRideState>((set, get) => ({
  acceptingOffer: null,
  queuedFinish: null,
  closeClaims: {},
  claimClose: (driverId, rideId) => {
    const key = `${driverId}|${rideId}`;
    if (get().closeClaims[key] || get().isDriverCanceling) return null;
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    set((s) => ({ closeClaims: { ...s.closeClaims, [key]: id } }));
    return id;
  },
  releaseClose: (driverId, rideId, id) => {
    const key = `${driverId}|${rideId}`;
    if (get().closeClaims[key] !== id) return;
    set((s) => ({ closeClaims: Object.fromEntries(Object.entries(s.closeClaims).filter(([k]) => k !== key)) }));
  },
  offerNotices: {},
  offerFailure: null,
  setOfferNotice: (key, message, verified = false) => set((s) => ({
    offerNotices: { ...s.offerNotices, [key]: { message, verified, at: s.offerNotices[key]?.at ?? serverNowMs() } },
  })),
  incomingRequests: [],
  /** Offers the driver explicitly turned down this session. */
  dismissedRequests: {},
  activeTrip: null,
  lastActiveVersion: NO_VERSION_YET,
  tripIsPartial: false,
  applySeq: 0,
  tripEpoch: 0,
  isAdvancing: false,
  tripNotice: null,
  attempts: { step: 0, finish: 0, cancel: 0, accept: 0 },
  isDriverCanceling: false,
  farPinPrompt: null,
  arrivalWait: null,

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
          body: i18next.t('driver:notifications.new_ride_request_body', { defaultValue: 'Nueva solicitud de viaje' }),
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
        offerNotices: Object.fromEntries(Object.entries(s.offerNotices).filter(([key]) => !key.includes(`|${rideId}|`))),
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
      const offerNotices = Object.fromEntries(Object.entries(s.offerNotices).filter(([key, notice]) => {
        const expires = key.split('|')[2];
        return expires ? Date.parse(expires) > serverNow : serverNow - notice.at < 30_000;
      }));
      if (fresh.length === s.incomingRequests.length && Object.keys(offerNotices).length === Object.keys(s.offerNotices).length) return s;
      return { incomingRequests: fresh, offerNotices };
    }),

  clearRequests: () => set({ incomingRequests: [] }),

  setIsAdvancing: (v) => set({ isAdvancing: v }),

  setDriverCanceling: (v) => set({ isDriverCanceling: v }),

  setFarPinPrompt: (v) => set({ farPinPrompt: v }),

  setArrivalWait: (v) => set({ arrivalWait: v }),

  setActiveTrip: (activeTrip) => set((s) => ({
    activeTrip,
    lastActiveVersion: activeTrip ? activeMark(s.lastActiveVersion, activeTrip) : NO_VERSION_YET,
    tripIsPartial: false,
    applySeq: s.applySeq + 1,
    tripEpoch: activeTrip ? s.tripEpoch : s.tripEpoch + 1,
    ...(s.activeTrip && s.activeTrip.id !== activeTrip?.id ? rideLeft(s) : {}),
  })),

  updateActiveTrip: (trip) => {
    const { activeTrip } = get();
    if (!activeTrip || activeTrip.id !== trip.id) return;
    set({ activeTrip: { ...trip, status: activeTrip.status, version: activeTrip.version } });
  },

  tripTicket: () => {
    const { tripEpoch, applySeq } = get();
    return { epoch: tripEpoch, seq: applySeq };
  },

  applyServerTrip: (trip, ticket, opts) => {
    const s = get();
    const partial = opts?.partial === true;
    if (ticket.epoch !== s.tripEpoch) {
      logger.info('[DriverRide] dropped an answer that left before the trip left the screen', { ride_id: trip.id });
      return 'stale';
    }
    const version = versionOf(trip);
    const screen = s.activeTrip;
    if (screen && screen.id === trip.id) {
      const screenVersion = versionOf(screen);
      if (version !== null && screenVersion !== null) {
        if (version === screenVersion && (partial || !s.tripIsPartial)) return 'current';
        if (version < screenVersion) {
          logger.info('[DriverRide] dropped an older answer', {
            ride_id: trip.id, version, screen_version: screenVersion, status: trip.status,
          });
          return 'stale';
        }
      } else if (ticket.seq !== s.applySeq && isEarlierStatus(trip.status, screen.status)) {
        // No version to compare. A request that left after the last change on screen read the server
        // after it, so its answer is taken, also backwards (00686); this one left before.
        logger.info('[DriverRide] dropped an answer behind the screen', {
          ride_id: trip.id, status: trip.status, screen_status: screen.status,
        });
        return 'stale';
      }
    } else if (partial || !isActiveForDriver(trip)
        || (version !== null && version <= s.lastActiveVersion)
        || (screen && (version === null || versionOf(screen) === null) && ticket.seq !== s.applySeq)) {
      logger.info('[DriverRide] dropped an answer about another ride', {
        ride_id: trip.id, version, last_active: s.lastActiveVersion, status: trip.status,
        screen_ride_id: screen?.id ?? null,
      });
      return 'stale';
    }
    const backward = screen?.id === trip.id && isStatusAhead(screen.status, trip.status);
    set({
      ...(backward ? { tripNotice: {
        rideId: trip.id,
        message: i18next.t('driver:trip.confirmed_step', { step: i18next.t(`driver:trip.${STEP_LABELS[trip.status]}`) }),
      } } : {}),
      activeTrip: trip,
      lastActiveVersion: activeMark(s.lastActiveVersion, trip),
      tripIsPartial: partial,
      applySeq: s.applySeq + 1,
      ...(screen && screen.id !== trip.id ? rideLeft(s) : {}),
    });
    return 'applied';
  },

  isFreshEmptyAnswer: (ticket) => {
    const s = get();
    return ticket.epoch === s.tripEpoch && ticket.seq === s.applySeq;
  },

  beginAttempt: (kind) => {
    const { attempts } = get();
    const n = attempts[kind] + 1;
    set({ attempts: { ...attempts, [kind]: n } });
    return n;
  },

  beginAdvance: () => {
    const token = get().beginAttempt('step');
    set({ isAdvancing: true });
    return token;
  },

  endAdvance: (token) => {
    if (get().attempts.step !== token) return;
    set({ isAdvancing: false });
  },

  reset: () => set((s) => ({
    incomingRequests: [], activeTrip: null, tripEpoch: s.tripEpoch + 1,
    lastActiveVersion: NO_VERSION_YET, tripIsPartial: false, ...rideLeft(s),
  })),
}));
