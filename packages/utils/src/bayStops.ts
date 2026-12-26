// TG-89: a stop on another shore of the bay costs the way round it, and only the server knows whether
// it is charged (vehicle_routes_enabled) and how much (_vehicle_path_m, 00829). When it does not
// answer, a price in a straight line is the one of the tunnel: 1,271 CUP for a stop that costs 17,481.

/** Whoever may not use the bay tunnel. The list of _vehicle_path_m. */
const GOES_ROUND = ['moto_standard', 'moto_deportiva', 'triciclo_basico', 'triciclo_premium', 'triciclo_cargo', 'bicicleta_envio'];

/** The two lines of _vehicle_path_m, [lng, lat]: the bay down to its head, and the shore of El Morro and Casablanca. */
const LINES = [
  [[-82.357, 23.4], [-82.357, 23.15], [-82.352, 23.144], [-82.346, 23.139], [-82.343, 23.133], [-82.342, 23.124], [-82.3425, 23.1185]],
  [[-82.357, 23.4], [-82.357, 23.15], [-82.352, 23.144], [-82.3472, 23.14], [-82.3, 23.14]],
] as [number, number][][];

type Point = { lat: number; lng: number };
/** Twice the area of the triangle a, b, c: positive with c on the left of a to b. */
const turn = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

/**
 * Whether a straight leg ends on the other side of the bay, and of the shore. It is _leg_crosses
 * (00829): change them together. Every point is taken a tenth of a millimetre to the north-east, so
 * none is on a line, and north of the end of the lines, at sea, it counts as beside them.
 */
export function crossesBayLines(from: Point, to: Point): boolean[] {
  const fx = from.lng + 1.1e-9;
  const fy = Math.min(from.lat, 23.39) + 1.7e-9;
  const tx = to.lng + 1.1e-9;
  const ty = Math.min(to.lat, 23.39) + 1.7e-9;
  return LINES.map((line) => line.filter(([bx, by], k) => {
    if (k === 0) return false;
    const [ax, ay] = line[k - 1]!;
    return turn(ax, ay, bx, by, fx, fy) > 0 !== turn(ax, ay, bx, by, tx, ty) > 0
      && turn(fx, fy, tx, ty, ax, ay) > 0 !== turn(fx, fy, tx, ty, bx, by) > 0;
  }).length % 2 === 1);
}

/** True when a leg of the trip, or the trip without its stops, has to go round the bay for this vehicle. */
export function stopsMayGoRoundBay(points: Point[], service: string | null | undefined): boolean {
  if (!service || !GOES_ROUND.includes(service) || points.length < 2) return false;
  return [...points, points[0]!].some((to, i, path) => i > 0 && crossesBayLines(path[i - 1]!, to).includes(true));
}
