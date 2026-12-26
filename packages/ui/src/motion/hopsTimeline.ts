import { OPENING_STILL_MS, PIN_GLYPH, track } from './openingTimeline';

// ============================================================
// The first opening on a phone (TG-457), «De salto en salto»: the pin of the
// native splash hops onto a motorbike, a classic car and a tricycle, and the
// tricycle leaves with the curtain. It presents the vehicles; every day it
// would be tiring, so it plays once and then the bolt takes its place.
//
// No React Native in this file: its tests check the landings on every screen.
// ============================================================

export const HOPS_MS = 2200;
/** The curtain leaving, once it ends. */
export const HOPS_EXIT_MS = 560;

export type HopVehicle = 'moto' | 'auto' | 'triciclo';

/** Where the wheels stand, in dp under the centre of the screen. */
const GROUND = 78;
/** The pin grows a little while it hops. */
const PIN_SCALE = 1.16;

/** The size of each drawing, and how far down it the pin stands: a seat, a roof. */
const DRAWN = {
  moto: { width: 132, height: 118, seat: 0.36 },
  auto: { width: 196, height: 108, seat: 0.05 },
  triciclo: { width: 164, height: 162, seat: 0.09 },
} as const satisfies Record<HopVehicle, { width: number; height: number; seat: number }>;

/** When the pin rests on each one. */
export const LANDINGS = [
  { vehicle: 'moto', fromMs: 780, toMs: 900 },
  { vehicle: 'auto', fromMs: 1220, toMs: 1340 },
  { vehicle: 'triciclo', fromMs: 1720, toMs: HOPS_MS },
] as const satisfies ReadonlyArray<{ vehicle: HopVehicle; fromMs: number; toMs: number }>;

/** From one vehicle to the next: none shows while the pin is on another. */
const gap = (width: number) => width / 2 + 115;

/** Where each vehicle is, in dp from the centre of the screen, with the row where it starts. */
export function hopsLayout(width: number) {
  const place = (vehicle: HopVehicle, x: number) => ({ ...DRAWN[vehicle], x, y: GROUND - DRAWN[vehicle].height / 2 });
  return {
    ground: GROUND,
    pinHeight: PIN_GLYPH.height,
    vehicles: {
      // A little to the side, so that the seat or the roof is what is under the pin.
      moto: place('moto', -10),
      auto: place('auto', gap(width) - 14),
      triciclo: place('triciclo', 2 * gap(width) - 4),
    } satisfies Record<HopVehicle, unknown>,
  };
}

export function hopsTracks(width: number, height: number) {
  /** The height of the pin when its tip is on a vehicle. */
  const on = (vehicle: HopVehicle) => GROUND - DRAWN[vehicle].height * (1 - DRAWN[vehicle].seat) - (PIN_GLYPH.height * PIN_SCALE) / 2;
  const step = gap(width);
  const still = OPENING_STILL_MS;
  /** The last hop is the highest one. On a short screen it stays in it. */
  const highest = -Math.min(262, height / 2 - 40);
  return {
    /** The vehicles go by under the pin. */
    row: track(HOPS_MS, [[440, step], [760, 0, 'out'], [900, 0], [1220, -step], [1340, -step], [1700, -2 * step, 'inOut']]),
    pinY: track(HOPS_MS, [
      [still, 0], [400, 4, 'out'],
      [590, -190, 'out'], [780, on('moto'), 'in'], [900, on('moto')],
      [1060, -170, 'out'], [1220, on('auto'), 'in'], [1340, on('auto')],
      [1530, highest, 'out'], [1720, on('triciclo'), 'in'],
    ]),
    pinScale: track(HOPS_MS, [[400, 1], [640, PIN_SCALE]]),
    /** Squashed before a hop and on landing, stretched in the air. */
    pinTall: track(HOPS_MS, [
      [still, 1], [400, 0.86, 'out'], [500, 1.06, 'out'], [640, 1],
      [780, 1], [825, 0.88, 'out'], [900, 1],
      [1220, 1], [1275, 0.88, 'out'], [1340, 1],
      [1720, 1], [1780, 0.86, 'out'], [1900, 1],
    ]),
    pinWide: track(HOPS_MS, [
      [still, 1], [400, 1.08, 'out'], [500, 0.96, 'out'], [640, 1],
      [780, 1], [825, 1.08, 'out'], [900, 1],
      [1220, 1], [1275, 1.08, 'out'], [1340, 1],
      [1720, 1], [1780, 1.1, 'out'], [1900, 1],
    ]),
    pinTurn: track(HOPS_MS, [[900, 0], [1060, 8], [1220, 0], [1340, 0], [1530, 13], [1720, 0]]),
    /** What it lands on gives a little under its weight. */
    dip: track(HOPS_MS, [
      [780, 0], [825, 5, 'out'], [930, 0],
      [1220, 0], [1275, 7, 'out'], [1390, 0],
      [1720, 0], [1780, 8, 'out'], [1870, -2], [1950, 0],
    ]),
    name: track(HOPS_MS, [[1340, 0], [1600, 1, 'out']]),
  };
}
