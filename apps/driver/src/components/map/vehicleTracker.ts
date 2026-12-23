// ============================================================
// The driver's vehicle on the map, moving (TG-8).
//
// Each GPS fix starts a glide to the place `nextVehicle` puts the vehicle. The frames go to
// whoever draws them (the vehicle and the route) through a small store, not through the map's
// state: gliding used to re-render the whole map, 60 times a second, for the whole ride.
// ============================================================

import { useEffect, useState, useSyncExternalStore } from 'react';
import type { GeoPoint } from '@tricigo/utils';
import type { MeasuredRoute } from './routeGeometry';
import {
  DOUBT_MS,
  jumps,
  nextVehicle,
  settleDoubt,
  vehicleBack,
  vehicleFrame,
  type Vehicle,
  type VehicleFix,
  type VehicleFrame,
} from './vehicleOnRoute';

/** A glide lasts as long as the last wait for a fix, within these limits. */
const GLIDE_MS = { shortest: 300, longest: 1000 };
/** About 30 frames a second: at city speed the vehicle moves half a point in one. */
const FRAME_MS = 32;

export interface TrackedVehicle {
  /** Where the last glide ends. The camera goes there in the same time. Null without a position. */
  vehicle: Vehicle | null;
  /** 0 when it appeared in its place. */
  glideMs: number;
  /** The last one there was, also while there is no position. */
  last: Vehicle | null;
}

export interface VehicleTracker {
  update: (location: GeoPoint | null, heading: number | null, route: MeasuredRoute | null) => void;
  stop: () => void;
  frame: () => VehicleFrame | null;
  /** Metres of a route already driven, also of one that was replaced a moment ago. */
  drivenM: (route: MeasuredRoute) => number;
  subscribe: (notify: () => void) => () => void;
}

export function createVehicleTracker(onVehicle: (tracked: TrackedVehicle) => void): VehicleTracker {
  let vehicle: Vehicle | null = null;
  let last: Vehicle | null = null;
  let fix: VehicleFix | null = null;
  let frame: VehicleFrame | null = null;
  let nextFrame = 0;
  let doubtTimer: ReturnType<typeof setTimeout> | undefined;
  const driven = new WeakMap<MeasuredRoute, number>();
  const listeners = new Set<() => void>();

  const show = (next: VehicleFrame | null) => {
    frame = next;
    if (next?.route) driven.set(next.route, next.drivenM);
    listeners.forEach((notify) => notify());
  };

  const glideTo = (to: Vehicle, durationMs: number) => {
    const from = frame;
    const startedAt = Date.now();
    let shownAt = -Infinity;
    const step = () => {
      const now = Date.now();
      const passed = now - startedAt;
      // A phone clock set back in the middle of a glide ends it.
      const t = from && durationMs > 0 && passed >= 0 ? passed / durationMs : 1;
      if (t >= 1 || now - shownAt >= FRAME_MS) {
        shownAt = now;
        show(vehicleFrame(from, to, t));
      }
      nextFrame = t < 1 ? requestAnimationFrame(step) : 0;
    };
    cancelAnimationFrame(nextFrame);
    step();
  };

  const go = (next: Vehicle, durationMs: number) => {
    const before = vehicle;
    const from = frame ?? (last && vehicleFrame(null, last, 1));
    const glideMs = last && from && jumps(from, next, next.fix.at - last.fix.at) ? 0 : durationMs;
    vehicle = next;
    last = next;
    if (next.doubt !== before?.doubt) {
      clearTimeout(doubtTimer);
      if (next.doubt) doubtTimer = setTimeout(() => vehicle && go(settleDoubt(vehicle), GLIDE_MS.longest), DOUBT_MS);
    }
    const still =
      before !== null &&
      before.coordinate.latitude === next.coordinate.latitude &&
      before.coordinate.longitude === next.coordinate.longitude &&
      before.heading === next.heading &&
      before.route === next.route;
    if (still) return;
    onVehicle({ vehicle: next, glideMs, last });
    glideTo(next, glideMs);
  };

  return {
    update(location, heading, route) {
      if (!location) {
        clearTimeout(doubtTimer);
        cancelAnimationFrame(nextFrame);
        vehicle = null;
        fix = null;
        if (frame) show(null);
        onVehicle({ vehicle: null, glideMs: GLIDE_MS.longest, last });
        return;
      }
      const known = fix;
      if (!known || known.latitude !== location.latitude || known.longitude !== location.longitude || known.heading !== heading) {
        fix = { latitude: location.latitude, longitude: location.longitude, heading, at: Date.now() };
      }
      const waitedMs = known && fix ? fix.at - known.at : 0;
      const durationMs = waitedMs > 0 ? Math.min(GLIDE_MS.longest, Math.max(GLIDE_MS.shortest, waitedMs)) : GLIDE_MS.longest;
      go(!vehicle && last ? vehicleBack(last, fix!, route) : nextVehicle(vehicle, fix!, route), durationMs);
    },
    stop() {
      clearTimeout(doubtTimer);
      cancelAnimationFrame(nextFrame);
    },
    frame: () => frame,
    drivenM: (route) => driven.get(route) ?? 0,
    subscribe(notify) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
  };
}

/** Follows the driver's fixes over the route they drive. */
export function useVehicleTracker(location: GeoPoint | null, heading: number | null, route: MeasuredRoute | null) {
  const [tracked, setTracked] = useState<TrackedVehicle>({ vehicle: null, glideMs: GLIDE_MS.longest, last: null });
  const [tracker] = useState(() => createVehicleTracker(setTracked));
  const latitude = location?.latitude ?? null;
  const longitude = location?.longitude ?? null;
  useEffect(() => {
    tracker.update(latitude === null || longitude === null ? null : { latitude, longitude }, heading, route);
  }, [tracker, latitude, longitude, heading, route]);
  useEffect(() => () => tracker.stop(), [tracker]);
  return { ...tracked, tracker };
}

/** The frame to draw now. Only what reads it renders again as the vehicle glides. */
export function useVehicleFrame(tracker: VehicleTracker): VehicleFrame | null {
  return useSyncExternalStore(tracker.subscribe, tracker.frame, tracker.frame);
}
