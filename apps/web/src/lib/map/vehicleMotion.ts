// ============================================================
// Where the ride's vehicle is between two GPS samples (TG-8).
//
// The page asks for the position every second or every three; drawn as they
// come, the vehicle jumps. It glides instead: along its route while it is on
// it, so it turns the corner and does not cut across the block, and straight
// when it is off it. Its nose follows the street, or the way it moved.
//
// No map and no clock of its own: the caller says what time it is.
// ============================================================

import { bearingBetween, haversineDistance, type GeoPoint } from '@tricigo/utils';
import { bearingOnPath, ON_ROUTE_M, placeOnPath, pointOnPath, type RoutePath } from './path';

/** A glide lasts as long as the last sample took to come, within these. */
const GLIDE_MIN_MS = 800;
const GLIDE_MAX_MS = 3000;
/** Further than this, it is another place and not a movement. */
const JUMP_M = 500;
/** Back along the route by less than this is GPS noise: the vehicle waits. */
const HOLD_M = 15;
/** A parked phone reports any heading: it counts once the vehicle has moved this. */
const TURN_AFTER_M = 12;
/** Time constant of a turn. */
const TURN_MS = 160;

interface Spot {
  point: GeoPoint;
  /** Metres along the route, when it is on it. */
  alongM: number | null;
}

export interface VehicleAt extends Spot {
  /** Degrees from north. */
  heading: number;
  /** There is more to come without a new sample: ask again on the next frame. */
  moving: boolean;
}

export interface VehicleMotion {
  /** A new sample. `heading` is the phone's, when it has one. */
  moveTo: (position: GeoPoint, heading: number | null | undefined, now: number) => void;
  /** The route it drives along now, or none. */
  followRoute: (path: RoutePath | null, now: number) => void;
  at: (now: number) => VehicleAt | null;
}

const between = (a: number, b: number, part: number) => a + (b - a) * part;

/** The short way round: from 350° to 10° it turns 20°, not 340°. */
export function turnBetween(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180;
}

/** @param still No glides: the person asked for reduced motion. */
export function createVehicleMotion(still: () => boolean = () => false): VehicleMotion {
  let path: RoutePath | null = null;
  let sample: { position: GeoPoint; at: number } | null = null;
  /** The last sample along the route, for a route that uses a street twice. */
  let sampleAlongM: number | null = null;
  let glide: { from: Spot; to: Spot; at: number; lasts: number } | null = null;
  /** The way it goes off the route, and where it was when that was known. */
  let course: number | null = null;
  let courseFrom: GeoPoint | null = null;
  let shown: { heading: number; at: number } | null = null;

  /** Nobody asks where it is while it waits: its next turn starts now, not back then. */
  const wakeUp = (now: number) => {
    if (shown) shown.at = now;
  };

  const spotOf = (position: GeoPoint): Spot => {
    if (!path) return { point: position, alongM: null };
    const { alongM, offM } = placeOnPath(path, position, sampleAlongM);
    if (offM > ON_ROUTE_M) return { point: position, alongM: null };
    sampleAlongM = alongM;
    return { point: pointOnPath(path, alongM), alongM };
  };

  const spotAt = (now: number): { spot: Spot; arrived: boolean } | null => {
    if (!glide) return null;
    const { from, to } = glide;
    const part = glide.lasts > 0 ? Math.min(1, Math.max(0, (now - glide.at) / glide.lasts)) : 1;
    if (part === 1) return { spot: to, arrived: true };
    if (path && from.alongM != null && to.alongM != null) {
      const alongM = between(from.alongM, to.alongM, part);
      return { spot: { point: pointOnPath(path, alongM), alongM }, arrived: false };
    }
    return {
      spot: {
        point: {
          latitude: between(from.point.latitude, to.point.latitude, part),
          longitude: between(from.point.longitude, to.point.longitude, part),
        },
        alongM: null,
      },
      arrived: false,
    };
  };

  return {
    moveTo(position, heading, now) {
      wakeUp(now);
      const usable = typeof heading === 'number' && heading >= 0 && heading <= 360;
      const movedM = courseFrom ? haversineDistance(courseFrom, position) : null;
      if (movedM == null) {
        course = usable ? heading : null;
        courseFrom = position;
      } else if (movedM >= TURN_AFTER_M) {
        // Many phones answer 0 for "I do not know": only the movement can say north.
        course = usable && heading !== 0 ? heading : bearingBetween(courseFrom!, position);
        courseFrom = position;
      }

      const here = spotAt(now)?.spot;
      let to = spotOf(position);
      if (here?.alongM != null && to.alongM != null && to.alongM < here.alongM && here.alongM - to.alongM < HOLD_M) {
        to = here;
      }
      const jump = !here || haversineDistance(here.point, to.point) > JUMP_M;
      const sinceLast = sample ? now - sample.at : 0;
      glide = {
        from: here ?? to,
        to,
        at: now,
        lasts: jump || still() ? 0 : Math.min(GLIDE_MAX_MS, Math.max(GLIDE_MIN_MS, sinceLast)),
      };
      sample = { position, at: now };
    },

    followRoute(next, now) {
      const here = spotAt(now)?.spot;
      const left = glide ? Math.max(0, glide.at + glide.lasts - now) : 0;
      path = next;
      sampleAlongM = null;
      wakeUp(now);
      if (!here || !sample) return;
      const from = spotOf(here.point);
      const to = spotOf(sample.position);
      // Onto the street of the new route in one short move, never in a jump.
      glide = {
        from: from.alongM != null && haversineDistance(from.point, here.point) < 1 ? from : { point: here.point, alongM: null },
        to,
        at: now,
        lasts: still() ? 0 : Math.max(left, GLIDE_MIN_MS / 2),
      };
    },

    at(now) {
      const found = spotAt(now);
      if (!found) return null;
      const { spot, arrived } = found;
      const wanted = path && spot.alongM != null ? bearingOnPath(path, spot.alongM) : course ?? shown?.heading ?? 0;
      let heading = wanted;
      let turned = true;
      if (shown && !still()) {
        const left = turnBetween(shown.heading, wanted);
        if (Math.abs(left) > 0.5) {
          heading = shown.heading + left * (1 - Math.exp(-Math.max(0, now - shown.at) / TURN_MS));
          turned = false;
        }
      }
      shown = { heading, at: now };
      return { ...spot, heading: ((heading % 360) + 360) % 360, moving: !arrived || !turned };
    },
  };
}
