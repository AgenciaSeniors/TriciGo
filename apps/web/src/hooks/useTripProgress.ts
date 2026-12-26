'use client';

import { useEffect, useRef, useState } from 'react';
import { usablePosition, type GeoPoint } from '@tricigo/utils';
import { pointsKey, pointsOf, routeThrough, type WayPoint } from '../app/track/[id]/tripWay';

/** The same way is measured again as the driver moves, this often. */
const MEASURE_MS = 30_000;

interface TripProgress {
  /** From the driver to the pickup, or by the stops that are left to the destination. Null while nobody knows. */
  left: { min: number; distanceM: number } | null;
  /** How much of the trip is behind, from 0 to 100. Null before the trip and while nobody knows. */
  percent: number | null;
}

interface Params {
  status: string | undefined;
  /** Who drives: another one starts from nothing. So does another vehicle. */
  driverId: string | null | undefined;
  driver: WayPoint | null;
  /** The position is old: nothing measured from it is said. */
  stale: boolean;
  pickup: GeoPoint | null | undefined;
  dropoff: GeoPoint | null | undefined;
  /** The stops of the trip in order. `pending`: the driver has not marked it yet. */
  stops: readonly (WayPoint & { pending: boolean })[];
  /** The ride's: some vehicles may not use all of the car's route (TG-89). */
  service: string | null | undefined;
}

const endKey = (point: GeoPoint | null | undefined) => {
  const at = usablePosition(point?.latitude, point?.longitude);
  return at ? pointsKey([{ lat: at.latitude, lng: at.longitude }]) : '';
};
const joined = (...keys: string[]) => keys.filter(Boolean).join('|');

/**
 * What is left of the trip, from the driver's live position. The minutes, the meters and the bar are
 * one measure: the route by what is left. It used to look for the driver on the planned line, and a
 * trip that goes and comes back by one street passes twice by each place of it.
 */
export function useTripProgress({ status, driverId, driver, stale, pickup, dropoff, stops, service }: Params): TripProgress {
  const [measured, setMeasured] = useState<{ way: string; min: number; distanceM: number } | null>(null);
  const [planned, setPlanned] = useState<{ way: string; distanceM: number } | null>(null);
  const last = useRef({ way: '', at: 0 });
  // The latest question wins. A cleanup that dropped the one in flight dropped them all: the driver
  // moves before the router answers.
  const question = useRef(0);

  useEffect(() => {
    question.current += 1;
    last.current = { way: '', at: 0 };
    setMeasured(null);
    setPlanned(null);
  }, [driverId, service]);

  // Texts, so a read that brings the same points changes nothing.
  const pickupKey = endKey(pickup);
  const dropoffKey = endKey(dropoff);
  // The stops come after the pickup: the way to it goes through none.
  const ahead = status === 'accepted' || status === 'driver_en_route' ? pickupKey
    : status === 'in_progress' && dropoffKey ? joined(pointsKey(stops.filter((stop) => stop.pending)), dropoffKey)
    : '';
  const from = driver ? pointsKey([driver]) : '';
  useEffect(() => {
    if (!ahead || !from) { question.current += 1; setMeasured(null); return; }
    const now = Date.now();
    // Another way (the trip started, a stop was added or left behind) does not wait for the last one's turn.
    if (last.current.way === ahead && now - last.current.at < MEASURE_MS) return;
    last.current = { way: ahead, at: now };
    const asked = ++question.current;
    routeThrough(pointsOf(joined(from, ahead)), service)
      .then((r) => {
        if (question.current === asked && r) setMeasured({ way: ahead, min: Math.max(1, Math.ceil(r.duration_s / 60)), distanceM: r.distance_m });
      })
      .catch(() => { /* the last answer of this way stays */ });
  }, [driverId, service, from, ahead]);

  // The whole trip, once it starts and once for each set of stops.
  const whole = status === 'in_progress' && pickupKey && dropoffKey ? joined(pickupKey, pointsKey(stops), dropoffKey) : '';
  useEffect(() => {
    if (!whole) return;
    let wanted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      const r = await routeThrough(pointsOf(whole), service).catch(() => null);
      if (!wanted) return;
      if (r) setPlanned({ way: whole, distanceM: r.distance_m });
      else timer = setTimeout(ask, MEASURE_MS);
    };
    void ask();
    return () => { wanted = false; clearTimeout(timer); };
  }, [driverId, service, whole]);

  // Nothing of another way: the minutes to the pickup say nothing of the destination, nor the ones
  // without a stop just added.
  const left = measured && measured.way === ahead && !stale ? measured : null;
  const percent = left && planned && planned.way === whole && planned.distanceM > 0
    ? Math.round(Math.max(0, 1 - left.distanceM / planned.distanceM) * 100) : null;
  return { left, percent };
}
