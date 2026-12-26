// TG-89: a stop on another shore of the bay costs the way round it, and only the server knows whether
// it is charged (vehicle_routes_enabled) and how much (_vehicle_path_m, 00829). When it does not
// answer, a price in a straight line is the one of the tunnel: 1,271 CUP for a stop that costs 17,481.

/** Whoever may not use the bay tunnel. The list of _vehicle_path_m. */
const GOES_ROUND = ['moto_standard', 'moto_deportiva', 'triciclo_basico', 'triciclo_premium', 'triciclo_cargo', 'bicicleta_envio'];

/** The two lines of _vehicle_path_m, [lng, lat]: the bay down to its head, and the shore of El Morro and Casablanca. */
const LINES = [
  [[-82.357, 23.4], [-82.357, 23.15], [-82.352, 23.144], [-82.346, 23.139], [-82.343, 23.133], [-82.342, 23.124], [-82.3425, 23.1185]],
  [[-82.357, 23.4], [-82.357, 23.15], [-82.352, 23.144], [-82.3472, 23.14], [-82.3, 23.14]],
] as const;

type Point = { lat: number; lng: number };
const side = (a: readonly number[], b: readonly number[], c: readonly number[]) =>
  Math.sign((b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!));

/** True when a leg of the trip, or the trip without its stops, may have to go round the bay for this vehicle. */
export function stopsMayGoRoundBay(points: Point[], service: string | null | undefined): boolean {
  if (!service || !GOES_ROUND.includes(service) || points.length < 2) return false;
  const path = [...points, points[0]!].map((p) => [p.lng, p.lat]);
  return path.some((to, i) => {
    const from = path[i - 1];
    return !!from && LINES.some((line) => line.some((b, k) => {
      const a = line[k - 1];
      return !!a && side(a, b, from) !== side(a, b, to) && side(from, to, a) !== side(from, to, b);
    }));
  });
}
