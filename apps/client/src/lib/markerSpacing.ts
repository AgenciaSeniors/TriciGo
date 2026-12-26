// ============================================================
// Markers of a trip that would cover each other (TG-8).
//
// A vehicle that reaches the pickup is on top of the pickup, a short trip seen
// from far has every pin on the same spot, and the minutes of the vehicle fall on
// whatever is above it. The vehicle never moves (it is where the driver is), so
// the pins step aside: far enough to be read whole, and no further. The same
// trick as a printed map, where a symbol is drawn next to its place when there is
// no room on it.
//
// All in points on the screen, for one zoom. The caller asks again when the zoom
// or the vehicle change, and Mapbox glides the markers to the answer.
// ============================================================

import type { GeoPoint } from '@tricigo/utils';
import { screenOffset, type ScreenPoint, type ScreenRect } from './mapGeometry';

/** A marker as the circle around its drawing. */
export interface PinBody {
  id: string;
  point: GeoPoint;
  /** Middle of the drawing, from its coordinate. A drop stands above its own. */
  middle: ScreenPoint;
  radius: number;
  /** Which way it steps when the vehicle stands exactly on it: 1 down, -1 up. */
  side: 1 | -1;
}

/** Air between two markers. */
const GAP = 3;
/** Five pins on one spot (three stops, both ends) need about twenty; two settle in one or two. */
const ROUNDS = 40;

const length = (p: ScreenPoint) => Math.hypot(p.x, p.y);

/**
 * How far each pin is drawn from its coordinate so that nothing covers anything.
 * Pins with room stay at zero.
 */
export function spreadPins(
  vehicle: { point: GeoPoint; radius: number } | null,
  pins: readonly PinBody[],
  zoom: number,
): Record<string, ScreenPoint> {
  if (pins.length === 0) return {};
  const origin = vehicle?.point ?? pins[0]!.point;
  const start = pins.map((pin) => {
    const at = screenOffset(origin, pin.point, zoom);
    return { x: at.x + pin.middle.x, y: at.y + pin.middle.y };
  });
  const now = start.map((p) => ({ ...p }));

  const offTheVehicle = (i: number, first: boolean) => {
    if (!vehicle) return;
    const pin = pins[i]!;
    const reach = vehicle.radius + pin.radius + GAP;
    const p = now[i]!;
    const d = length(p);
    if (d >= reach) return;
    // Away from the vehicle at the edge, to its own side when it is right on it: the
    // direction changes little by little, so a GPS that trembles does not swing the pin.
    const away = first ? (d / reach) ** 3 : 1;
    let x = d > 0 ? (p.x / d) * away : 0;
    let y = (d > 0 ? (p.y / d) * away : 0) + pin.side * (1 - away);
    const norm = Math.hypot(x, y);
    if (norm < 0.05) {
      x = 1;
      y = 0;
    } else {
      x /= norm;
      y /= norm;
    }
    now[i] = { x: x * reach, y: y * reach };
  };

  pins.forEach((_, i) => offTheVehicle(i, true));
  for (let round = 0; round < ROUNDS; round++) {
    let moved = false;
    for (let i = 0; i < pins.length; i++) {
      for (let j = i + 1; j < pins.length; j++) {
        const reach = pins[i]!.radius + pins[j]!.radius + GAP;
        const dx = now[j]!.x - now[i]!.x;
        const dy = now[j]!.y - now[i]!.y;
        const d = Math.hypot(dx, dy);
        if (d >= reach - 0.01) continue;
        moved = true;
        // Two pins on the same spot part sideways, each round a little, so three do not stay in line.
        const ux = d > 0.01 ? dx / d : Math.cos(j);
        const uy = d > 0.01 ? dy / d : Math.sin(j);
        const push = (reach - d) / 2;
        now[i] = { x: now[i]!.x - ux * push, y: now[i]!.y - uy * push };
        now[j] = { x: now[j]!.x + ux * push, y: now[j]!.y + uy * push };
      }
    }
    pins.forEach((_, i) => offTheVehicle(i, false));
    if (!moved) break;
  }

  const half = (n: number) => Math.round(n * 2) / 2 + 0;
  return Object.fromEntries(pins.map((pin, i) => [
    pin.id,
    { x: half(now[i]!.x - start[i]!.x), y: half(now[i]!.y - start[i]!.y) },
  ]));
}

export type LabelSide = 'above' | 'below' | 'right' | 'left';

/** Where the vehicle's label goes, from the vehicle's middle. */
export function labelRect(side: LabelSide, label: { width: number; height: number }, vehicleRadius: number): ScreenRect {
  const { width, height } = label;
  const reach = vehicleRadius + GAP;
  switch (side) {
    case 'above': return { x: -width / 2, y: -reach - height, width, height };
    case 'below': return { x: -width / 2, y: reach, width, height };
    case 'right': return { x: reach, y: -height / 2, width, height };
    case 'left': return { x: -reach - width, y: -height / 2, width, height };
  }
}

/** Points of the pin covered by the label, 0 when they do not touch. */
function covered(rect: ScreenRect, middle: ScreenPoint, radius: number): number {
  const x = Math.max(rect.x, Math.min(middle.x, rect.x + rect.width));
  const y = Math.max(rect.y, Math.min(middle.y, rect.y + rect.height));
  return Math.max(0, radius - Math.hypot(middle.x - x, middle.y - y));
}

/**
 * The side of the vehicle where its minutes cover no pin. It keeps the side it has while
 * that one is free: a label that changes sides at every sample cannot be read.
 */
export function labelSide(
  current: LabelSide,
  label: { width: number; height: number },
  vehicle: { point: GeoPoint; radius: number },
  pins: readonly PinBody[],
  offsets: Record<string, ScreenPoint>,
  zoom: number,
): LabelSide {
  const sides: LabelSide[] = [current, 'above', 'below', 'right', 'left'];
  let best: { side: LabelSide; hidden: number } | null = null;
  for (const side of sides) {
    const rect = labelRect(side, label, vehicle.radius);
    const hidden = pins.reduce((sum, pin) => {
      const at = screenOffset(vehicle.point, pin.point, zoom);
      const offset = offsets[pin.id] ?? { x: 0, y: 0 };
      return sum + covered(rect, { x: at.x + pin.middle.x + offset.x, y: at.y + pin.middle.y + offset.y }, pin.radius);
    }, 0);
    if (hidden === 0) return side;
    if (!best || hidden < best.hidden) best = { side, hidden };
  }
  return best!.side;
}
