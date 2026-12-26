// ============================================================
// Where the camera of the driver's map looks (TG-8).
//
// The free part of the map is what the header and the sheet leave: everything is centred
// there. During a trip the camera goes with the vehicle, at the same pace, and changes of
// step ease from where it is; it never swings to the north and back.
// ============================================================

import type { GeoPoint } from '@tricigo/utils';
import { toPosition } from './mapLayers';
import { latitudeOf, mercatorY } from './routeGeometry';
import type { Vehicle } from './vehicleOnRoute';

export interface CameraPadding {
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
}

/** One order to @rnmapbox/maps' Camera. */
export interface CameraStop {
  centerCoordinate?: [number, number];
  zoomLevel?: number;
  pitch?: number;
  heading?: number;
  padding?: CameraPadding;
  animationMode?: 'easeTo' | 'linearTo' | 'none';
  animationDuration?: number;
}

interface TripView {
  zoomLevel: number;
  pitch: number;
  /** The way ahead is up: the driver is on the road. Otherwise the map stays as it was. */
  headingUp: boolean;
}

/** From above to read the names when stopped, tilted and close when driving. */
const TRIP_VIEW: Record<string, TripView> = {
  accepted: { zoomLevel: 15.5, pitch: 10, headingUp: false },
  driver_en_route: { zoomLevel: 16.5, pitch: 45, headingUp: true },
  arrived_at_pickup: { zoomLevel: 18, pitch: 0, headingUp: false },
  in_progress: { zoomLevel: 17.5, pitch: 45, headingUp: true },
  arrived_at_destination: { zoomLevel: 17.5, pitch: 0, headingUp: false },
};
const NO_TRIP_VIEW: TripView = { zoomLevel: 16.5, pitch: 45, headingUp: true };

export const tripViewFor = (status: string | null | undefined): TripView =>
  (status && TRIP_VIEW[status]) || NO_TRIP_VIEW;

/** Time to change from the view of one step to the next one. */
export const STEP_CHANGE_MS = 1200;

/** Driving, the vehicle goes in the lower part of the free map: what matters is ahead. */
const AHEAD_SHARE = 0.3;

/** What is free on the map in a step of the trip, for the middle of the camera. */
export function viewPadding(status: string | null | undefined, padding: CameraPadding, height: number): CameraPadding {
  if (!tripViewFor(status).headingUp) return padding;
  const free = Math.max(0, height - padding.paddingTop - padding.paddingBottom);
  return { ...padding, paddingTop: padding.paddingTop + free * AHEAD_SHARE };
}

/**
 * The camera of a trip: it goes with the vehicle, in the time the vehicle takes. `changing`: a
 * new step has just begun and its view is still on its way.
 */
export function followStop(input: {
  status: string | null | undefined;
  vehicle: Vehicle;
  glideMs: number;
  changing: boolean;
  padding: CameraPadding;
  height: number;
}): CameraStop {
  const { status, vehicle, glideMs, changing, padding, height } = input;
  const view = tripViewFor(status);
  return {
    centerCoordinate: toPosition(vehicle.coordinate),
    zoomLevel: view.zoomLevel,
    pitch: view.pitch,
    ...(view.headingUp ? { heading: vehicle.heading ?? 0 } : null),
    padding: viewPadding(status, padding, height),
    animationMode: changing ? 'easeTo' : glideMs > 0 ? 'linearTo' : 'none',
    animationDuration: changing ? STEP_CHANGE_MS : glideMs,
  };
}

/** Close up, about a point per metre: a ride to the next corner is seen with its streets around. */
const CLOSEST_ZOOM = 16;
/** Points left for the picture whatever the header and the sheet cover. */
const LEAST_FREE = 48;
/** Side of the whole world on Mapbox's flat map at zoom 0, in points. */
const WORLD = 512;

/**
 * Everything in the picture, seen from above, for a trip that nobody follows.
 *
 * Worked out here and not with the camera's `bounds`: Android fits a box with the size of the
 * map, which it does not know until it draws. A finished ride has its box from the first moment,
 * so the box came to nothing, nobody asked again and the map stayed on the whole city.
 */
export function frameStop(
  points: readonly (GeoPoint | null | undefined)[],
  padding: CameraPadding,
  size: { width: number; height: number },
): CameraStop | null {
  let [west, north, east, south] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const point of points) {
    if (!point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) continue;
    const x = (point.longitude + 180) / 360;
    const y = (1 - mercatorY(point.latitude) / Math.PI) / 2;
    [west, east] = [Math.min(west, x), Math.max(east, x)];
    [north, south] = [Math.min(north, y), Math.max(south, y)];
  }
  if (west > east) return null;
  const wide = Math.max(LEAST_FREE, size.width - padding.paddingLeft - padding.paddingRight);
  const tall = Math.max(LEAST_FREE, size.height - padding.paddingTop - padding.paddingBottom);
  const scale = Math.min(wide / (east - west), tall / (south - north));
  return {
    centerCoordinate: [((west + east) / 2) * 360 - 180, latitudeOf((1 - (north + south)) * Math.PI)],
    zoomLevel: Math.min(CLOSEST_ZOOM, Math.log2(scale / WORLD)),
    pitch: 0,
    heading: 0,
    padding,
    animationMode: 'easeTo',
    animationDuration: 600,
  };
}

/** Room for the markers inside a map that is a part of a page: the pin is 48 points over its point. */
export const PAGE_MAP_PADDING: CameraPadding = { paddingTop: 56, paddingRight: 36, paddingBottom: 28, paddingLeft: 36 };
