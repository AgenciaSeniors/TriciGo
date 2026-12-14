import { useCallback, useEffect, useState, useRef } from 'react';
import { Alert, AppState } from 'react-native';
import * as Location from 'expo-location';
import i18next from 'i18next';
import { driverService, locationService, getOnlineStatus } from '@tricigo/api';
import { smoothHeading, mapLogger } from '@tricigo/utils';
import {
  initLocationBuffer,
  bufferLocation,
  flushBuffer,
  newClientEventId,
} from '@/services/locationBuffer';
import type { BufferedLocation } from '@/services/locationBuffer';
import {
  startBgLocationTracking,
  stopBgLocationTracking,
} from '@/services/locationBackgroundTask';
import { acquirePosition } from '@/services/currentPosition';
import NetInfo from '@react-native-community/netinfo';
import { useAuthStore } from '@/stores/auth.store';
import { useLocationStore } from '@/stores/location.store';

interface LocationState {
  latitude: number;
  longitude: number;
  heading: number | null;
}

// Bearing between two lat/lng pairs in degrees (0=N, 90=E, 180=S, 270=W).
// Spherical-law-of-cosines fallback for when expo-location's coords.heading
// is unreliable (Lockito Journey emits 0, Android sometimes -1, indoor GPS
// has no compass lock). Computed from two consecutive coords whenever the
// hardware reading isn't trustworthy.
function bearingBetween(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const dLambda = ((lng2 - lng1) * Math.PI) / 180;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const theta = Math.atan2(y, x);
  return ((theta * 180) / Math.PI + 360) % 360;
}

// Haversine distance in meters between two lat/lng pairs. Used to gate the
// bearing recomputation: ignore micro-movements so GPS noise on a stationary
// driver doesn't produce random bearings. BUG-267 v3 dropped the threshold
// from 5m to 2m (1m for mocks) — see heading logic below.
function distanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const dPhi = ((lat2 - lat1) * Math.PI) / 180;
  const dLambda = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dPhi / 2) * Math.sin(dPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) * Math.sin(dLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// BUG-298: `smoothHeading` + `HEADING_SMOOTHING_ALPHA` moved to
// `packages/utils/src/geo.ts` so RideMapView (driver + client) can reuse
// the same EMA when smoothing bearings from `snapDriverToRoute` between
// polyline segments. Imported above from `@tricigo/utils`.

/**
 * Whether the server has this shift's position (TG-77).
 *  - 'idle': off shift.
 *  - 'locating': on shift, the first position is on its way.
 *  - 'sent': the server got a position during this shift.
 *  - 'no_fix': the phone gave no position at all (GPS off, permission denied,
 *    no fix yet). Dispatch cannot offer this driver anything: the home screen
 *    says so, with a retry.
 *  - 'send_failed': there was a position but sending it failed (usually the
 *    network, which the offline banner already reports). Retried on its own.
 */
export type DriverPositionStatus = 'idle' | 'locating' | 'sent' | 'no_fix' | 'send_failed';

/** While the position is missing, it is asked for again this often. */
export const POSITION_RETRY_INTERVAL_MS = 20_000;

/**
 * How long one position write may hold the writer. The HTTP layer already cuts
 * a request at 30 s (makeTimeoutFetch); past this, the next write goes out
 * anyway, so a write that never settles cannot freeze the driver's position.
 */
export const POSITION_WRITE_SLOT_MS = 45_000;

/** What a write reports: the server took it ('sent', or nothing), or it was skipped for lack of a session. */
export type PositionSendResult = 'sent' | 'skipped';

export type PositionWriteOutcome = 'sent' | 'failed' | 'skipped' | 'superseded' | 'stale';

export interface PositionWrite {
  /**
   * The order in which the app received this position (nextPositionArrival): a
   * later arrival wins. Not the fix's own timestamp, which comes from the phone's
   * clock or the OS cache and can be in the future: as the order, one such fix
   * held back every position after it.
   */
  seq: number;
  /** False once the screen or the shift that queued it is gone: it is then dropped, never sent. */
  isCurrent: () => boolean;
  /** Performs update_driver_position. */
  send: () => Promise<PositionSendResult | void>;
  onSent?: () => void;
  onFailed?: (err: unknown) => void;
  /** Skipped for lack of a session: nothing reached the server. */
  onSkipped?: () => void;
}

export interface PositionWriter {
  submit(write: PositionWrite): Promise<PositionWriteOutcome>;
  /** Drops the waiting write if its screen or shift is gone. */
  dropStale(): void;
}

/**
 * Every update_driver_position of the driver app goes through one of these
 * (TG-77). Two writes on their way at the same time can reach the server in
 * either order, and the server keeps the last one it receives, with no clock of
 * its own to tell which position is newer. So:
 *  - only one write is on its way at a time;
 *  - positions that arrive meanwhile wait, and only the latest arrival goes out
 *    when the current write ends ('superseded' for the rest);
 *  - an arrival not later than the last one the server took is never sent;
 *  - a waiting write whose screen or shift is gone is dropped ('stale').
 * A failed write, or one skipped for lack of a session, does not count as taken:
 * the next waiting position still goes.
 */
export function createPositionWriter(slotMs: number = POSITION_WRITE_SLOT_MS): PositionWriter {
  interface Entry {
    write: PositionWrite;
    resolve: (outcome: PositionWriteOutcome) => void;
  }
  let busy = false;
  let waiting: Entry | null = null;
  let lastSentSeq: number | null = null;

  const safely = (fn: () => void) => {
    try {
      fn();
    } catch (err) {
      console.warn('[GPS upload] position write callback failed', err);
    }
  };

  const pump = () => {
    while (!busy && waiting) {
      const entry = waiting;
      waiting = null;
      const { write } = entry;
      if (!write.isCurrent()) {
        entry.resolve('stale');
        continue;
      }
      if (lastSentSeq !== null && write.seq <= lastSentSeq) {
        entry.resolve('superseded');
        continue;
      }
      busy = true;
      let done = false;
      const finish = (outcome: 'sent' | 'failed' | 'skipped', err?: unknown) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (outcome === 'sent') {
          if (lastSentSeq === null || write.seq > lastSentSeq) lastSentSeq = write.seq;
          safely(() => write.onSent?.());
        } else if (outcome === 'skipped') {
          safely(() => write.onSkipped?.());
        } else {
          safely(() => write.onFailed?.(err));
        }
        entry.resolve(outcome);
        busy = false;
        pump();
      };
      // finish only runs later (from this timer or the write), after timer is set.
      const timer = setTimeout(
        () => finish('failed', new Error(`position write still pending after ${slotMs} ms`)),
        slotMs,
      );
      let sending: Promise<PositionSendResult | void>;
      try {
        sending = write.send();
      } catch (err) {
        sending = Promise.reject(err);
      }
      sending.then(
        (result) => finish(result === 'skipped' ? 'skipped' : 'sent'),
        (err: unknown) => finish('failed', err),
      );
    }
  };

  return {
    submit(write) {
      return new Promise<PositionWriteOutcome>((resolve) => {
        if (waiting) {
          if (waiting.write.isCurrent() && waiting.write.seq >= write.seq) {
            // The one already waiting arrived later: this one is not needed.
            resolve('superseded');
            return;
          }
          waiting.resolve(waiting.write.isCurrent() ? 'superseded' : 'stale');
        }
        waiting = { write, resolve };
        pump();
      });
    },
    dropStale() {
      if (waiting && !waiting.write.isCurrent()) {
        waiting.resolve('stale');
        waiting = null;
      }
    },
  };
}

// One writer for the whole app, not one per screen: a write started by a screen
// that unmounted is still on its way, and the next screen's writes must wait for
// it (two writers would send in parallel again).
let driverPositionWriter: PositionWriter = createPositionWriter();
let lastArrival = 0;

/** The next position arrival on this phone (see PositionWrite.seq). */
function nextPositionArrival(): number {
  lastArrival += 1;
  return lastArrival;
}

/** Tests only: a fresh writer, so one test's pending write does not hold the next one. */
export function resetPositionWriterForTests(): void {
  driverPositionWriter = createPositionWriter();
}

/**
 * How recent a watcher sample has to be to win over the OS's last known position
 * (the same limit the watcher applies to its own samples).
 */
const WATCHER_SAMPLE_FRESH_MS = 90_000;

export function useDriverLocationTracking(
  driverId: string | null,
  isOnline: boolean,
  activeRideId: string | null,
) {
  const [location, setLocation] = useState<LocationState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const subscriptionRef = useRef<Location.LocationSubscription | null>(null);
  const driverIdRef = useRef(driverId);
  const activeRideIdRef = useRef(activeRideId);
  // The driver's on-shift toggle (driver_profiles.is_online), mirrored into a
  // ref so the empty-deps AppState listener reads the CURRENT value instead of
  // a stale closure. NOTE: this is the availability toggle, NOT network status.
  // `getOnlineStatus()` from @tricigo/api is NetInfo connectivity — do not use
  // it as the on-shift signal.
  const isOnlineRef = useRef(isOnline);
  const lastHeartbeatRef = useRef<number | null>(null);
  // BUG-273: throttle GPS uploads to 1/sec regardless of how fast the OS
  // fires the watchPositionAsync callback (it can fire 5+x/sec at high
  // distanceInterval+timeInterval combinations).
  const lastUploadRef = useRef<number | null>(null);
  // Last coord we processed in the watcher, used to compute a bearing fallback
  // when coords.heading from expo-location is 0/null/-1 (Lockito Journey,
  // Android stationary, etc). Without this, the driver marker never rotates
  // and the camera stays north-up despite followMode being on.
  const lastCoordRef = useRef<{ lat: number; lng: number } | null>(null);
  // BUG-267 v3: last smoothed heading we uploaded. Used (a) to feed the EMA
  // filter on the next sample, and (b) to preserve bearing while a mock
  // provider is paused on the same coord (Lockito Journey emits the same
  // lat/lng with heading=0 between segments → without this we'd snap back
  // to north each pause).
  const smoothedHeadingRef = useRef<number | null>(null);
  // BUG-Store-Readiness-Driver (W8): track whether we've already shown the
  // background-location prominent disclosure this session so we don't spam
  // it on every effect re-run. Google's policy is that the disclosure must
  // appear at least once before the system prompt; re-asking on the same
  // session would be annoying without adding compliance value.
  const bgDisclosureShownRef = useRef(false);
  // TG-77: whether the server has a position for this shift, and whether a
  // send is in flight (one at a time: retries and the foreground listener can
  // overlap).
  const [positionStatus, setPositionStatus] = useState<DriverPositionStatus>('idle');
  const [positionRetrying, setPositionRetrying] = useState(false);
  const positionSentRef = useRef(false);
  // The shift a send belongs to: bumped on every online/offline/driver change,
  // so a send started in an earlier shift neither blocks nor writes this one.
  const shiftRef = useRef(0);
  const positionSendInFlightRef = useRef<number | null>(null);
  // The latest position the watcher delivered in this shift, with its arrival
  // order and when it arrived. The first position runs in parallel with the
  // watcher and can arrive after a newer watcher position (a late cached fix, or
  // a current position asked for before the watcher answered): it must never
  // replace it, on the map or on the server.
  const watcherFixRef = useRef<{
    pos: LocationState;
    speed: number | null;
    seq: number;
    receivedAt: number;
  } | null>(null);
  // Set when the screen unmounts: work it started (an acquisition, a waiting
  // write) must not write anything afterwards.
  const disposedRef = useRef(false);

  // Keep refs in sync for use inside NetInfo listener
  useEffect(() => { driverIdRef.current = driverId; }, [driverId]);
  useEffect(() => { activeRideIdRef.current = activeRideId; }, [activeRideId]);
  useEffect(() => { isOnlineRef.current = isOnline; }, [isOnline]);

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      driverPositionWriter.dropStale();
    };
  }, []);

  // A new shift (or a new driver) starts without a position on the server.
  useEffect(() => {
    shiftRef.current += 1;
    positionSentRef.current = false;
    positionSendInFlightRef.current = null;
    watcherFixRef.current = null;
    driverPositionWriter.dropStale();
    setPositionRetrying(false);
    setPositionStatus(driverId && isOnline ? 'locating' : 'idle');
  }, [driverId, isOnline]);

  const markPositionSent = useCallback(() => {
    positionSentRef.current = true;
    setPositionStatus('sent');
  }, []);

  // One position to the server, through the app's writer. Whatever path sent it,
  // a success means the server has a position for this shift; a failure, or a
  // write skipped for lack of a session, before any success starts the 20 s retry.
  const writePosition = useCallback(
    (args: {
      driverId: string;
      pos: LocationState;
      speed: number | null;
      seq: number;
      rideId: string | null;
      onSent?: () => void;
      onFailed?: (err: unknown) => void;
    }): Promise<PositionWriteOutcome> => {
      const shift = shiftRef.current;
      const isCurrent = () => !disposedRef.current && shiftRef.current === shift;
      const notSent = () => {
        if (isCurrent() && !positionSentRef.current) setPositionStatus('send_failed');
      };
      return driverPositionWriter.submit({
        seq: args.seq,
        isCurrent,
        send: async () => {
          const result = await driverService.updateDriverPosition({
            driverId: args.driverId,
            latitude: args.pos.latitude,
            longitude: args.pos.longitude,
            heading: args.pos.heading ?? undefined,
            speed: args.speed ?? undefined,
            rideId: args.rideId ?? undefined,
          });
          return result === 'no_session' ? 'skipped' : 'sent';
        },
        onSent: () => {
          if (isCurrent()) markPositionSent();
          args.onSent?.();
        },
        onFailed: (err) => {
          notSent();
          args.onFailed?.(err);
        },
        onSkipped: () => {
          console.warn('[GPS upload] position not sent: no session');
          notSent();
        },
      });
    },
    [markPositionSent],
  );

  // TG-77: send the current position now, without waiting for the driver to
  // move. watchPositionAsync only calls back after `distanceInterval` metres,
  // so a driver waiting at his stop never reached dispatch.
  const sendCurrentPosition = useCallback(async () => {
    const id = driverIdRef.current;
    if (!id || !isOnlineRef.current) return;
    const shift = shiftRef.current;
    if (positionSendInFlightRef.current === shift) return;
    positionSendInFlightRef.current = shift;
    const sameShift = () =>
      !disposedRef.current &&
      shiftRef.current === shift &&
      driverIdRef.current === id &&
      isOnlineRef.current;
    // Positions that arrived before this attempt: a watcher sample after this
    // mark arrived while ours was being acquired.
    const arrivalsBefore = lastArrival;
    // After a 'no_fix' the warning stays up while the new attempt runs (shown
    // as "retrying"), so it does not blink away and back.
    if (!positionSentRef.current) {
      setPositionStatus((prev) => (prev === 'no_fix' ? prev : 'locating'));
    }
    setPositionRetrying(true);
    try {
      const acquired = await acquirePosition({ isCancelled: () => !sameShift() });
      if (!sameShift()) return;
      // Which is newer, ours or the watcher's, is decided by arrival and by where
      // ours came from, never by the fixes' timestamps (the phone's clock or the
      // OS cache, possibly in the future):
      //  - a watcher sample that arrived while ours was being acquired wins;
      //  - a recent watcher sample wins over the OS's last known position, or
      //    over no position at all.
      const watched = watcherFixRef.current;
      const watcherWins =
        !!watched &&
        (watched.seq > arrivalsBefore ||
          (acquired?.source !== 'current' &&
            Date.now() - watched.receivedAt <= WATCHER_SAMPLE_FRESH_MS));
      let chosen: { pos: LocationState; speed: number | null; seq: number };
      if (watched && watcherWins) {
        // The map already shows it. It goes to the writer, which skips it if the
        // server already took it (and sends it if NetInfo kept it on the phone,
        // or its write failed).
        chosen = watched;
      } else if (acquired) {
        const fix = acquired.location;
        const pos: LocationState = {
          latitude: fix.coords.latitude,
          longitude: fix.coords.longitude,
          heading: fix.coords.heading ?? 0,
        };
        chosen = { pos, speed: null, seq: nextPositionArrival() };
        setLocation(pos);
        useLocationStore.getState().setLocation(pos.latitude, pos.longitude, pos.heading);
      } else {
        console.warn('[GPS upload] no position available for this shift yet');
        if (!positionSentRef.current) setPositionStatus('no_fix');
        return;
      }
      const outcome = await writePosition({
        driverId: id,
        pos: chosen.pos,
        speed: chosen.speed,
        seq: chosen.seq,
        rideId: activeRideIdRef.current,
        onFailed: (err) =>
          console.warn(
            '[GPS upload] current position could not be sent',
            String((err as { message?: string })?.message ?? err),
          ),
      });
      if (outcome !== 'sent' || !sameShift()) return;
      lastUploadRef.current = Date.now();
      if (__DEV__) console.log('[GPS upload] current position posted', {
        lat: chosen.pos.latitude.toFixed(5),
        lng: chosen.pos.longitude.toFixed(5),
      });
    } finally {
      if (positionSendInFlightRef.current === shift) {
        positionSendInFlightRef.current = null;
        setPositionRetrying(false);
      }
    }
  }, [writePosition]);

  // While the server has no position, ask again on a timer and every time the
  // app comes back to the foreground.
  const positionAbsent = positionStatus === 'no_fix' || positionStatus === 'send_failed';
  useEffect(() => {
    if (!driverId || !isOnline || !positionAbsent) return;
    const interval = setInterval(() => {
      // A tick can land after a write succeeded and before the re-render that
      // clears this interval: the flag, not the state, says whether to go again.
      if (positionSentRef.current) return;
      void sendCurrentPosition();
    }, POSITION_RETRY_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [driverId, isOnline, positionAbsent, sendCurrentPosition]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      if (!driverIdRef.current || !isOnlineRef.current || positionSentRef.current) return;
      void sendCurrentPosition();
    });
    return () => sub.remove();
  }, [sendCurrentPosition]);

  // Initialize location buffer once
  useEffect(() => {
    initLocationBuffer().catch(() => {});
  }, []);

  // Flush buffer when connectivity is restored OR every 5 seconds.
  // BUG-273 v2: NetInfo only fires when connectivity STATE changes
  // (e.g. wifi off → on). On Cuban / Brazilian networks where the
  // connection stays "online" but individual POSTs fail, NetInfo never
  // triggers, so the buffer would grow forever and the rider's marker
  // would freeze. The 5-second periodic flush retries the buffer
  // unconditionally — if the network is healthy now, samples drain.
  useEffect(() => {
    const flushFn = (batch: BufferedLocation[]) => {
      const rideLocations = batch.filter((b) => b.rideId != null);
      if (rideLocations.length === 0) return Promise.resolve();
      return locationService.bulkRecordRideLocations(
        rideLocations.map((b) => ({
          ride_id: b.rideId!,
          driver_id: b.driverId,
          latitude: b.latitude,
          longitude: b.longitude,
          heading: b.heading ?? undefined,
          speed: b.speed ?? undefined,
          accuracy: b.accuracy,
          recorded_at: new Date(b.timestamp).toISOString(),
          // 00537: id minted at capture; entries persisted by older builds
          // may not have one — mint at flush so the row still carries an id.
          client_event_id: b.clientEventId ?? newClientEventId(),
        })),
      );
    };

    const tryFlush = () => {
      if (!driverIdRef.current) return;
      flushBuffer(flushFn).catch(() => { /* best effort */ });
    };

    const netUnsubscribe = NetInfo.addEventListener((state) => {
      if (state.isConnected) tryFlush();
    });

    // Periodic retry every 5s — catches blips that NetInfo doesn't see.
    const interval = setInterval(tryFlush, 5_000);

    return () => {
      netUnsubscribe();
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (!driverId || !isOnline) {
      subscriptionRef.current?.remove();
      subscriptionRef.current = null;
      return;
    }

    let cancelled = false;

    async function startTracking() {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          setError('location_denied');
          if (!cancelled && !positionSentRef.current) setPositionStatus('no_fix');
          Alert.alert(
            i18next.t('driver:location_permission.required_title', { defaultValue: 'Ubicación requerida' }),
            i18next.t('driver:location_permission.required_body', {
              defaultValue:
                'Debes permitir el acceso a tu ubicación para recibir viajes. Activa la ubicación en la configuración de tu dispositivo.',
            }),
            [{ text: i18next.t('driver:location_permission.required_ok', { defaultValue: 'Entendido' }) }],
          );
          return;
        }

        // TG-77: the first position goes out now, in parallel with the
        // background disclosure below (which waits for the driver's answer).
        // Not awaited: on a slow fix it can take tens of seconds, and the
        // watcher must not wait for it.
        if (!cancelled) void sendCurrentPosition();

        // Request background location whenever the driver is online.
        //
        // Previously this only ran when there was an active ride, so an
        // online-but-waiting driver never started the foreground service.
        // When such a driver minimized the app, the foreground heartbeat
        // timers were suspended by the OS, `last_heartbeat_at` went stale,
        // and the driver was dropped from matching (3-min accept gate) and
        // finally auto-offlined (10-min cron). Starting the foreground
        // service while online keeps the JS runtime alive so heartbeats keep
        // flowing, and the background task refreshes the heartbeat directly.
        //
        // BUG-FGS-NEVER-STARTED: the "Siempre" permission is an OPTIONAL
        // enhancement here — it is NOT required to run the foreground
        // service, and we must never gate the FGS on it.
        //
        // Until this fix, `startBgLocationTracking` was called only when
        // background permission was `granted`. On Android 11+ that permission
        // cannot be granted from the system prompt — the user has to walk into
        // Settings by hand — and our own disclosure offered a "Más tarde" exit.
        // Net effect measured in prod: across 8.942 GPS points / 21 rides /
        // 8 drivers over 90 days, ZERO came from the background pipeline
        // (`ride_location_events.client_event_id IS NOT NULL`). The foreground
        // service had never run for a single driver, so every app died as soon
        // as it was backgrounded — 142 forced auto-offlines in 7 days, zombie
        // rides holding passengers hostage, and offline ride completions lost.
        //
        // expo-location's native `startLocationUpdatesAsync` (LocationModule.kt,
        // sdk-55) skips the background-permission check entirely when
        // `foregroundService` is set:
        //     if (!shouldUseForegroundService && isMissingBackgroundPermissions())
        //       throw LocationBackgroundUnauthorizedException()
        // Android agrees: while a `location` foreground service runs, access
        // counts as foreground ("Your app retains access when it's placed in
        // the background"), so ACCESS_BACKGROUND_LOCATION simply does not apply.
        //
        // What the FGS *does* require: (1) FINE or COARSE location granted —
        // already enforced before going online; (2) the app in the foreground
        // when we call start — see the AppState guard below; (3) the manifest
        // FOREGROUND_SERVICE + FOREGROUND_SERVICE_LOCATION entries — declared
        // in app.json.
        //
        // We still ASK for "Siempre" because it is the only way to (re)start
        // the service from the background, e.g. after a headless process
        // relaunch. Declining it costs that edge case and nothing else.
        //
        // BUG-Store-Readiness-Driver (W8): Google Play User Data Policy
        // requires a "prominent disclosure" — an in-app explanation
        // shown BEFORE the OS permission prompt — for apps requesting
        // ACCESS_BACKGROUND_LOCATION. The disclosure must:
        //   1. Appear before the system prompt (not after, not behind a
        //      settings menu).
        //   2. Use the words "ubicación" (location) and "background" /
        //      "siempre" (always).
        //   3. Name the specific feature that needs background access.
        //   4. Have an explicit "Allow" CTA that triggers the prompt.
        //
        // If we skip this and just call requestBackgroundPermissionsAsync
        // directly, Play Console rejects the AAB during the Background
        // Location declaration review.
        //
        // Implementation: first check if we already have the permission
        // (no disclosure needed if already granted). If not, show an
        // Alert.alert as the disclosure (Alert is OK — Google's policy
        // is about content + ordering, not chrome). User taps "Permitir"
        // → we trigger the system prompt; "Más tarde" → we skip only the
        // prompt. The foreground service still starts either way, so the
        // driver stays online in the background and the rider keeps seeing
        // the marker move.
        {
          const current = await Location.getBackgroundPermissionsAsync().catch(
            () => ({ status: 'undetermined' as const }),
          );
          if (current.status === 'granted') {
            if (__DEV__) console.log('[Location] Background permission already granted');
          } else if (!bgDisclosureShownRef.current) {
            bgDisclosureShownRef.current = true;
            const accepted = await new Promise<boolean>((resolve) => {
              Alert.alert(
                i18next.t('driver:location_permission.background_title', {
                  defaultValue: 'Mantenerte en línea en segundo plano',
                }),
                i18next.t('driver:location_permission.background_body', {
                  defaultValue:
                    'TriciGo Conductor usa tu ubicación en segundo plano mientras estás en línea, para que sigas recibiendo viajes y el pasajero pueda verte llegar en tiempo real aunque la app esté minimizada o la pantalla apagada. Con la opción "Siempre" / "Always" tu conexión también puede restablecerse sola si el sistema cierra la app.',
                }),
                [
                  {
                    text: i18next.t('driver:location_permission.background_later', { defaultValue: 'Más tarde' }),
                    style: 'cancel',
                    onPress: () => resolve(false),
                  },
                  {
                    text: i18next.t('driver:location_permission.background_allow', { defaultValue: 'Permitir' }),
                    onPress: () => resolve(true),
                  },
                ],
                { cancelable: false },
              );
            });
            if (accepted) {
              const { status: bgStatus } = await Location.requestBackgroundPermissionsAsync().catch(
                () => ({ status: 'denied' as const }),
              );
              if (bgStatus === 'granted') {
                if (__DEV__) console.log('[Location] Background permission granted after disclosure');
              } else {
                if (__DEV__) console.log('[Location] Background permission denied at system prompt');
                // Previously this raised a modal telling the driver their
                // "en línea" status would be suspended. That was false, and
                // it is the reason this alert is gone: the foreground service
                // starts regardless (see the block below), so a denial here
                // costs only the headless-relaunch edge case. Interrupting a
                // working shift with a scary modal over an optional
                // enhancement is pure noise — the same reasoning the overlay
                // pitch uses ("never blocks going online, don't nag").
              }
            } else {
              if (__DEV__) console.log('[Location] Driver dismissed background disclosure');
            }
          }

          // FD1: start the real background TaskManager task. It runs inside an
          // Android foreground service / iOS UIBackgroundModes=location and
          // keeps the app process alive even when the driver minimizes the
          // app, switches to another app, or turns the screen off.
          //
          //  - 'online' mode (no active ride): low-frequency; keeps the
          //    heartbeat alive so the driver stays matchable in background.
          //  - 'ride' mode (active ride): high-frequency; the passenger
          //    sees the marker move in real time.
          //
          // Without this, the foreground-only watchPositionAsync + heartbeat
          // timers freeze the moment the app loses focus on Android — which
          // suspends the driver's "online" state after a few minutes and
          // breaks live tracking during a trip.
          //
          // startBgLocationTracking is idempotent within a mode and restarts
          // the task when the mode changes (online ⇄ ride).
          //
          // NOTE: this is deliberately NOT gated on background permission —
          // see the long comment above. `foregroundService` is always set in
          // updateOptionsForMode, so expo-location skips its background check.
          // Gating here is what kept the FGS from ever running (0 background
          // GPS points fleet-wide over 90 days).
          //
          // Two guards remain, and both are load-bearing:
          //  - `!cancelled && isOnlineRef.current`: startTracking awaits several
          //    native round-trips (permissions, disclosure). If the driver
          //    toggled OFFLINE during those awaits, the effect cleanup set
          //    `cancelled` and the wasTrackingRef effect already stopped the
          //    FGS — starting it here would re-launch it for an off-shift
          //    driver with nothing to stop it.
          //  - `AppState === 'active'`: Android refuses to start a location
          //    foreground service from the background unless
          //    ACCESS_BACKGROUND_LOCATION is granted
          //    (ForegroundServiceStartNotAllowedException). Since we no longer
          //    require that permission, we must only start while visible. The
          //    AppState listener below re-attempts on the next foreground.
          const canStartFgs =
            driverId && !cancelled && isOnlineRef.current && AppState.currentState === 'active';
          if (canStartFgs) {
            try {
              await startBgLocationTracking({
                driverId,
                rideId: activeRideId,
                mode: activeRideId ? 'ride' : 'online',
              });
              if (__DEV__) console.log('[Location] Started background task', {
                mode: activeRideId ? 'ride' : 'online',
                rideId: activeRideId,
              });
            } catch (bgStartErr) {
              // Safety net: if this build's expo-location DOES demand the
              // background permission, or Android rejects the start, we land
              // here and simply behave like before this fix — the foreground
              // watchPositionAsync below still runs. No regression is possible.
              console.warn('[Location] Failed to start background task:', bgStartErr);
            }
          }
        }

        // BUG-256: live-tracking extreme. Push GPS sampling to 1s/3m for
        // active rides so the rider sees the marker move continuously.
        // Combined with client-side dead-reckoning (useAnimatedPosition v2),
        // this delivers a true real-time experience. Idle stays conservative
        // to preserve battery.
        const isActiveTrip = !!activeRideId;

        // The seed position for a driver who does not move is sent by
        // sendCurrentPosition (called above, right after the permission).

        subscriptionRef.current = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.BestForNavigation,
            // 3m / 1s during active trip — perceptually instant.
            distanceInterval: isActiveTrip ? 3 : 30,
            timeInterval: isActiveTrip ? 1000 : 10000,
          },
          (loc) => {
            if (cancelled) return;
            // Ignore stale locations older than 90s (30s was too aggressive for slow traffic)
            const locationAge = Date.now() - loc.timestamp;
            if (locationAge > 90000) return;

            // BUG-267 v3: heading source hierarchy with EMA smoothing +
            // mock-provider awareness.
            //
            // History:
            //  - v1 used coords.heading directly → 0° during pickup waits.
            //  - v2 added bearing-from-deltas fallback with 5m threshold →
            //    fixed real-GPS driving but broke for Lockito Journey paused
            //    on a coord (moveDist=0 → fallback skipped → 0° again).
            //  - v3 (this version): drop threshold to 2m (1m if mocked),
            //    detect loc.mocked on Android, preserve the previously
            //    smoothed heading when mocked-and-stationary, and EMA-smooth
            //    the final value to dampen short-distance bearing noise.
            const rawHeading = loc.coords.heading;
            // expo-location surfaces loc.mocked on Android when GPS came from
            // a mock provider (Lockito, joystick apps). iOS has no equivalent
            // and the property is undefined — defaults to "not mocked".
            const isMocked =
              (loc as unknown as { mocked?: boolean }).mocked === true;
            const previousHeading =
              smoothedHeadingRef.current ?? useLocationStore.getState().heading;
            const isValidRaw =
              typeof rawHeading === 'number' &&
              Number.isFinite(rawHeading) &&
              rawHeading > 0 && // exclude 0 (Lockito) and negatives (Android)
              rawHeading <= 360;

            const last = lastCoordRef.current;
            const moveDist = last
              ? distanceMeters(
                  last.lat,
                  last.lng,
                  loc.coords.latitude,
                  loc.coords.longitude,
                )
              : 0;
            const moveThreshold = isMocked ? 1 : 2; // metres

            let nextHeading: number | null;
            if (isValidRaw) {
              nextHeading = rawHeading;
            } else if (last && moveDist >= moveThreshold) {
              nextHeading = bearingBetween(
                last.lat,
                last.lng,
                loc.coords.latitude,
                loc.coords.longitude,
              );
            } else {
              // Preserve the previously smoothed bearing. Critical for
              // mock providers like Lockito Journey that pause on the
              // same coord (moveDist=0) — without this we'd snap to 0/north
              // every pause and the marker would visibly "jump" upright.
              nextHeading = previousHeading;
            }

            const heading =
              nextHeading != null
                ? smoothHeading(nextHeading, smoothedHeadingRef.current)
                : null;
            if (heading != null) {
              smoothedHeadingRef.current = heading;
            }
            lastCoordRef.current = {
              lat: loc.coords.latitude,
              lng: loc.coords.longitude,
            };

            const pos: LocationState = {
              latitude: loc.coords.latitude,
              longitude: loc.coords.longitude,
              heading,
            };
            setLocation(pos);
            // TG-77: the latest arrival of this shift, so a late first position
            // does not replace it (see sendCurrentPosition).
            const sampleSeq = nextPositionArrival();
            watcherFixRef.current = {
              pos,
              speed: loc.coords.speed ?? null,
              seq: sampleSeq,
              receivedAt: Date.now(),
            };

            // Share location globally for in-app navigation
            useLocationStore.getState().setLocation(pos.latitude, pos.longitude, pos.heading);

            const online = getOnlineStatus();

            if (online) {
              // BUG-273 — Throttle GPS uploads to AT MOST 1 per second.
              //
              // Root cause confirmed in Foz network test: every GPS callback
              // (which fires every ~0.2 s at highway speed because of
              // distanceInterval:3m) was firing 2 POSTs in parallel — 10
              // POSTs/sec. React Native's fetch concurrency saturates and
              // most calls die with "Network request failed". Throttling
              // to 1/sec drops the load 10x and matches the rider's poll
              // cadence (no need to send more often than the rider can read).
              const nowMs = Date.now();
              const sinceLastUpload = nowMs - (lastUploadRef.current ?? 0);
              if (sinceLastUpload < 1000) {
                return; // skip this callback — we already uploaded recently
              }
              lastUploadRef.current = nowMs;

              // BUG-275: ONE atomic RPC instead of TWO separate POSTs.
              // Halves the per-second request rate seen by Cloudflare/
              // Supabase, eliminates the "every other sample fails" pattern.
              //
              // TG-77: through the app's writer, one write at a time. If a write
              // is still on its way, this sample waits, and a later arrival
              // replaces it (it is then not written at all).
              void writePosition({
                driverId: driverId!,
                pos,
                speed: loc.coords.speed ?? null,
                seq: sampleSeq,
                rideId: activeRideId,
                onSent: () => {
                  mapLogger.gps({
                    event: 'upload_ok',
                    lat: pos.latitude,
                    lng: pos.longitude,
                    heading: pos.heading ?? null,
                    speed: loc.coords.speed ?? null,
                    has_ride: !!activeRideId,
                    app: 'driver',
                  });
                },
                onFailed: (err) => {
                  mapLogger.gps({
                    event: 'upload_fail',
                    lat: pos.latitude,
                    lng: pos.longitude,
                    heading: pos.heading ?? null,
                    has_ride: !!activeRideId,
                    app: 'driver',
                    error: String((err as { message?: string })?.message ?? err),
                  });
                  if (activeRideId) {
                    // Buffer the sample for later flush via 5-second
                    // periodic retry (BUG-273 v2). The bulk endpoint will
                    // re-insert into ride_location_events when network recovers.
                    bufferLocation({
                      latitude: pos.latitude,
                      longitude: pos.longitude,
                      heading: pos.heading,
                      speed: loc.coords.speed ?? null,
                      accuracy: loc.coords.accuracy ?? null,
                      timestamp: Date.now(),
                      rideId: activeRideId,
                      driverId: driverId!,
                      clientEventId: newClientEventId(),
                    });
                  }
                },
              });

              // F604: Send heartbeat every 60s (throttled by lastHeartbeat ref)
              if (!lastHeartbeatRef.current || nowMs - lastHeartbeatRef.current > 60_000) {
                lastHeartbeatRef.current = nowMs;
                driverService.sendHeartbeat(driverId!).catch((err) => {
                  console.warn('[GPS upload] sendHeartbeat failed', String((err as { message?: string })?.message ?? err));
                });
              }
            } else {
              // Offline — buffer the location for later flush
              bufferLocation({
                latitude: pos.latitude,
                longitude: pos.longitude,
                heading: pos.heading,
                speed: loc.coords.speed ?? null,
                accuracy: loc.coords.accuracy ?? null,
                timestamp: Date.now(),
                rideId: activeRideId,
                driverId: driverId!,
                clientEventId: newClientEventId(),
              });
            }
          },
        );
      } catch {
        if (!cancelled) setError('location_error');
      }
    }

    startTracking();

    return () => {
      cancelled = true;
      subscriptionRef.current?.remove();
      subscriptionRef.current = null;
      // NOTE: the background TaskManager task is deliberately NOT stopped
      // here. This effect re-runs on every activeRideId change; stopping the
      // foreground service on a ride transition means restarting it moments
      // later, and restarting a location foreground service from the
      // background is blocked on Android 12+ (ForegroundServiceStartNotAllowed
      // Exception) — which would silently drop the driver's heartbeat after a
      // ride that ends (or an auto-accepted ride that starts) while the app is
      // minimized. The FGS lifecycle is owned by the dedicated effect below,
      // keyed only on [driverId, isOnline], so it starts when the driver goes
      // online and stops only when they go offline / log out.
    };
  }, [driverId, isOnline, activeRideId, sendCurrentPosition, writePosition]);

  // FD1 / residual-risk fix: own the background foreground-service lifecycle
  // separately from ride transitions. `startTracking` (above) starts the FGS
  // when the driver goes online — a foreground action, so the service is never
  // started from the background. Here we STOP it only on the online→offline
  // transition (or logout, i.e. driverId cleared), never on a ride start/end.
  //
  // Stopping on a ride transition would force a restart moments later, and
  // restarting a location foreground service from the background is blocked on
  // Android 12+ (ForegroundServiceStartNotAllowedException) — which would
  // silently drop the driver's heartbeat after a ride that ends, or an
  // auto-accepted ride that starts, while the app is minimized.
  //
  // We detect the transition with a ref (rather than a cleanup that runs on
  // every dep change) so that going ONLINE never calls stopBgLocationTracking
  // — that would clear the persisted ctx and race the start's persist.
  const wasTrackingRef = useRef(false);
  useEffect(() => {
    const shouldTrack = isOnline && !!driverId;
    const wasTracking = wasTrackingRef.current;
    wasTrackingRef.current = shouldTrack;
    if (wasTracking && !shouldTrack) {
      stopBgLocationTracking().catch((e) => {
        console.warn('[Location] stopBgLocationTracking failed:', e);
      });
    }
  }, [driverId, isOnline]);

  // Stop on unmount only when the shift is over. Separate empty-deps effect so
  // it fires exactly once, with no concurrent start to race the ctx clear.
  //
  // Swiping the app away from recents destroys MainActivity and unmounts this
  // screen, but the JS runtime and the foreground service keep running: that
  // is a driver still on shift, not a teardown. Stopping there (as this effect
  // did until 2026-11-22) unregistered the location task, so Samsung froze the
  // process two minutes later and the cron set the driver offline; it also
  // deleted the persisted ctx, so a keepalive push answered `no_shift`.
  //
  // A sign-out resets the auth store before the navigator leaves the screen, so
  // the screen can unmount still holding the last on-shift props: read the
  // store, not only the refs.
  useEffect(() => {
    return () => {
      const onShift =
        !!driverIdRef.current &&
        isOnlineRef.current &&
        useAuthStore.getState().isAuthenticated;
      if (onShift) return;
      stopBgLocationTracking().catch(() => {});
    };
  }, []);

  // Reconcile the FGS frequency with the desired mode when the app returns to
  // the foreground. A mode change that occurred while backgrounded (a ride
  // ending, or an auto-accepted ride starting) deliberately does NOT restart
  // the FGS — restarting it from the background is blocked on Android 12+ — so
  // the service can be left at the wrong frequency (e.g. ride-mode 3s while
  // now merely waiting). Re-applying the mode here, where AppState is 'active',
  // lets startBgLocationTracking safely restart and downgrade/upgrade. It's a
  // no-op when the mode already matches (startBgLocationTracking early-returns).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      const id = driverIdRef.current;
      // Gate on the driver's on-shift toggle (isOnlineRef), NOT getOnlineStatus()
      // — that's network connectivity and would (a) start the FGS for an
      // OFF-SHIFT driver who just has network, and (b) skip reconcile during a
      // network blip while genuinely online.
      if (!id || !isOnlineRef.current) return;
      const rideId = activeRideIdRef.current;
      startBgLocationTracking({
        driverId: id,
        rideId,
        mode: rideId ? 'ride' : 'online',
      }).catch(() => {});
    });
    return () => sub.remove();
  }, []);

  // BUG-224: heartbeat on its own timer (not tied to GPS callbacks).
  // The cron `auto-offline-stale-drivers` marks drivers offline after 10
  // min of silence. Previously the heartbeat lived inside the GPS
  // subscription callback — when Android throttled GPS (app backgrounded,
  // phone still, battery saver) the heartbeat lapsed and the driver got
  // auto-offlined even though the user hadn't toggled anything.
  useEffect(() => {
    if (!driverId || !isOnline) return;
    // Send one immediately when going online so the cron clock resets.
    driverService.sendHeartbeat(driverId).catch(() => {});
    const interval = setInterval(() => {
      driverService.sendHeartbeat(driverId).catch(() => {});
    }, 60_000); // every minute — well under the 10 min stale threshold
    return () => clearInterval(interval);
  }, [driverId, isOnline]);

  const retryPosition = useCallback(() => {
    void sendCurrentPosition();
  }, [sendCurrentPosition]);

  // What the home screen shows (TG-77): null while the server has the
  // position or the first one is still on its way.
  const positionMissing: 'missing' | 'retrying' | null =
    positionStatus === 'no_fix' ? (positionRetrying ? 'retrying' : 'missing') : null;

  return { location, error, positionStatus, positionMissing, retryPosition };
}
