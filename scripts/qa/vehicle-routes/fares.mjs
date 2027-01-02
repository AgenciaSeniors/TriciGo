// The product's price formula (calculateBaseFare in packages/utils/src/fareCalculator.ts; the tests
// compare the two), without weather, discounts or stops.
export function baseFare([base, perKm, perMinute, minimum], distanceM, durationS) {
  return Math.max(Math.round(base + (distanceM / 1000) * perKm + (durationS / 60) * perMinute), minimum);
}

/** The price band of an hour of Cuba, "HH:MM". */
export function bandAt(clock) {
  return ['00-06', '06-12', '12-18', '18-24'][Math.floor(Number(clock.slice(0, 2)) / 6)];
}

/** Minutes the rider reads: calculateTripDuration in packages/utils/src/geo.ts (measured speeds, +10 %). */
const SPEEDS = {
  triciclo_basico: [18, 20, 20], moto_standard: [21, 40, 55], auto_standard: [26, 35, 50],
  auto_confort: [26, 38, 55], bicicleta_envio: [12, 14, 14],
};
export function riderMinutes(service, distanceM) {
  const [urban, suburban, intercity] = SPEEDS[service];
  const km = distanceM / 1000;
  const hours = Math.min(km, 8) / urban + Math.min(Math.max(km - 8, 0), 27) / suburban + Math.max(km - 35, 0) / intercity;
  return Math.ceil(Math.round(hours * 3600 * 1.1) / 60);
}

/**
 * The highest price the server accepts from an app (tg_rides_validate_estimated_fare, 00725, lines
 * 418 to 423), without weather: the dearest band over a route of 4 x the straight line + 5 km, at
 * 6 minutes per km, plus half. `overlandM` is the proposed fix: for a vehicle that has to go round
 * the bay, the route is also allowed to be twice the least it can measure.
 */
export function priceCeiling(bands, straightM, overlandM = 0) {
  const [base, perKm, perMinute, minimum] = [0, 1, 2, 3].map((i) => Math.max(...Object.values(bands).map((band) => band[i])));
  const km = Math.max((straightM / 1000) * 4 + 5, (overlandM / 1000) * 2);
  return Math.ceil(Math.max(minimum, base + perKm * km + perMinute * km * 6) * 1.5);
}
