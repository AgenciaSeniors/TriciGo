import { useEffect, useState, useRef } from 'react';
import { AppState } from 'react-native';
import { getOnlineStatus, getSupabaseClient, onDeviceReconnect } from '@tricigo/api';
import {
  cacheDriverPosition,
  getCachedDriverPosition,
  clearDriverPositionCache,
} from '@/services/driverPositionCache';

export interface DriverPosition {
  latitude: number;
  longitude: number;
  heading: number | null;
  // BUG-256: speed (m/s) lets the client dead-reckon between samples so the
  // marker keeps moving in real time even when the network is slow.
  speed?: number | null;
  // The date of the sample. For a point of the ride it is the driver's phone's, so it tells one
  // sample from another, not how old it is. For that, see isStale.
  recordedAt?: number;
}

export interface DriverPositionState {
  position: DriverPosition | null;
  /** True when position comes from cache (no fresh realtime data yet). */
  isCached: boolean;
  /** Timestamp of the cached position (if isCached). */
  cachedAt: number | null;
  /**
   * True when the server last heard from the driver more than a minute ago, or when the server
   * does not know. Checked every second.
   */
  isStale: boolean;
}

const NO_POSITION: DriverPositionState = { position: null, isCached: false, cachedAt: null, isStale: false };
const STALE_MS = 60_000;
/**
 * A position request that has not settled by then is aborted (a hung connection on 3G). Shorter
 * than the client's 30 s backstop (timeoutFetch) so the marker recovers sooner, long enough that
 * a slow answer, or a slow refusal, is still read.
 */
export const REQUEST_TIMEOUT_MS = 15_000;

/**
 * TG-356: after the server refuses the position (42501 forbidden, e.g. a ride status the rider
 * may not read), polls skipped before asking again: 2, 4, 8, 16, then 30 at most. A success goes
 * back to one poll a second.
 */
export const FORBIDDEN_BACKOFF_POLLS = [2, 4, 8, 16, 30] as const;

/**
 * After a question that got no answer (no network, a server that is down), polls skipped before
 * asking again: with three quick tries every second, a ride without internet sent some three
 * requests a second. An answer goes back to one poll a second.
 */
export const FAILED_BACKOFF_POLLS = [1, 1, 2, 4, 8, 15] as const;
/** After so many failures in a row it is not one lost request: no more quick tries. */
const LOST_REQUESTS = 2;

/** How long to wait after so many in a row: the last step repeats. */
const pollsToSkip = (steps: readonly number[], inARow: number) => steps[Math.min(inARow, steps.length) - 1]!;

/** A refusal: retrying it right away gives the same answer. */
function isForbidden(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === '42501' || /\bforbidden\b|permission denied/i.test(error.message ?? '');
}

/**
 * A moment on this phone, on two clocks. The steady one ignores a clock set by hand but can stop
 * while the phone sleeps; the wall clock is the other way round. The longer of the two times
 * since a moment never makes a position look more recent than it is.
 */
interface Moment {
  steady: number;
  wall: number;
}
const thisMoment = (): Moment => ({ steady: performance.now(), wall: Date.now() });
const msSince = (m: Moment): number => Math.max(performance.now() - m.steady, Date.now() - m.wall);

interface PositionRow {
  latitude: number;
  longitude: number;
  heading: number | null;
  speed: number | null;
  recorded_at: string | null;
  /** Seconds since the server heard from the driver, by its clock. Null when it cannot tell. */
  age_s: number | null;
}

/** An answer about the position, with the request that brought it. */
interface PositionAnswer extends PositionRow {
  /** Requests are numbered as they are sent. */
  request: number;
  sentAt: Moment;
  /** False for get_driver_position, which has no age. */
  hasAge: boolean;
}

/** This phone wrote cachedAt, so it is measured with this phone's clock. */
function isCacheStale(cachedAt: number | null): boolean {
  const ageMs = cachedAt == null ? null : Date.now() - cachedAt;
  return ageMs == null || ageMs < 0 || ageMs > STALE_MS;
}

export function useDriverPosition(rideId: string | null): DriverPosition | null {
  const state = useDriverPositionWithCache(rideId);
  return state.position;
}

/**
 * Enhanced driver position hook that falls back to cached position
 * when offline or before realtime data arrives.
 */
export function useDriverPositionWithCache(rideId: string | null): DriverPositionState {
  const [state, setState] = useState<DriverPositionState>(NO_POSITION);
  const hasRealtimeRef = useRef(false);

  // Load cached position on mount
  useEffect(() => {
    if (!rideId) {
      setState(NO_POSITION);
      hasRealtimeRef.current = false;
      return;
    }

    hasRealtimeRef.current = false;

    let current = true;
    getCachedDriverPosition(rideId).then((cached) => {
      if (current && cached && !hasRealtimeRef.current) {
        setState({
          position: {
            latitude: cached.latitude,
            longitude: cached.longitude,
            heading: cached.heading,
          },
          isCached: true,
          cachedAt: cached.timestamp,
          isStale: isCacheStale(cached.timestamp),
        });
      }
    }).catch(() => { /* best effort */ });
    return () => { current = false; };
  }, [rideId]);

  // BUG-277 — Realtime DISABLED. Polling-only architecture.
  //
  // Forensic evidence (Supabase logs 2026-04-28 02:38–02:39):
  //   - Driver upload gaps of 47.9s, 23.2s, 9.0s, 8.0s, 6.7s
  //   - Network: 810 Mbps WiFi 6, ping 30ms 0% loss, curl POST = 102ms
  //   - Server: 0 errors, 0 5xx, 100% of POSTs that ARRIVED returned 200/204
  //   - Conclusion: POSTs were not arriving at all during gaps
  //
  // Root cause: OkHttp `maxRequestsPerHost = 5` (RN Android default).
  // The WebSocket realtime channel holds 1 slot indefinitely. With heartbeat
  // + update_driver_position + driver_profiles GET + rides GET + buffer flush
  // running in parallel, the pool saturates. New POSTs queue and time out.
  //
  // Fix: drop the WebSocket subscription entirely. Polling at 1 Hz already
  // delivers position with the same effective freshness, frees one connection
  // slot, and removes the auto-reconnect storm that re-saturates the pool.
  //
  // Old code: `subscribeOnce()` + circuit breaker (BUG-252, BUG-261) — kept
  // out of the build. If realtime is ever re-enabled, restore from git
  // history at this file's previous revision.
  useEffect(() => {
    if (!rideId) return;

    const supabase = getSupabaseClient();

    // BUG-227: polling fallback. The realtime channel for
    // ride_location_events is unstable in some environments (CHANNEL_ERROR
    // loop). Without driver position the client UI gets stuck on
    // "Esperando ubicación del conductor". We query the assigned driver's
    // current_location directly. This is the same data source the driver
    // app writes to via updateLocation().
    //
    // BUG-269 v2 — back to the RPC, simpler & proven path.
    //
    // The previous attempt (PostgREST direct + EWKB hex parsing) added a
    // ton of complexity and the marker stopped moving entirely (likely
    // hex format mismatch). Going back to `rpc('get_driver_position')`
    // which the SERVER already returns as plain numbers (latitude /
    // longitude / heading / speed). It's exactly the same data the
    // driver app puts into `useLocationStore` — same source of truth,
    // just delivered through one server hop.
    //
    // Resilience:
    //   - A request that hangs is aborted after REQUEST_TIMEOUT_MS (the AbortSignal reaches the
    //     real fetch), and the next try starts only after that request has settled. TG-356 B1:
    //     a 3 s Promise.race used to stop waiting without cancelling, so a slow server had two or
    //     more requests open, and a refusal that arrived after 3 s never fed the backoff.
    //   - A failure is tried again after 200 and 400 ms: often it is one lost request. After
    //     two rounds of that, one request each time, further and further apart
    //   - Nothing while the app knows it is offline
    //   - Back online, or back to the front: asks at once, and does not wait for a request that
    //     was left hanging. "Back online" is told (onDeviceReconnect), not looked at: a cut shorter
    //     than a second also leaves a request hanging
    //   - Keep last known position on failure (caller's dedup handles it)
    //   - Leaving the screen aborts the open request.
    // The question that is out, with its retries. Cancelled to ask again now (askNow).
    let question = new AbortController();
    let driverIdCache: string | null = null;
    let consecutiveFailures = 0;
    let lastRequest = 0;
    // get_driver_position_v2 (00741) says how old the position is. On a server without it
    // (PGRST202) the app asks get_driver_position and compares dates, as it did before.
    let hasAge = true;
    // Set by fetchPositionWithRetry when the server refused: the poll loop backs off.
    let refused = false;
    // Set by fetchPositionWithRetry when nobody answered: same.
    let failed = false;
    async function fetchPositionWithRetry(): Promise<PositionAnswer | null> {
      const { signal } = question;
      if (!driverIdCache) {
        try {
          const { data: ride, error } = await supabase
            .from('rides')
            .select('driver_id')
            .eq('id', rideId)
            .abortSignal(signal)
            .maybeSingle();
          failed = !!error;
          if (!ride?.driver_id) return null;
          driverIdCache = ride.driver_id;
        } catch {
          failed = true;
          return null;
        }
      }

      const callOnce = async () => {
        const sent = { request: ++lastRequest, sentAt: thisMoment(), hasAge };
        const controller = new AbortController();
        const abort = () => controller.abort();
        signal.addEventListener('abort', abort, { once: true });
        const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
        try {
          // Resolves only once the HTTP request has settled: answered, failed or aborted.
          const { data, error } = (await supabase
            .rpc(hasAge ? 'get_driver_position_v2' : 'get_driver_position', { p_driver_id: driverIdCache })
            .abortSignal(controller.signal)) as {
            data: unknown;
            error: { message?: string; code?: string } | null;
          };
          return { data, error, sent };
        } finally {
          clearTimeout(timer);
          signal.removeEventListener('abort', abort);
        }
      };

      const tries = failures < LOST_REQUESTS ? 3 : 1;
      for (let attempt = 0; attempt < tries; attempt++) {
        if (signal.aborted) return null;
        if (!getOnlineStatus()) break;
        try {
          let result = await callOnce();
          if (signal.aborted) return null;
          if (result.sent.hasAge && result.error?.code === 'PGRST202') {
            hasAge = false;
            result = await callOnce();
            if (signal.aborted) return null;
          }
          const { error, data: rows, sent } = result;
          if (isForbidden(error)) {
            // The same question gets the same answer: no retry, the poll loop backs off. The ride may
            // have another driver by now, so the next one asks who it is.
            refused = true;
            driverIdCache = null;
            return null;
          }
          if (!error && rows) {
            const row = (Array.isArray(rows) ? rows[0] : rows) as Partial<PositionRow> | null;
            if (row && row.latitude != null && row.longitude != null) {
              if (__DEV__ && consecutiveFailures > 0) {
                console.log('[useDriverPosition] poll recovered after', consecutiveFailures, 'failures');
              }
              consecutiveFailures = 0;
              return {
                latitude: row.latitude,
                longitude: row.longitude,
                heading: row.heading ?? null,
                speed: row.speed ?? null,
                recorded_at: row.recorded_at ?? null,
                age_s: row.age_s ?? null,
                ...sent,
              };
            }
            return null;
          }
          if (attempt < tries - 1) {
            await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
          } else {
            consecutiveFailures += 1;
            if (consecutiveFailures === 1 || consecutiveFailures % 5 === 0) {
              console.warn('[useDriverPosition] poll error', {
                message: error?.message ?? 'no data',
                consecutive_failures: consecutiveFailures,
              });
            }
          }
        } catch (err) {
          if (attempt < tries - 1) {
            await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
          } else {
            consecutiveFailures += 1;
            if (consecutiveFailures === 1 || consecutiveFailures % 5 === 0) {
              console.warn('[useDriverPosition] poll exception', {
                message: String((err as { message?: string })?.message ?? err),
                consecutive_failures: consecutiveFailures,
              });
            }
          }
        }
      }
      failed = true;
      return null;
    }

    let cancelled = false;

    // The last answer taken. Its age was true when the server worked it out, so it keeps growing
    // from the moment the question was sent.
    let answer: PositionAnswer | null = null;
    const liveAgeMs = (a: PositionAnswer): number | null => {
      if (a.hasAge) return a.age_s == null ? null : a.age_s * 1000 + msSince(a.sentAt);
      // Without 00741: the date of the sample against this phone's clock.
      return a.recorded_at ? Date.now() - new Date(a.recorded_at).getTime() : 0;
    };
    const isLiveStale = () => {
      const ageMs = answer && liveAgeMs(answer);
      return ageMs == null || ageMs > STALE_MS;
    };
    const refreshStale = () =>
      setState((prev) => {
        if (!prev.position) return prev;
        const isStale = prev.isCached ? isCacheStale(prev.cachedAt) : isLiveStale();
        return isStale === prev.isStale ? prev : { ...prev, isStale };
      });

    let pollSeq = 0;
    // One question at a time: on a slow network a tick that finds one in flight does not ask.
    let inFlight = false;
    let refusals = 0;
    let failures = 0;
    let skipPolls = 0;
    let askAgain = false;

    /** Something changed: whatever the last questions got, ask now. */
    const askNow = () => {
      if (!getOnlineStatus()) return;
      // Not from zero: a signal is not an answer. One that says "back" every 5 seconds with no
      // internet would keep the quick tries going for the whole ride.
      failures = Math.min(failures, LOST_REQUESTS + 1);
      skipPolls = 0;
      if (!inFlight) {
        void ask();
        return;
      }
      // One at a time: it goes out once this one is over.
      askAgain = true;
      question.abort();
    };

    const ask = async () => {
      inFlight = true;
      refused = false;
      failed = false;
      question = new AbortController();
      try {
        const row = await fetchPositionWithRetry();
        if (cancelled || question.signal.aborted) return;
        if (refused) {
          refusals += 1;
          skipPolls = pollsToSkip(FORBIDDEN_BACKOFF_POLLS, refusals);
          if (refusals === 1 || refusals % 5 === 0) {
            console.warn('[useDriverPosition] position refused by the server, backing off', { refusals, skipPolls });
          }
          return;
        }
        if (failed) {
          failures += 1;
          skipPolls = pollsToSkip(FAILED_BACKOFF_POLLS, failures);
          return;
        }
        failures = 0;
        if (row) refusals = 0;
        if (!row) {
          // DEBUG-271: log every 5 polls so we know polling is alive even
          // when the RPC has nothing fresh to return.
          if (__DEV__ && pollSeq % 5 === 0) {
            console.log('[useDriverPosition] poll #' + pollSeq + ' returned null');
          }
          return;
        }
        // Polls overlap on a slow network: an answer to an earlier question is dropped.
        if (cancelled || (answer && row.request < answer.request)) return;
        answer = row;
        const ageMs = liveAgeMs(row);
        const recordedAt = row.recorded_at ? new Date(row.recorded_at).getTime() : Date.now();
        const pos: DriverPosition = {
          latitude: row.latitude,
          longitude: row.longitude,
          heading: row.heading,
          speed: row.speed,
          recordedAt,
        };
        hasRealtimeRef.current = true;
        // DEBUG-271: one line per poll makes the pipeline visible while
        // developing. At 1 Hz that is ~3600 lines/hour, so it stays out of
        // release builds.
        if (__DEV__) {
          console.log('[useDriverPosition] poll #' + pollSeq, {
            lat: pos.latitude.toFixed(5),
            lng: pos.longitude.toFixed(5),
            hdg: pos.heading,
            age_s: ageMs == null ? null : Math.round(ageMs / 1000),
          });
        }
        // BUG-271: relaxed dedup — only skip if EXACT same recordedAt timestamp
        // (true duplicate from server). Coordinate-based dedup at 0.000001 was
        // too tight and could block real movement on Cuban networks.
        setState((prev) =>
          prev.position && !prev.isCached && prev.position.recordedAt === recordedAt
            ? prev // exact same server sample — no need to re-render
            : { position: pos, isCached: false, cachedAt: null, isStale: isLiveStale() },
        );
        refreshStale();
        // The cache keeps when the server last heard from the driver, not when this phone last
        // asked: reopening the app must not make an old position recent. Without 00741 that is
        // not known, and it keeps the time of the answer, as before.
        if (ageMs != null) {
          cacheDriverPosition({
            rideId: rideId!,
            latitude: pos.latitude,
            longitude: pos.longitude,
            heading: pos.heading,
            timestamp: row.hasAge ? Date.now() - ageMs : Date.now(),
          }).catch(() => {});
        }
      } catch (err) {
        console.warn('[useDriverPosition] poll failed', String(err));
      } finally {
        inFlight = false;
        const again = askAgain;
        askAgain = false;
        // Offline again meanwhile: it goes out when the connection is back.
        if (again && !cancelled && getOnlineStatus()) void ask();
      }
    };

    const pollInterval = setInterval(() => {
      pollSeq += 1;
      // The age grows with no new sample, and with no answer at all.
      refreshStale();
      if (!getOnlineStatus() || inFlight) return;
      if (skipPolls > 0) {
        skipPolls -= 1;
        return;
      }
      void ask();
    }, 1_000);
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') askNow();
    });
    const stopListening = onDeviceReconnect(askNow);

    return () => {
      cancelled = true;
      clearInterval(pollInterval);
      appState.remove();
      stopListening();
      question.abort();
    };
  }, [rideId]);

  // Clear cache when ride ends (rideId becomes null)
  useEffect(() => {
    return () => {
      if (rideId) {
        clearDriverPositionCache().catch(() => {});
      }
    };
  }, [rideId]);

  return state;
}
