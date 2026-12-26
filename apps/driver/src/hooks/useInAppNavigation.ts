import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import * as Speech from 'expo-speech';
import { fetchVehicleNavigationRoute } from '@tricigo/api';
import {
  haversineDistance,
  projectPointOnPolylineWithin,
  computeManeuverAlongDistances,
  buildSpokenInstruction,
  buildSpokenInstructionWithDistance,
  measureLegAlongRoute,
  TRIP_INTRO_ES,
  type NavigationStep,
  type NavigationRouteResult,
  type GeoPoint,
  type RouteLegMeasure,
  type RouteWindow,
  type TripLeg,
} from '@tricigo/utils';
import type { VehicleRouteNotice } from '@tricigo/types';

/**
 * BUG-278: voice-timing constants for two-tier turn-by-turn announcements.
 *
 *   PRE_ANNOUNCE_DISTANCE_M (200 m) — say "In 200 metros, gira a la
 *     derecha por Calle X". Only fires if the *current* step is at least
 *     this long; otherwise the previous turn just happened and announcing
 *     a new one would overlap. (User's "siempre cuando no haya otra
 *     intersección" rule.)
 *
 *   IMMINENT_ANNOUNCE_DISTANCE_M (50 m) — say "Gira a la derecha". Final
 *     confirmation right before the maneuver, always fires regardless of
 *     pre-announce state.
 *
 *   STEP_ADVANCE_THRESHOLD_M (20 m) — mark the step as completed and
 *     advance currentStepIndex. No voice fires here; voice was handled
 *     by the imminent announce a few seconds earlier. Lower than the
 *     previous 30 m to ensure the imminent announce fully plays before
 *     the next step's pre-announce starts.
 */
const PRE_ANNOUNCE_DISTANCE_M = 200;
const IMMINENT_ANNOUNCE_DISTANCE_M = 50;
const STEP_ADVANCE_THRESHOLD_M = 20;

/**
 * TG-78: how far past the end of the next step the driver is still looked for on the
 * route. Covers passing two short steps between two GPS fixes; a later pass over the same
 * place (a loop that crosses itself) is further on than that.
 */
const WINDOW_PAST_NEXT_STEP_M = 50;

/**
 * TG-78: how far behind the furthest the driver got on the route a GPS fix is still
 * looked for (GPS noise along the street, a driver who reverses a few metres). Further
 * back, the route behind is out of reach: on a street the route goes up and back within
 * one step (a turnaround with no maneuver), the way out is as close as the way back.
 */
const ROUTE_BACKTRACK_M = 30;

/**
 * Re-route when driver deviates more than this distance from route.
 * BUG-298: lowered from 50 to 35m. Cuban urban driving has many parallel
 * streets 30-40m apart; the previous 50m threshold missed real deviations
 * onto a parallel street. Aligned with the client `DEVIATION_M = 35`.
 */
const REROUTE_THRESHOLD_M = 35;
/**
 * Minimum interval between re-route attempts.
 * BUG-298: lowered from 10_000 to 4_000ms. Previous value gave ~19s worst
 * case (1s detect + 10s cooldown + 8s fetch) between a deviation and a new
 * route being visible — too slow when the driver has already turned. Now
 * ~8s worst case, aligned with the client `MIN_INTERVAL_MS`.
 */
const REROUTE_COOLDOWN_MS = 4_000;
/**
 * TG-89: how long until the way round is asked for again when it did not come. One lost request must
 * not leave a tricycle guided into the tunnel, and a route that does not exist is not asked for
 * at every fix.
 */
const WAY_ROUND_RETRY_MS = 30_000;
const NO_STEPS: NavigationStep[] = [];
const mayGuide = (route: NavigationRouteResult | null) => route?.vehicle_route?.status !== 'unavoidable';

/** What the route is for. Another leg, another stop or another vehicle is another key, and another route. */
interface NavGoal {
  destination: GeoPoint;
  leg: TripLeg | null;
  stops: GeoPoint[];
  service: string | null | undefined;
  key: string;
  /** Its route has to be asked for as soon as there is a position to ask from. */
  due: boolean;
}

/**
 * The navigation, in one record (Codex on #2076, sixth round). "Loading", "recalculating" and "stale"
 * were marks of their own that each path kept in step by hand, and every round found one left behind.
 * Now they are read from here: a request on its way, or a route, counts only while it is of the goal.
 */
interface NavRecord {
  goal: NavGoal | null;
  /** The only request on its way. Its answer counts while this is still the record it left. */
  flight: { id: number; key: string } | null;
  /** The last route that came, and the goal it was asked for; null once that goal changed. */
  guide: { route: NavigationRouteResult; key: string | null } | null;
}
const NOWHERE: NavRecord = { goal: null, flight: null, guide: null };

const pointKey = (p: GeoPoint) => `${p.latitude},${p.longitude}`;
const newGoal = (g: Omit<NavGoal, 'key' | 'due'>): NavGoal => ({
  ...g,
  key: JSON.stringify([g.leg, pointKey(g.destination), g.stops.map(pointKey), g.service ?? null]),
  due: true,
});
/** The route that may be followed now: none while the one on screen is of another goal. */
const routeInForce = ({ goal, guide }: NavRecord) => (goal && guide?.key === goal.key ? guide.route : null);

export interface InAppNavState {
  /** Whether navigation is active */
  isNavigating: boolean;
  /** All navigation steps; empty while the vehicle may not follow them (vehicleRoute 'unavoidable'). */
  steps: NavigationStep[];
  /** Index of the current step */
  currentStepIndex: number;
  /** Current step object */
  currentStep: NavigationStep | null;
  /** Next step object */
  nextStep: NavigationStep | null;
  /** The point this navigation goes to; null when not navigating. */
  destination: GeoPoint | null;
  /** Which leg of the ride that point ends (pickup or destination), when the caller said so. */
  leg: TripLeg | null;
  /**
   * What is left along the route from the driver's projection onto it, up to the point it
   * goes to, live with every GPS fix (TG-78). Null without a route or a position.
   */
  progress: RouteLegMeasure | null;
  /** Remaining distance to destination in meters (progress, or 0 without one) */
  remainingDistance_m: number;
  /** Remaining duration in seconds (progress, or 0 without one) */
  remainingDuration_s: number;
  /**
   * Along the route to the next maneuver, meters; on the last step, to the end. Null
   * without progress.
   */
  nextManeuverDistance_m: number | null;
  /** Full route coordinates for map rendering */
  routeCoordinates: [number, number][];
  /** The route is still the one of the stops, or the vehicle, of before: it guides nothing until the new one comes. */
  isStale: boolean;
  /** Set when the ride's vehicle may not use all of the car's route (TG-89). */
  vehicleRoute: VehicleRouteNotice | null;
  /** Whether route is loading */
  isLoading: boolean;
  /**
   * Where the route being loaded goes and the leg it guides; null when none is. The trip
   * screen drops it when the ride moves on to another leg before it answers (TG-78).
   */
  requested: { destination: GeoPoint; leg: TripLeg | null } | null;
  /** Whether re-routing is in progress */
  isRerouting: boolean;
}

export interface UseInAppNavigationReturn extends InAppNavState {
  /**
   * Start navigating to a destination, optionally through pending stops.
   * Pass `{ intro: true }` (trip start) to play the welcome message first, and
   * `leg` so the arrival is spoken and labeled by the point it ends at.
   */
  startNavigation: (
    destination: GeoPoint,
    waypoints?: GeoPoint[],
    options?: { intro?: boolean; leg?: TripLeg | null },
  ) => Promise<void>;
  /** Re-thread the active route through a new set of pending stops (no restart) */
  updateNavWaypoints: (waypoints: GeoPoint[]) => Promise<void>;
  /** Stop navigation */
  stopNavigation: () => void;
}

/**
 * Hook for in-app turn-by-turn navigation.
 * Tracks driver's position against OSRM route steps and auto-advances.
 *
 * @param driverLocation Current driver GPS location.
 * @param voiceEnabled Whether to speak each step transition (defaults to true).
 * @param service The ride's service: its vehicle may not use all of the car's route (TG-89).
 */
export function useInAppNavigation(
  driverLocation: GeoPoint | null,
  voiceEnabled: boolean = true,
  service?: string | null,
): UseInAppNavigationReturn {
  const [nav, setNav] = useState<NavRecord>(NOWHERE);
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const { goal, guide } = nav;
  const route = guide?.route ?? null;
  const isNavigating = guide !== null;
  const isStale = isNavigating && routeInForce(nav) === null;
  // The point and the leg of the RUNNING navigation, so the trip screen can tell which leg
  // the banner is guiding (TG-78). Before its first route they are in `requested`.
  const destination = isNavigating ? goal?.destination ?? null : null;
  const leg = isNavigating ? goal?.leg ?? null : null;
  /**
   * The furthest the driver got along this route. The furthest, not the last: measured from
   * the last one, the backtrack went back down the way out fix by fix after a turnaround
   * (TG-78 dispatch review). A ref: it only says where to look for the next fix, and as
   * state it drew the trip screen three times per fix.
   */
  const reachedRef = useRef<{ route: NavigationRouteResult; alongM: number } | null>(null);
  /** The record as it is now, for what answers later. `change` keeps both the same. */
  const navRef = useRef(nav);
  const requestIdRef = useRef(0);
  const positionRef = useRef(driverLocation);
  positionRef.current = driverLocation;
  const lastRerouteRef = useRef(0);
  /**
   * Play the trip-start welcome (TRIP_INTRO_ES) once, before the depart
   * instruction. Set only when navigation starts with { intro: true } (the
   * in_progress trip start), cleared after the first depart. Deliberately NOT
   * cleared by resetAnnouncements() so a mid-trip reroute doesn't replay it.
   */
  const introPendingRef = useRef<boolean>(false);
  /**
   * BUG-278: separate refs for the three announce phases per step so
   * each fires once and only once.
   *   - departAnnouncedRef: did we say "Inicia el recorrido por X" yet?
   *   - preAnnouncedStepRef: which upcoming step (currentStepIndex+1)
   *       did we already pre-announce (200m before)?
   *   - imminentAnnouncedStepRef: which upcoming step did we already
   *       imminent-announce (50m before)?
   */
  const departAnnouncedRef = useRef<boolean>(false);
  const preAnnouncedStepRef = useRef<number>(-1);
  const imminentAnnouncedStepRef = useRef<number>(-1);
  /**
   * Clear all per-step announce latches. Called on stop AND on every route
   * replacement (reroute / waypoint re-thread) so the voice re-announces the
   * depart + upcoming turns of the NEW route — otherwise the route recalculates
   * but the voice stays silent/stale on the old plan.
   */
  const resetAnnouncements = useCallback(() => {
    departAnnouncedRef.current = false;
    preAnnouncedStepRef.current = -1;
    imminentAnnouncedStepRef.current = -1;
  }, []);
  /** Keep voiceEnabled fresh without re-running the step-advance effect. */
  const voiceEnabledRef = useRef(voiceEnabled);
  /**
   * Bumped when the navigation stops and when the route to follow changes. Speech waits behind
   * Speech.stop(); what was queued for a navigation that has ended since is dropped.
   * A pickup route that answered late and was stopped at once (the ride had moved
   * on) used to say its first instruction during the ride (TG-78 dispatch review).
   */
  const speechEpochRef = useRef(0);
  /**
   * The only way the record changes. When the route to follow is another one, or there is none any
   * more, what was queued for the one before is dropped, so no maneuver of it is said over the new one,
   * and with nothing this vehicle may follow the voice goes quiet at once (Codex on #2076). The end of
   * the navigation (no goal) leaves what it is saying alone: see `clearNavigation`.
   */
  const change = useCallback((next: NavRecord) => {
    const before = navRef.current;
    navRef.current = next;
    setNav(next);
    const follow = routeInForce(next);
    if (!next.goal || follow === routeInForce(before)) return;
    speechEpochRef.current += 1;
    if (!follow || !mayGuide(follow)) Speech.stop().catch(() => {});
    if (follow) {
      setCurrentStepIndex(0);
      resetAnnouncements();
    }
  }, [resetAnnouncements]);
  /**
   * The one rule before a route is said, advanced or ended: it is still the one to follow. An effect
   * works with the route of its render, and the vehicle or a stop can change in that same render: the
   * record already knows (Codex on #2076, seventh round).
   */
  const isInForce = useCallback(
    (candidate: NavigationRouteResult | null) => candidate !== null && routeInForce(navRef.current) === candidate,
    [],
  );
  /** Says `text` once the current utterance stops, if its navigation is still the current one. */
  const speakAfterStop = useCallback((text: string) => {
    const epoch = speechEpochRef.current;
    Speech.stop()
      .catch(() => {})
      .finally(() => {
        if (epoch !== speechEpochRef.current || !voiceEnabledRef.current) return;
        Speech.speak(text, { language: 'es-ES', rate: 1.0, pitch: 1.0 });
      });
  }, []);
  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
    // If the driver toggles voice off mid-route, stop any in-flight utterance.
    if (!voiceEnabled) {
      Speech.stop().catch(() => {});
    }
  }, [voiceEnabled]);

  // TG-89: a route through a stretch this vehicle may not use is followed for what is left of the
  // trip, but none of its maneuvers is said or shown: they lead there. One of the stops, or the
  // vehicle, of before does not guide either, nor measures, nor ends the navigation.
  const guides = isNavigating && mayGuide(route) && !isStale;
  const steps = route?.steps ?? [];
  const currentStep = steps[currentStepIndex] ?? null;
  const nextStep = steps[currentStepIndex + 1] ?? null;

  const routeCoordinates = route?.coordinates ?? [];

  /**
   * Distance-along-route (arc-length, meters) of each step's maneuver, projected
   * onto the route polyline. Step tracking uses THIS instead of straight-line
   * distance to a maneuver point — on Cuba's dense parallel-street grid a driver
   * one block over can be <50 m (straight) from a turn they're not approaching.
   * Recomputed only when the route changes.
   */
  const maneuverAlongM = useMemo(
    () => computeManeuverAlongDistances(route?.coordinates ?? [], route?.steps ?? []),
    [route],
  );

  /**
   * Where on the route the driver can be: from the current step's maneuver (less the
   * advance threshold, which lets a step start up to that much before its maneuver), and
   * not more than a little behind the furthest they got, to a little past the end of the
   * next step; first of all around the furthest they got. The projection looks only there, so a route that passes a place
   * twice (out to a stop and back the same way, a loop that crosses itself, a turnaround
   * within one step) is followed on the pass the driver is on (TG-78 cross-review). A fix
   * that is not near the window (the app was in the background) is looked for further on
   * before it counts as off the route. Step tracking and what is left both use it.
   */
  // A new route starts at the driver.
  const reachedM = reachedRef.current && reachedRef.current.route === route ? reachedRef.current.alongM : 0;
  const fromAlongM = Math.max(
    0,
    (maneuverAlongM[currentStepIndex] ?? 0) - STEP_ADVANCE_THRESHOLD_M,
    reachedM - ROUTE_BACKTRACK_M,
  );
  const nextStepEndM = maneuverAlongM[currentStepIndex + 2];
  const routeWindow = useMemo<RouteWindow>(
    () => ({
      fromM: fromAlongM,
      toM: nextStepEndM != null ? nextStepEndM + WINDOW_PAST_NEXT_STEP_M : undefined,
      nearM: REROUTE_THRESHOLD_M,
      lastM: reachedM,
    }),
    [fromAlongM, nextStepEndM, reachedM],
  );

  // TG-78: what is left is measured from the driver's projection on the route, with
  // every GPS fix. It used to be the sum of the steps from the current one on, which
  // did not move while driving a step and kept the whole first step («24 m · 0 min»).
  const driverLat = driverLocation?.latitude;
  const driverLng = driverLocation?.longitude;
  const progress = useMemo<RouteLegMeasure | null>(() => {
    if (!route || isStale || driverLat == null || driverLng == null) return null;
    return measureLegAlongRoute(
      { latitude: driverLat, longitude: driverLng },
      route.coordinates,
      route.duration_s,
      routeWindow,
      // The pin, not only the end of the road (TG-403); its stops come first.
      destination,
      !goal?.stops.length,
    );
  }, [route, isStale, driverLat, driverLng, routeWindow, destination, goal]);
  const remainingDistance_m = progress?.distanceM ?? 0;
  const remainingDuration_s = progress?.durationS ?? 0;

  // To the next maneuver along the same projection; on the last step, to the end.
  const nextManeuverDistance_m = useMemo<number | null>(() => {
    if (!progress) return null;
    const targetIdx = currentStepIndex + 1;
    if (targetIdx >= steps.length) return progress.distanceM;
    const targetAlongM = maneuverAlongM[targetIdx];
    if (targetAlongM == null) return null;
    return Math.max(0, Math.round(targetAlongM - progress.alongM));
  }, [progress, currentStepIndex, steps.length, maneuverAlongM]);

  /**
   * Asks for the route of the goal: driver, pending stops, destination. One at a time; without a
   * position it stays due and goes out with the next one. `deviated`: the driver left the route.
   */
  const askRoute = useCallback(async (deviated = false): Promise<void> => {
    const { goal: aim, flight } = navRef.current;
    const from = positionRef.current;
    if (!aim || flight || !from) return;
    const mine = { id: ++requestIdRef.current, key: aim.key };
    change({ ...navRef.current, goal: { ...aim, due: false }, flight: mine });
    const found = await fetchVehicleNavigationRoute(
      [from, ...aim.stops, aim.destination].map((p) => ({ lat: p.latitude, lng: p.longitude })),
      aim.service,
    ).catch(() => null);
    const now = navRef.current;
    // Stopped, or for another leg, stop or vehicle since: nobody waits for this answer.
    if (now.flight?.id !== mine.id) return;
    const landed = { ...now, flight: null };
    const shown = routeInForce(now);
    if (!found?.steps.length) {
      // A navigation that never got its first route did not start.
      change(now.guide ? landed : NOWHERE);
      return;
    }
    if (shown && !mayGuide(found)) {
      // The way round is on screen and only the car's route came: the one the vehicle may
      // take stays, and it is asked again in a while.
      if (shown.vehicle_route?.status === 'avoided') {
        lastRerouteRef.current = Date.now() + WAY_ROUND_RETRY_MS - REROUTE_COOLDOWN_MS;
        change(landed);
        return;
      }
      // Asked for the way round, and it did not come: the same stretch, from here on.
      if (!deviated && !mayGuide(shown)) {
        change(landed);
        return;
      }
    }
    change({ ...landed, guide: { route: found, key: mine.key } });
  }, [change]);

  /** Another leg, stop or vehicle: the route and the request of before are of nobody now. */
  const aimAt = useCallback((next: Omit<NavGoal, 'key' | 'due'>): Promise<void> => {
    const { goal: before, guide: shown } = navRef.current;
    const aim = newGoal(next);
    if (before?.key === aim.key) return Promise.resolve();
    change({ goal: aim, flight: null, guide: shown && { ...shown, key: null } });
    return askRoute();
  }, [change, askRoute]);

  const startNavigation = useCallback(async (
    target: GeoPoint,
    waypoints: GeoPoint[] = [],
    options?: { intro?: boolean; leg?: TripLeg | null },
  ) => {
    if (!driverLocation || navRef.current.goal) return;
    // Queue the trip-start welcome for the depart announce (in_progress only).
    introPendingRef.current = options?.intro ?? false;
    await aimAt({ destination: target, leg: options?.leg ?? null, stops: waypoints, service });
  }, [driverLocation, service, aimAt]);

  /**
   * Re-thread the navigation through a new set of pending stops (the passenger added one, or
   * the driver departed one) WITHOUT restarting it, also while its first route is on its way.
   * No-op if the list is unchanged or nothing was started.
   */
  const updateNavWaypoints = useCallback(async (waypoints: GeoPoint[]) => {
    const now = navRef.current.goal;
    if (now) await aimAt({ ...now, stops: waypoints, service });
  }, [service, aimAt]);

  // Another vehicle, like another stop (TG-89). In the layout phase, so the record is the one of this
  // render before any effect that speaks, advances or ends: see `isInForce`.
  useLayoutEffect(() => {
    const now = navRef.current.goal;
    if (now) void aimAt({ ...now, service });
  }, [service, aimAt]);

  // Asked for without a position: as soon as there is one.
  const isDue = goal?.due === true && nav.flight === null && driverLocation !== null;
  useEffect(() => {
    if (isDue) void askRoute();
  }, [isDue, askRoute]);

  /**
   * Guiding along a stretch this vehicle may not use, because the way round did not come (TG-89):
   * ask again, each time after twice as long, until it does. A driver who follows the line never
   * leaves it, so nothing else would ask. The same for the route of new stops, or of another vehicle.
   */
  const goalKey = goal?.key;
  const lacksRoute = isNavigating && (isStale || !mayGuide(route));
  useEffect(() => {
    if (!lacksRoute) return;
    let timer: ReturnType<typeof setTimeout>;
    const askIn = (ms: number) => {
      timer = setTimeout(() => {
        const now = navRef.current;
        if (now.goal && !now.flight) {
          change({ ...now, goal: { ...now.goal, due: true } });
          void askRoute();
        }
        askIn(ms * 2);
      }, ms);
    };
    askIn(WAY_ROUND_RETRY_MS);
    return () => clearTimeout(timer);
  }, [lacksRoute, route, goalKey, change, askRoute]);

  /**
   * Ends the navigation; what it is saying is left alone. The end of the route uses it
   * directly: the phrase about the arrival may still be queued behind a Speech.stop(),
   * and a stop dropped it when the arrival announce and the end came with the same GPS
   * fix (TG-78 cross-review).
   */
  const clearNavigation = useCallback(() => {
    // Any route still on its way belongs to the navigation that ended.
    change(NOWHERE);
    setCurrentStepIndex(0);
    introPendingRef.current = false;
    resetAnnouncements();
  }, [change, resetAnnouncements]);

  const stopNavigation = useCallback(() => {
    // Any speech still queued belongs to the navigation being stopped, and what it is
    // saying is cut.
    speechEpochRef.current += 1;
    clearNavigation();
    Speech.stop().catch(() => {});
  }, [clearNavigation]);

  /**
   * BUG-278: Depart announcement on navigation start.
   * Fires once when the driver starts navigating (currentStepIndex=0).
   * The other transitions are handled inside the step-advance effect
   * below where we have access to the live distance to the next maneuver.
   */
  useEffect(() => {
    if (!isNavigating) {
      resetAnnouncements();
      return;
    }
    // Nothing is said while the vehicle may not follow the route, the welcome neither: it comes with the guide.
    if (!voiceEnabledRef.current || !guides || !isInForce(route)) return;
    if (departAnnouncedRef.current) return;
    const step = steps[0];
    if (!step) return;

    departAnnouncedRef.current = true;
    const departText = buildSpokenInstruction(step, leg);
    // Trip start (in_progress) plays a welcome BEFORE the first instruction;
    // pickup nav and reroutes don't. Fires once — clear the flag now.
    const playIntro = introPendingRef.current;
    introPendingRef.current = false;
    if (!playIntro && !departText) return;

    const epoch = speechEpochRef.current;
    const speakDepart = () => {
      if (epoch !== speechEpochRef.current) return;
      if (departText && voiceEnabledRef.current) {
        Speech.speak(departText, { language: 'es-ES', rate: 1.0, pitch: 1.0 });
      }
    };

    Speech.stop()
      .catch(() => {})
      .finally(() => {
        if (epoch !== speechEpochRef.current) return;
        if (playIntro) {
          // Welcome first; the depart instruction follows when it finishes.
          Speech.speak(TRIP_INTRO_ES, {
            language: 'es-ES',
            rate: 1.0,
            pitch: 1.0,
            onDone: speakDepart,
          });
        } else {
          speakDepart();
        }
      });
  }, [isNavigating, route, steps, guides, leg, resetAnnouncements, isInForce]);

  // Cleanup: stop TTS if the hook unmounts mid-utterance.
  useEffect(() => {
    return () => {
      Speech.stop().catch(() => {});
    };
  }, []);

  /**
   * BUG-278: distance-aware voice + step advance. Distances are measured
   * ALONG the route (arc-length via `projectPointOnPolylineWithin`, around the current
   * step: a place passed twice is followed on the right pass), not straight-
   * line to a maneuver point — the latter mis-fires on Cuba's dense parallel
   * streets (a driver one block over is <50 m straight from a turn they're
   * not approaching).
   *
   * Three triggers per step transition:
   *   1. PRE-ANNOUNCE at 200 m before the next maneuver:
   *      "En 200 metros, gira a la derecha por Calle X". Skipped if
   *      step[i].distance_m < PRE_ANNOUNCE_DISTANCE_M (the previous
   *      maneuver was less than 200 m back, so a pre-announce would
   *      stack on top of the previous imminent).
   *   2. IMMINENT at 50 m: "Gira a la derecha". Always fires.
   *   3. ADVANCE at 20 m: increment currentStepIndex silently once the
   *      driver has reached/passed the maneuver along the route.
   *
   * Announce + advance only fire while the driver is ON the route; if they
   * deviate, the reroute below rebuilds the plan (and resets the announce
   * latches so the voice follows the NEW route).
   */
  useEffect(() => {
    if (!isNavigating || !driverLocation || !route || steps.length === 0) return;

    const routeCoords = route.coordinates;
    if (!routeCoords || routeCoords.length < 2) return;

    // Project the driver onto the route ONCE: how far along it they are
    // (arc-length) and how far off it (perpendicular drift). Announce timing,
    // step advance, and the reroute decision below all derive from these.
    const routePolyline: GeoPoint[] = routeCoords.map(
      (pair: [number, number]) => ({ latitude: pair[0], longitude: pair[1] }),
    );
    const proj = projectPointOnPolylineWithin(driverLocation, routePolyline, routeWindow);
    const driverAlongM = proj.distanceAlongRouteM;
    const driftM = haversineDistance(driverLocation, proj.projectedPoint);
    const onRoute = driftM <= REROUTE_THRESHOLD_M;
    // The next fix is looked for from here on (less the backtrack). A fix off the route
    // does not move it.
    const reached = reachedRef.current;
    if (onRoute && (!reached || reached.route !== route || driverAlongM > reached.alongM)) {
      reachedRef.current = { route, alongM: driverAlongM };
    }

    const inForce = isInForce(route);
    // Mid-route: pre-announce + imminent + advance to next step.
    if (inForce && currentStepIndex < steps.length - 1) {
      const targetIdx = currentStepIndex + 1;
      const nextStep = steps[targetIdx];
      const targetAlongM = maneuverAlongM[targetIdx];
      if (nextStep && targetAlongM != null) {
        // Road distance to the next maneuver (along the route), not straight-line.
        const distToNext = Math.max(0, targetAlongM - driverAlongM);
        const currentStepLen = steps[currentStepIndex]?.distance_m ?? 0;

        // Pre-announce — only while on-route, and only if there's room before the turn
        if (
          voiceEnabledRef.current &&
          guides &&
          onRoute &&
          preAnnouncedStepRef.current !== targetIdx &&
          distToNext <= PRE_ANNOUNCE_DISTANCE_M &&
          distToNext > IMMINENT_ANNOUNCE_DISTANCE_M &&
          currentStepLen >= PRE_ANNOUNCE_DISTANCE_M
        ) {
          preAnnouncedStepRef.current = targetIdx;
          speakAfterStop(buildSpokenInstructionWithDistance(nextStep, Math.round(distToNext), leg));
        }

        // Imminent — fires at 50 m along the route
        if (
          voiceEnabledRef.current &&
          guides &&
          onRoute &&
          imminentAnnouncedStepRef.current !== targetIdx &&
          distToNext <= IMMINENT_ANNOUNCE_DISTANCE_M
        ) {
          imminentAnnouncedStepRef.current = targetIdx;
          speakAfterStop(buildSpokenInstruction(nextStep, leg));
        }

        // Advance once the driver has reached/passed the maneuver along the
        // route — but only while genuinely on-route; if they left the route,
        // don't advance, let the reroute below rebuild the plan.
        if (onRoute && driverAlongM >= targetAlongM - STEP_ADVANCE_THRESHOLD_M) {
          setCurrentStepIndex((prev) => prev + 1);
          return;
        }
      }
    }

    // Last step → arrival. Prefer along-route distance; fall back to straight-
    // line so arrival still fires if GPS drifts off-route near the destination.
    // Never on a route of before: its end is not the end while a stop is pending.
    if (inForce && currentStepIndex === steps.length - 1) {
      const lastStep = steps[steps.length - 1]!;
      const lastAlongM = maneuverAlongM[steps.length - 1] ?? 0;
      const alongToEnd = Math.max(0, lastAlongM - driverAlongM);
      const straightToEnd = haversineDistance(driverLocation, {
        latitude: lastStep.maneuver_location[0]!,
        longitude: lastStep.maneuver_location[1]!,
      });
      const reachedEnd = onRoute
        ? alongToEnd < STEP_ADVANCE_THRESHOLD_M
        : straightToEnd < STEP_ADVANCE_THRESHOLD_M;
      if (reachedEnd) {
        // TG-78: the driver has not tapped «Llegué» yet, so the end of the route says
        // the arrival is coming and names the leg's point («Llegaste a tu destino» also
        // played at the pickup). Built before the end clears the leg. If it was already
        // announced, that phrase is let finish (a stop would cut it, or drop it if it was
        // still queued); if not, it is the last thing this navigation says.
        const arrivalText =
          voiceEnabledRef.current && guides && imminentAnnouncedStepRef.current !== currentStepIndex
            ? buildSpokenInstruction(lastStep, leg)
            : '';
        clearNavigation();
        if (arrivalText) speakAfterStop(arrivalText);
        return;
      }
    }

    // Driver deviated from the route → reroute. driftM is the perpendicular
    // distance to the full route polyline (BUG-298). On success we replace the
    // route AND clear the announce latches so the voice follows the NEW route —
    // previously the route recalculated but the voice stayed silent/stale.
    const now = Date.now();
    if (
      driftM > REROUTE_THRESHOLD_M &&
      now - lastRerouteRef.current > REROUTE_COOLDOWN_MS &&
      !navRef.current.flight
    ) {
      lastRerouteRef.current = now;
      if (__DEV__) console.log('[useInAppNavigation] reroute', {
        off_m: Math.round(driftM),
        threshold_m: REROUTE_THRESHOLD_M,
      });
      void askRoute(true);
    }
  }, [driverLocation, isNavigating, route, steps, currentStepIndex, maneuverAlongM, routeWindow, guides, leg, clearNavigation, nav.flight, isInForce, askRoute, speakAfterStop]);

  return {
    isNavigating,
    steps: guides ? steps : NO_STEPS,
    currentStepIndex,
    currentStep: guides ? currentStep : null,
    nextStep: guides ? nextStep : null,
    destination,
    leg,
    progress,
    remainingDistance_m,
    remainingDuration_s,
    nextManeuverDistance_m: guides ? nextManeuverDistance_m : null,
    routeCoordinates,
    isStale,
    vehicleRoute: isStale ? null : route?.vehicle_route ?? null,
    isLoading: goal !== null && !isNavigating,
    requested: goal && !isNavigating ? { destination: goal.destination, leg: goal.leg } : null,
    isRerouting: isNavigating && nav.flight !== null,
    startNavigation,
    updateNavWaypoints,
    stopNavigation,
  };
}

/**
 * Convert OSRM maneuver type/modifier to Ionicons icon name.
 */
export function getManeuverIcon(type: string, modifier: string): string {
  if (type === 'arrive') return 'flag';
  if (type === 'depart') return 'navigate';

  switch (modifier) {
    case 'left':
    case 'sharp left':
    case 'slight left':
      return 'arrow-back';
    case 'right':
    case 'sharp right':
    case 'slight right':
      return 'arrow-forward';
    case 'uturn':
      return 'return-down-back';
    case 'straight':
    default:
      return 'arrow-up';
  }
}

/**
 * Get a human-readable label for a maneuver. Mirrors the spoken instruction
 * (`buildSpokenInstruction`) so the on-screen turn strip matches the voice:
 * branches on `type` (roundabout/fork/merge/ramp/end-of-road) before the
 * modifier switch, and never asserts "recto" on an unknown modifier.
 *
 * An `arrive` is shown while driving toward it (current step) or as «Luego:»,
 * before the driver taps «Llegué», so it names where the leg ends instead of
 * saying «Llegaste a tu destino» (TG-78): `arrival.leg` for the route's end,
 * `arrival.waypointIndex` for a passenger stop on the way.
 */
export function getManeuverLabel(
  type: string,
  modifier: string,
  streetName: string,
  t: (key: string, opts?: Record<string, unknown>) => string,
  exit?: number,
  arrival?: { leg?: TripLeg | null; waypointIndex?: number | null },
): string {
  const street = streetName?.trim() ?? '';
  const onto = street ? ` ${t('driver:nav.onto', { defaultValue: 'por' })} ${street}` : '';
  const side = modifier.includes('left')
    ? t('driver:nav.left', { defaultValue: 'izquierda' })
    : modifier.includes('right')
      ? t('driver:nav.right', { defaultValue: 'derecha' })
      : '';
  const keepGoing = t('driver:nav.continue_plain', { defaultValue: 'Continúa' });

  if (type === 'arrive') {
    if (arrival?.waypointIndex != null) {
      return t('driver:nav.arrive_stop', { n: arrival.waypointIndex + 1 });
    }
    return arrival?.leg === 'pickup'
      ? t('driver:nav.arrive_pickup', { defaultValue: 'Llegada al punto de recogida' })
      : t('driver:nav.arrive_dropoff', { defaultValue: 'Llegada al destino' });
  }
  if (type === 'depart') {
    return street
      ? t('driver:nav.depart_on', { street })
      : t('driver:nav.depart', { defaultValue: 'Inicia el recorrido' });
  }
  if (type === 'roundabout' || type === 'rotary') {
    if (exit != null && exit > 0) {
      return street
        ? t('driver:nav.roundabout_exit_onto', { exit, street })
        : t('driver:nav.roundabout_exit', { exit });
    }
    return side
      ? `${t('driver:nav.roundabout_side', { side })}${onto}`
      : `${t('driver:nav.roundabout', { defaultValue: 'En la rotonda, continúa' })}${onto}`;
  }
  if (type === 'fork') {
    return side ? `${t('driver:nav.fork_side', { side })}${onto}` : `${keepGoing}${onto}`;
  }
  if (type === 'merge') {
    return side
      ? `${t('driver:nav.merge_side', { side })}${onto}`
      : `${t('driver:nav.merge', { defaultValue: 'Incorpórate' })}${onto}`;
  }
  if (type === 'end of road') {
    return side ? `${t('driver:nav.end_of_road_side', { side })}${onto}` : `${keepGoing}${onto}`;
  }
  if (type === 'on ramp' || type === 'off ramp') {
    return side
      ? `${t('driver:nav.ramp_side', { side })}${onto}`
      : `${t('driver:nav.ramp', { defaultValue: 'Toma la salida' })}${onto}`;
  }
  if (type === 'new name' || type === 'notification') {
    return `${keepGoing}${onto}`;
  }

  const direction = (() => {
    switch (modifier) {
      case 'left': return t('driver:nav.turn_left', { defaultValue: 'Gira a la izquierda' });
      case 'sharp left': return t('driver:nav.sharp_left', { defaultValue: 'Gira cerrado a la izquierda' });
      case 'slight left': return t('driver:nav.slight_left', { defaultValue: 'Gira ligeramente a la izquierda' });
      case 'right': return t('driver:nav.turn_right', { defaultValue: 'Gira a la derecha' });
      case 'sharp right': return t('driver:nav.sharp_right', { defaultValue: 'Gira cerrado a la derecha' });
      case 'slight right': return t('driver:nav.slight_right', { defaultValue: 'Gira ligeramente a la derecha' });
      case 'uturn': return t('driver:nav.uturn', { defaultValue: 'Haz un giro en U' });
      case 'straight': return t('driver:nav.continue', { defaultValue: 'Continúa recto' });
      default: return null;
    }
  })();

  // Unknown/blank modifier on a real turn: DON'T assert "recto".
  return direction ? `${direction}${onto}` : `${keepGoing}${onto}`;
}
