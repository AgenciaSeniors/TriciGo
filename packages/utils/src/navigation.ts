/**
 * Pure turn-by-turn navigation helpers, extracted from the driver app's
 * `useInAppNavigation` hook so they can be unit-tested without React Native.
 *
 * Two responsibilities:
 *   1. Build the Spanish text-to-speech sentence for a maneuver
 *      (`buildSpokenInstruction` / `buildSpokenInstructionWithDistance`).
 *      Cuban market is Spanish-first, so the spoken text is hardcoded ES,
 *      decoupled from i18n (the on-screen label still uses i18n via
 *      `getManeuverLabel` in the hook).
 *   2. Project each maneuver onto the route polyline to know its
 *      distance-along-route (`computeManeuverAlongDistances`), so step
 *      tracking uses arc-length instead of straight-line distance to a
 *      point — which mis-fires on Cuba's dense parallel-street grid.
 */
import { haversineDistance, projectPointOnPolylineWithin, type NavigationStep, type GeoPoint } from './geo';
import type { TripLeg } from './tripLeg';

/**
 * Spoken welcome + safety reminder played once at trip start (status →
 * in_progress), before the first navigation instruction. Vehicle-agnostic
 * ("toma las precauciones necesarias") so it fits triciclo / moto / auto
 * without asserting a seatbelt the vehicle may not have. Hardcoded ES to match
 * the rest of the driver voice guidance (Cuban market is Spanish-first).
 */
export const TRIP_INTRO_ES =
  'Estás viajando con TriciGo. Por tu seguridad, toma las precauciones necesarias y disfruta tu viaje.';

/** Uppercase the first character of a phrase. */
function capitalize(s: string): string {
  return s.length > 0 ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** 'izquierda' / 'derecha' from an OSRM/Mapbox modifier, or null if none. */
function sideOf(modifier: string): 'izquierda' | 'derecha' | null {
  if (modifier.includes('left')) return 'izquierda';
  if (modifier.includes('right')) return 'derecha';
  return null;
}

/**
 * Plain turn phrase from a modifier ("gira a la derecha", "continúa recto"),
 * lowercase and without street. Returns null for an unknown/blank modifier so
 * the caller can avoid falsely asserting "continúa recto" on a real turn.
 */
function directionCore(modifier: string): string | null {
  switch (modifier) {
    case 'left': return 'gira a la izquierda';
    case 'sharp left': return 'gira cerrado a la izquierda';
    case 'slight left': return 'gira ligeramente a la izquierda';
    case 'right': return 'gira a la derecha';
    case 'sharp right': return 'gira cerrado a la derecha';
    case 'slight right': return 'gira ligeramente a la derecha';
    case 'uturn': return 'haz un giro en U';
    case 'straight': return 'continúa recto';
    default: return null;
  }
}

/**
 * Core maneuver phrase (lowercase, no leading capital, no distance prefix),
 * branching on `maneuver_type` FIRST so roundabouts/forks/merges/ramps read
 * correctly instead of collapsing to a plain turn. `arrive`/`depart` are
 * handled by the public builders, not here.
 */
function describeManeuver(step: NavigationStep): string {
  const { maneuver_type: type, maneuver_modifier: mod, name } = step;
  const street = name?.trim();
  const onStreet = street ? ` por ${street}` : '';
  const side = sideOf(mod);

  switch (type) {
    case 'roundabout':
    case 'rotary': {
      if (step.maneuver_exit != null && step.maneuver_exit > 0) {
        return street
          ? `en la rotonda, toma la salida ${step.maneuver_exit} hacia ${street}`
          : `en la rotonda, toma la salida ${step.maneuver_exit}`;
      }
      return side ? `en la rotonda, gira a la ${side}${onStreet}` : `en la rotonda, continúa${onStreet}`;
    }
    case 'fork':
      return side ? `mantente a la ${side}${onStreet}` : `continúa${onStreet}`;
    case 'merge':
      return side ? `incorpórate a la ${side}${onStreet}` : `incorpórate${onStreet}`;
    case 'end of road':
      return side ? `al final de la calle, gira a la ${side}${onStreet}` : `continúa${onStreet}`;
    case 'on ramp':
    case 'off ramp':
      return side ? `toma la salida a la ${side}${onStreet}` : `toma la salida${onStreet}`;
    case 'new name':
    case 'notification':
      // Road just changed name — no action, keep going.
      return `continúa${onStreet}`;
    default: {
      const core = directionCore(mod);
      if (core) return `${core}${onStreet}`;
      // Unknown/blank modifier on a real turn: DON'T assert "continúa recto".
      return street ? `continúa por ${street}` : 'continúa';
    }
  }
}

/**
 * Where an `arrive` step ends, for the voice: a passenger stop, the pickup or the
 * destination. `leg` is the navigation's leg; without it the end is the destination.
 */
function arrivalPlace(step: NavigationStep, leg?: TripLeg | null): string {
  if (step.waypoint_index != null) return `a la Parada ${step.waypoint_index + 1}`;
  return leg === 'pickup' ? 'al punto de recogida' : 'al destino';
}

/**
 * Plain-Spanish sentence for text-to-speech from a NavigationStep. Used for
 * the depart announce, the 50 m imminent announce, and the route's end.
 *
 * An `arrive` is spoken before the driver taps «Llegué», so it says the arrival is
 * coming («Estás llegando…»), never that it happened (TG-78): «Llegaste…» is for
 * the screen once the server confirmed the step.
 */
export function buildSpokenInstruction(step: NavigationStep, leg?: TripLeg | null): string {
  const { maneuver_type: type, name } = step;
  const street = name?.trim();

  if (type === 'arrive') {
    return `Estás llegando ${arrivalPlace(step, leg)}`;
  }
  if (type === 'depart') {
    return street ? `Dirígete por ${street}` : 'Inicia el recorrido';
  }
  return capitalize(describeManeuver(step));
}

/**
 * Distance-prefixed variant ("En 200 metros, gira a la derecha por Calle X").
 * Used for the 200 m pre-announce.
 */
export function buildSpokenInstructionWithDistance(
  step: NavigationStep,
  distance_m: number,
  leg?: TripLeg | null,
): string {
  const { maneuver_type: type } = step;
  const distText = `En ${distance_m} metros`;

  if (type === 'arrive') {
    return `${distText} llegarás ${arrivalPlace(step, leg)}`;
  }
  return `${distText}, ${describeManeuver(step)}`;
}

/**
 * For each navigation step, project its `maneuver_location` onto the route
 * polyline and return the distance-along-route (arc-length, meters) of that
 * maneuver. Enforces a monotonic non-decreasing result: maneuvers are in
 * route order, so a later maneuver can never be "before" an earlier one —
 * this defends against a self-crossing route projecting a point onto the
 * wrong segment.
 *
 * @param routeCoordinates full route geometry as [lat, lng] pairs
 * @param steps navigation steps (in order)
 * @returns arc-length in meters for each step's maneuver
 */
export function computeManeuverAlongDistances(
  routeCoordinates: [number, number][],
  steps: NavigationStep[],
): number[] {
  if (routeCoordinates.length < 2) return steps.map(() => 0);
  const polyline: GeoPoint[] = routeCoordinates.map(([lat, lng]) => ({ latitude: lat, longitude: lng }));

  let prev = 0;
  return steps.map((step, i) => {
    const m = step.maneuver_location;
    if (!m || !Number.isFinite(m[0]) || !Number.isFinite(m[1])) {
      return prev; // unknown point → keep previous (don't jump the tracker)
    }
    const point: GeoPoint = { latitude: m[0], longitude: m[1] };
    // TG-78: a route can pass the same point twice, and two maneuvers in a row can share
    // it (leave a corner, go round and come back to it). The maneuver is where the steps
    // put it: after the previous one by the previous step's length. Looked for around
    // there first; if the steps' lengths do not match the line, ahead of the previous
    // maneuver, where the first pass wins.
    let along: number | null = null;
    // A step of 0 m counts: a stop's arrival, and the departure right after it.
    const stepM = i > 0 ? steps[i - 1]!.distance_m : Number.NaN;
    if (stepM >= 0) {
      const slackM = Math.max(MANEUVER_STEP_SLACK_MIN_M, stepM * MANEUVER_STEP_SLACK_RATIO);
      const near = projectPointOnPolylineWithin(point, polyline, {
        fromM: prev + Math.max(0, stepM - slackM),
        toM: prev + stepM + slackM,
      });
      if (haversineDistance(point, near.projectedPoint) <= MANEUVER_ON_LINE_M) along = near.distanceAlongRouteM;
    }
    if (along == null) along = projectPointOnPolylineWithin(point, polyline, { fromM: prev }).distanceAlongRouteM;
    prev = Math.max(prev, along);
    return prev;
  });
}

/**
 * How far from where the steps put a maneuver it is still looked for: a share of the
 * previous step's length, never less than a minimum. A second pass over the same point is
 * at least one step's length away.
 */
const MANEUVER_STEP_SLACK_RATIO = 0.4;
const MANEUVER_STEP_SLACK_MIN_M = 20;
/** A maneuver point further than this from the line is not on that part of it. */
const MANEUVER_ON_LINE_M = 10;
