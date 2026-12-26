'use client';

import { useEffect, useState } from 'react';
import { getSupabaseClient } from '@tricigo/api';

export interface DriverPosition {
  latitude: number;
  longitude: number;
  heading: number | null;
  speed: number | null;
  /** The date of the sample. The driver's phone may have written it: it tells one sample from another, not how old it is. */
  recordedAt: number;
}

export interface DriverPositionState {
  position: DriverPosition | null;
  /** ms timestamp of the last poll that returned data. */
  lastSampleAt: number | null;
  /** When the server last heard from the driver, on this device's clock. Null when nobody knows. */
  seenAt: number | null;
  /** The server last heard from the driver more than a minute ago, or does not know when. */
  isStale: boolean;
}

const NO_POSITION: DriverPositionState = { position: null, lastSampleAt: null, seenAt: null, isStale: false };
const POLL_MS = 1000;
/** As in the app. */
const STALE_MS = 60_000;
/** A question that has not been answered by now is given up, and asked again. */
const REQUEST_TIMEOUT_MS = 15_000;
/** Polls skipped after each refusal of the server in a row (TG-356): asking again right away gets the same. */
const REFUSED_BACKOFF_POLLS = [2, 4, 8, 16, 30] as const;

/**
 * A moment on two clocks. The steady one ignores a clock set by hand but can stop while the device
 * sleeps; the wall clock is the other way round. The longer of the two times since a moment never
 * makes a position look more recent than it is.
 */
interface Moment { steady: number; wall: number }
const thisMoment = (): Moment => ({ steady: performance.now(), wall: Date.now() });
const msSince = (m: Moment): number => Math.max(performance.now() - m.steady, Date.now() - m.wall);

interface PositionRow {
  latitude: number | null; longitude: number | null; heading?: number | null;
  speed?: number | null; recorded_at?: string | null;
  /** Seconds since the server heard from the driver, by its clock (00741). Null when it cannot tell. */
  age_s?: number | null;
}

/** How old an answer is by now, in ms: what the server said, plus the time since it was asked. */
function ageMs(row: PositionRow, hasAge: boolean, askedAt: Moment): number | null {
  if (hasAge) return row.age_s == null ? null : row.age_s * 1000 + msSince(askedAt);
  // A server without 00741 does not say it: the time since its last answer. Never the date of the
  // sample against this clock: with a device one hour ahead, as many in Cuba, every position is old.
  return msSince(askedAt);
}

/**
 * Where the driver is, asked once a second (BUG-277: no Realtime), as the app's
 * `useDriverPosition`. The server says how old the position is (`get_driver_position_v2`, 00741):
 * it used to count only the seconds without an answer, and the server answers the last known point
 * for as long as the ride lasts, so a driver whose phone died was shown as live.
 */
export function useDriverPosition(driverId: string | null | undefined, active: boolean): DriverPositionState {
  const [state, setState] = useState<DriverPositionState>(NO_POSITION);

  useEffect(() => {
    setState(NO_POSITION);
    if (!driverId || !active) return;

    const supabase = getSupabaseClient();
    const unmount = new AbortController();
    let hasAge = true;
    let answer: { row: PositionRow; hasAge: boolean; askedAt: Moment } | null = null;
    let inFlight = false;
    let refusals = 0;
    let skip = 0;

    const ask = async (withAge: boolean) => {
      const controller = new AbortController();
      const abort = () => controller.abort();
      unmount.signal.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
      const askedAt = thisMoment();
      try {
        const { data, error } = await supabase
          .rpc(withAge ? 'get_driver_position_v2' : 'get_driver_position', { p_driver_id: driverId })
          .abortSignal(controller.signal);
        return { data: data as PositionRow[] | PositionRow | null, error, askedAt };
      } finally {
        clearTimeout(timer);
        unmount.signal.removeEventListener('abort', abort);
      }
    };

    const age = () => {
      const old = answer && ageMs(answer.row, answer.hasAge, answer.askedAt);
      return { isStale: !!answer && (old == null || old > STALE_MS), seenAt: old == null ? null : Date.now() - old };
    };

    const poll = async () => {
      // The position gets old with no new sample, and with no answer at all.
      setState((prev) => {
        if (!prev.position) return prev;
        const { isStale } = age();
        return isStale === prev.isStale ? prev : { ...prev, isStale };
      });
      // One question at a time: on a slow network, answers came back in any order.
      if (inFlight) return;
      if (skip > 0) { skip -= 1; return; }
      inFlight = true;
      try {
        let result = await ask(hasAge);
        if (hasAge && result.error?.code === 'PGRST202') {
          hasAge = false;
          result = await ask(false);
        }
        if (unmount.signal.aborted) return;
        if (result.error?.code === '42501') {
          skip = REFUSED_BACKOFF_POLLS[Math.min(refusals, REFUSED_BACKOFF_POLLS.length - 1)]!;
          refusals += 1;
        }
        // The last known position stays, and gets old.
        if (result.error) return;
        refusals = 0;
        const row = Array.isArray(result.data) ? result.data[0] : result.data;
        if (!row || row.latitude == null || row.longitude == null) return;
        answer = { row, hasAge, askedAt: result.askedAt };
        const recordedAt = row.recorded_at ? Date.parse(row.recorded_at) : Date.now();
        const position: DriverPosition = {
          latitude: row.latitude, longitude: row.longitude, heading: row.heading ?? null, speed: row.speed ?? null, recordedAt,
        };
        setState((prev) => ({
          // The same sample is the same position: the map and the minutes do not start again.
          position: prev.position?.recordedAt === recordedAt ? prev.position : position,
          lastSampleAt: Date.now(),
          ...age(),
        }));
      } catch {
        // The connection: the same, and the next poll asks again.
      } finally {
        inFlight = false;
      }
    };

    void poll();
    const id = setInterval(() => { void poll(); }, POLL_MS);
    return () => { unmount.abort(); clearInterval(id); };
  }, [driverId, active]);

  return state;
}
