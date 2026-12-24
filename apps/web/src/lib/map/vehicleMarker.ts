// ============================================================
// The vehicle of the ride on the map (TG-8).
//
// 44 points from nose to tail, whatever its PNG measures, turned the way it
// goes and always upright on the screen: aligned with the map it lay down when
// someone tilted it. Over the halo of the brand, or over the glow of the Moto
// Deportiva, which is a layer of the map (lib/driverMarkerGlow.ts).
//
// It never covers a pin. A driver who arrived is on top of the pickup, and at
// the zoom of a ride the vehicle is as wide as half a block: it is drawn beside
// the pin, on the side it comes from.
// ============================================================

import mapboxgl from 'mapbox-gl';
import { driverMarkerLook, MAP_PICKUP_SIZE, VEHICLE_MARKER_LENGTH, type GeoPoint } from '@tricigo/utils';
import { DROPOFF_PIN_BOX, DROPOFF_PIN_HEAD, DROPOFF_PIN_HEIGHT, DROPOFF_PIN_WIDTH } from './dropoffPin';
import { labelMarker, STOP_MARKER_SIZE } from './markers';
import type { RoutePath } from './path';
import { loadVehicleArt, paintArt, vehicleOf, vehicleTurns } from './vehicleArt';
import { createVehicleMotion, type VehicleAt } from './vehicleMotion';

/** What a pin covers: a circle around a point that is `abovePx` over its place. */
export interface PinOnMap {
  point: GeoPoint;
  radiusPx: number;
  abovePx: number;
}

export const pickupPin = (point: GeoPoint): PinOnMap => ({ point, radiusPx: MAP_PICKUP_SIZE.disc / 2, abovePx: 0 });
export const stopPin = (point: GeoPoint): PinOnMap => ({ point, radiusPx: STOP_MARKER_SIZE / 2, abovePx: 0 });
/** Of the destination, the head: the vehicle stops under it, by its tip. */
export const dropoffPin = (point: GeoPoint): PinOnMap => ({
  point,
  radiusPx: DROPOFF_PIN_WIDTH / 2,
  abovePx: DROPOFF_PIN_HEIGHT * (1 - DROPOFF_PIN_HEAD.y / DROPOFF_PIN_BOX.height),
});

interface Px {
  x: number;
  y: number;
}

/** Air between the vehicle and a pin. */
const GAP_PX = 3;
/** Time constant of the step aside. */
const ASIDE_MS = 120;

/**
 * How far to draw a vehicle from its place so that it leaves every pin clear.
 * `behind` is the way it comes from, as a unit vector: near the middle of a pin
 * the side it is on is only GPS noise.
 */
export function stepAside(place: Px, pins: readonly { x: number; y: number; r: number }[], halfPx: number, behind: Px): Px {
  let { x, y } = place;
  for (const pin of pins) {
    const need = pin.r + halfPx + GAP_PX;
    const dx = x - pin.x;
    const dy = y - pin.y;
    const distance = Math.hypot(dx, dy);
    if (distance >= need) continue;
    const trust = (distance / need) ** 2;
    let wayX = distance > 0 ? (dx / distance) * trust : 0;
    let wayY = distance > 0 ? (dy / distance) * trust : 0;
    wayX += behind.x * (1 - trust);
    wayY += behind.y * (1 - trust);
    const length = Math.hypot(wayX, wayY) || 1;
    x = pin.x + (wayX / length) * need;
    y = pin.y + (wayY / length) * need;
  }
  return { x: x - place.x, y: y - place.y };
}

/** What the map draws from the vehicle: the rest of the route, the glow. */
export interface VehicleFrame extends VehicleAt {
  drawnAt: { lng: number; lat: number };
}

export interface VehicleMarker {
  moveTo: (position: GeoPoint, heading?: number | null) => void;
  followRoute: (path: RoutePath | null) => void;
  /** The pins it must not cover now. */
  setPins: (pins: readonly PinOnMap[]) => void;
  setLabel: (label: string) => void;
  /** Where it is right now, also between two frames. */
  current: () => VehicleFrame | null;
  remove: () => void;
}

/** The person asked the system for less motion. */
export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Without a drawing (no connection, a vehicle we do not know): an arrow, the way it goes. */
const ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3 19 20 12 16.5 5 20Z"/></svg>';

export function createVehicleMarker(
  map: mapboxgl.Map,
  { markerType, label, onFrame }: { markerType?: string; label: string; onFrame: (frame: VehicleFrame) => void },
): VehicleMarker {
  const turns = !markerType || vehicleTurns(markerType);
  const { glow, scale } = driverMarkerLook(markerType);
  const lengthPx = VEHICLE_MARKER_LENGTH.trip * scale;
  const el = document.createElement('div');
  el.className = 'map-vehicle';
  labelMarker(el, label);
  if (!glow) {
    el.appendChild(document.createElement('span')).className = 'map-vehicle-halo';
  }
  const art = el.appendChild(document.createElement('span'));
  art.className = 'map-vehicle-art';
  const showArrow = () => {
    art.className = 'map-vehicle-arrow';
    art.innerHTML = ARROW;
  };
  if (markerType) {
    loadVehicleArt(vehicleOf(markerType)).then(
      (drawing) => paintArt(art, drawing, lengthPx),
      showArrow,
    );
  } else {
    showArrow();
  }

  const marker = new mapboxgl.Marker({
    element: el,
    anchor: 'center',
    rotationAlignment: turns ? 'map' : 'viewport',
    pitchAlignment: 'viewport',
  });
  const motion = createVehicleMotion(prefersReducedMotion);
  let pins: readonly PinOnMap[] = [];
  let aside: Px = { x: 0, y: 0 };
  let frame: VehicleFrame | null = null;
  let drawnMs = 0;
  let request: number | null = null;

  const draw = (now = performance.now()) => {
    const at = motion.at(now);
    if (!at) return;
    const place = map.project([at.point.longitude, at.point.latitude]);
    const onScreen = ((at.heading - map.getBearing()) * Math.PI) / 180;
    const wanted = stepAside(
      place,
      pins.map(({ point, radiusPx, abovePx }) => {
        const { x, y } = map.project([point.longitude, point.latitude]);
        return { x, y: y - abovePx, r: radiusPx };
      }),
      lengthPx / 2,
      { x: -Math.sin(onScreen), y: Math.cos(onScreen) },
    );
    const part = frame && !prefersReducedMotion() ? 1 - Math.exp(-Math.max(0, now - drawnMs) / ASIDE_MS) : 1;
    aside = { x: aside.x + (wanted.x - aside.x) * part, y: aside.y + (wanted.y - aside.y) * part };
    const settled = Math.hypot(wanted.x - aside.x, wanted.y - aside.y) < 0.5;
    if (settled) aside = wanted;
    const drawnAt = aside.x === 0 && aside.y === 0
      ? { lng: at.point.longitude, lat: at.point.latitude }
      : map.unproject([place.x + aside.x, place.y + aside.y]);
    drawnMs = now;
    marker.setLngLat([drawnAt.lng, drawnAt.lat]);
    if (turns) marker.setRotation(at.heading);
    if (!frame) marker.addTo(map);
    frame = { ...at, drawnAt: { lng: drawnAt.lng, lat: drawnAt.lat } };
    onFrame(frame);
    if ((at.moving || !settled) && request == null) {
      request = requestAnimationFrame((next) => {
        request = null;
        draw(next);
      });
    }
  };
  /** The step aside is in pixels of the screen: it changes with the zoom. */
  const onMove = () => { if (pins.length > 0) draw(); };
  map.on('move', onMove);

  return {
    moveTo: (position, heading) => {
      motion.moveTo(position, heading, performance.now());
      draw();
    },
    followRoute: (path) => {
      motion.followRoute(path, performance.now());
      draw();
    },
    setPins: (next) => {
      pins = next;
      draw();
    },
    setLabel: (next) => labelMarker(el, next),
    current: () => frame,
    remove: () => {
      if (request != null) cancelAnimationFrame(request);
      request = null;
      map.off('move', onMove);
      marker.remove();
    },
  };
}
