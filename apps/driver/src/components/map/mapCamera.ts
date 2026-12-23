// ============================================================
// Where the camera of the driver's map looks (TG-8).
//
// The free part of the map is what the header and the sheet leave: everything is centred
// there. During a trip the camera goes with the vehicle, at the same pace, and changes of
// step ease from where it is; it never swings to the north and back.
// ============================================================

import type { GeoPoint } from '@tricigo/utils';
import { toPosition } from './mapLayers';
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
  bounds?: { ne: [number, number]; sw: [number, number] };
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

/** Everything in the picture, for a trip that nobody follows. */
export function boundsStop(points: readonly (GeoPoint | null | undefined)[], padding: CameraPadding): CameraStop | null {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  let seen = 0;
  for (const point of points) {
    if (!point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) continue;
    seen += 1;
    west = Math.min(west, point.longitude);
    east = Math.max(east, point.longitude);
    south = Math.min(south, point.latitude);
    north = Math.max(north, point.latitude);
  }
  if (seen < 2) return null;
  return { bounds: { ne: [east, north], sw: [west, south] }, padding, animationMode: 'easeTo', animationDuration: 600 };
}

/** Room for the markers inside a map that is a part of a page: the pin is 48 points over its point. */
export const PAGE_MAP_PADDING: CameraPadding = { paddingTop: 56, paddingRight: 36, paddingBottom: 28, paddingLeft: 36 };
