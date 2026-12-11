/**
 * ROUND of a positive amount the way Postgres rounds a numeric: half away from
 * zero on the decimal value. A double can sit a hair under the half
 * (100 × 0.145 = 14.4999…), where Math.round alone would round down. Screens that
 * repeat a server split (the commission, the wallet part of a mixed ride) use it
 * so they say the server's figure, not one a unit off (TG-109).
 */
export function roundLikeServer(x: number): number {
  return Math.round(Number(x.toFixed(6)));
}
