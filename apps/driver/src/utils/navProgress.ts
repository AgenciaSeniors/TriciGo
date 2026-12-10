/**
 * How much of the navigation route is left, measured from where the driver is (TG-108).
 *
 * The banner added up the lengths of the steps from the current one on, so inside a step the
 * numbers never moved: "Inicia el recorrido · 471 m · 2 min" stayed on screen while the driver
 * drove. With the driver's position along the route (arc length, the same projection the step
 * tracking uses) the distance left and the distance to the next maneuver follow the driver.
 */
export interface NavStepLike {
  distance_m: number;
  duration_s: number;
}

export interface RouteProgress {
  remainingDistanceM: number;
  remainingDurationS: number;
  /** Distance to the next maneuver, or to the end on the last step. */
  toNextManeuverM: number;
}

/**
 * @param maneuverAlongM arc length of each step's maneuver along the route.
 * @param driverAlongM arc length of the driver's projection, or null before the first fix.
 */
export function routeProgress(
  steps: NavStepLike[],
  maneuverAlongM: number[],
  currentStepIndex: number,
  driverAlongM: number | null,
): RouteProgress {
  if (steps.length === 0) return { remainingDistanceM: 0, remainingDurationS: 0, toNextManeuverM: 0 };
  const totalM = steps.reduce((sum, s) => sum + (s.distance_m || 0), 0);
  const totalS = steps.reduce((sum, s) => sum + (s.duration_s || 0), 0);
  const current = steps[currentStepIndex];

  if (driverAlongM == null || !Number.isFinite(driverAlongM) || totalM <= 0) {
    // No position on the route yet: what is left from the current step on.
    let dist = 0;
    let dur = 0;
    for (let i = Math.max(0, currentStepIndex); i < steps.length; i++) {
      dist += steps[i]?.distance_m ?? 0;
      dur += steps[i]?.duration_s ?? 0;
    }
    return {
      remainingDistanceM: Math.round(dist),
      remainingDurationS: Math.round(dur),
      toNextManeuverM: Math.round(current?.distance_m ?? 0),
    };
  }

  const remainingM = Math.max(0, totalM - driverAlongM);
  const nextAlong = maneuverAlongM[currentStepIndex + 1] ?? totalM;
  return {
    remainingDistanceM: Math.round(remainingM),
    remainingDurationS: Math.round(totalS * (remainingM / totalM)),
    toNextManeuverM: Math.round(Math.max(0, nextAlong - driverAlongM)),
  };
}
