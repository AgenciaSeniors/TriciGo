// ============================================================
// What the map of a ride shows after each position of the driver (TG-8): where the
// vehicle is on its line, which pins step aside for it, and where the camera looks.
//
// The three are worked out together because they depend on each other: a pin that steps
// aside takes other room in the frame, and how far it has to step depends on the zoom.
// ============================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import type { GeoPoint } from '@tricigo/utils';
import { isFinitePoint } from '@/lib/mapGeometry';
import { labelRect, labelSide, spreadPins, type LabelSide, type PinBody } from '@/lib/markerSpacing';
import { nearestThatFit, nextCamera, square, type FrameItem, type MapCover, type MapSize, type MarkerBox, type TripCamera } from '@/lib/tripCamera';
import { DOUBT_MS, pointAt, sameTrack, trackVehicle, type RoutePath, type VehicleTrack } from '@/lib/vehicleTrack';
import { pinBox } from '@/components/map/mapPins';

/** What the rider needs to see in each part of a ride. */
export type RidePhase = 'approach' | 'pickup' | 'trip' | 'arrival';

const PHASES: Record<string, RidePhase> = {
  accepted: 'approach',
  driver_en_route: 'approach',
  arrived_at_pickup: 'pickup',
  in_progress: 'trip',
  arrived_at_destination: 'arrival',
};

/** Null while there is no driver to follow: booking, searching, or a ride that is over. */
export const ridePhase = (status: string | null | undefined): RidePhase | null => (status ? PHASES[status] ?? null : null);

/** A block or two around the vehicle at most: closer, there is nothing to recognise. */
const MAX_ZOOM: Record<RidePhase, number> = { approach: 16.5, pickup: 17, trip: 16.5, arrival: 17 };
/** While the driver's position is not known yet: the neighbourhood, so the vehicle that appears does not make the map jump. */
const WAITING_ZOOM = 15;

/** While a driver is looked for: the neighbourhood of the pickup, and no further out than this for the vehicles around. */
const SEARCH_ZOOM = { closest: 15, farthest: 13.5 };
/** Enough to see that there are drivers. */
const VEHICLES_IN_FRAME = 4;

/** The lines are part of the frame too, with their casing. */
const LINE_BOX = square(6);

export interface CameraStop {
  centerCoordinate: [number, number];
  zoomLevel: number;
  pitch: number;
  heading: number;
  padding: { paddingTop: number; paddingRight: number; paddingBottom: number; paddingLeft: number };
  animationDuration: number;
  animationMode: 'easeTo' | 'none';
}

/** Said every time: Android keeps the padding of the last move when it is not given one. */
const NO_PADDING = { paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 };

/** Longer the further it goes, so a change of state is a movement and not a cut. */
function easeMs(from: TripCamera, to: TripCamera): number {
  return Math.round(Math.min(2_000, 900 + 260 * Math.abs(to.zoom - from.zoom)));
}

/** The corners of a line are all the camera needs of it, whatever the zoom. */
function corners(points: readonly GeoPoint[]): FrameItem[] {
  const finite = points.filter(isFinitePoint);
  if (finite.length === 0) return [];
  const lat = finite.map((p) => p.latitude);
  const lng = finite.map((p) => p.longitude);
  return [
    { point: { latitude: Math.min(...lat), longitude: Math.min(...lng) }, box: LINE_BOX },
    { point: { latitude: Math.max(...lat), longitude: Math.max(...lng) }, box: LINE_BOX },
  ];
}

/** The part of the line the driver still has ahead. */
export function ahead(path: RoutePath | null, track: VehicleTrack | null): GeoPoint[] {
  if (!path) return [];
  const from = track?.path === path ? track.behindM : 0;
  return [pointAt(path, from), ...path.points.filter((_, i) => path.at[i]! > from)];
}

function vehicleBox(radius: number, label: { width: number; height: number } | null, side: LabelSide): MarkerBox {
  const reach = radius + 4;
  if (!label) return square(reach);
  const rect = labelRect(side, label, radius);
  return {
    left: Math.max(reach, -rect.x),
    right: Math.max(reach, rect.x + rect.width),
    top: Math.max(reach, -rect.y),
    bottom: Math.max(reach, rect.y + rect.height),
  };
}

export interface TripViewInput {
  phase: RidePhase | null;
  /** Another ride starts from scratch. */
  rideKey: string;
  driver: GeoPoint | null | undefined;
  heading: number | null | undefined;
  /** The position is the one kept on the phone. */
  cached: boolean;
  /** The trip, and the driver's way to the pickup. */
  trip: RoutePath | null;
  approach: RoutePath | null;
  /** Share of the trip behind the driver according to the trip bar. */
  progress: number | null | undefined;
  /** Every pin on the map. */
  pins: readonly PinBody[];
  /** The stops that are done are not in the frame any more. */
  done: ReadonlySet<string>;
  vehicleRadius: number;
  /** Size of the minutes over the vehicle. */
  label: { width: number; height: number } | null;
  size: MapSize;
  cover: MapCover;
  /** The driver who has just accepted, while the search still shows. */
  accepted: GeoPoint | null;
  /** While a driver is looked for: the vehicles around the pickup. Null in any other moment. */
  around: readonly FrameItem[] | null;
  /** The zoom on the screen, when a finger or a fixed frame chose it. */
  seenZoom: number | null;
  /** The rider is looking around. */
  paused: boolean;
  /** The map is on the screen: from here on the camera eases. */
  settled: boolean;
  reducedMotion: boolean;
}

export interface TripView {
  track: VehicleTrack | null;
  /** Null: nothing to follow, or nothing changed the last one. */
  stop: CameraStop | null;
  offsets: Record<string, { x: number; y: number }>;
  side: LabelSide;
  zoom: number;
}

/** A zoom to space the pins of a fixed map with until Mapbox says which one it has. */
const FIXED_ZOOM = 14;

/** What the map of this ride remembers from one position to the next. */
interface Memory {
  rideKey: string;
  /** The driver's last position and when it came. A new line, or its share, is not a new position. */
  heard: { position: GeoPoint; at: number } | null;
  track: VehicleTrack | null;
  camera: TripCamera | null;
  stop: CameraStop | null;
  side: LabelSide;
  offsets: TripView['offsets'];
}

const fresh = (rideKey: string): Memory => ({ rideKey, heard: null, track: null, camera: null, stop: null, side: 'above', offsets: {} });

/** Read and written while rendering, like the padding of the booking's camera: the same inputs give the same answer. */
function recall(ref: { current: Memory }, rideKey: string): Memory {
  if (ref.current.rideKey !== rideKey) ref.current = fresh(rideKey);
  return ref.current;
}

const sameOffsets = (a: TripView['offsets'], b: TripView['offsets']) => {
  const ids = Object.keys(b);
  return ids.length === Object.keys(a).length && ids.every((id) => a[id]?.x === b[id]!.x && a[id]?.y === b[id]!.y);
};

export function useTripView(input: TripViewInput): TripView {
  const { phase, rideKey, driver, heading, cached, trip, approach, progress, pins, done, vehicleRadius, label, size, cover, accepted, around, seenZoom, paused, settled, reducedMotion } = input;
  const memory = useRef<Memory>(fresh(rideKey));

  // At the pickup the vehicle waits off the lines: snapping it to the trip would turn it to where it goes later.
  const path = phase === 'approach' ? approach : phase === 'trip' || phase === 'arrival' ? trip : null;
  const hint = path === trip ? progress : null;
  const [asked, askAgain] = useState(0);
  const track = useMemo(() => {
    const m = recall(memory, rideKey);
    const now = Date.now();
    if (driver && m.heard?.position !== driver) m.heard = { position: driver, at: now };
    const next = trackVehicle(m.track, driver ? { position: driver, heading, at: m.heard!.at, now, cached } : null, path, hint);
    if (!sameTrack(m.track, next)) m.track = next;
    // The same drawing, so the same object. Everything else in it is the last sample's: measured from
    // the last one that moved, a vehicle that waited 20 s could be anywhere one second later.
    else if (m.track && next) Object.assign(m.track, next);
    return m.track;
    // `asked`: the same position again, some seconds later.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driver, heading, cached, path, hint, rideKey, asked]);
  // A position too far to be true, or far back, may be the last one for a while (the same one is not sent twice).
  const doubted = track?.doubt?.at ?? track?.turn?.sureAt ?? null;
  useEffect(() => {
    if (doubted === null) return;
    const timer = setTimeout(() => askAgain((n) => n + 1), DOUBT_MS);
    return () => clearTimeout(timer);
  }, [doubted, asked]);

  const vehicle = useMemo(
    () => (driver && track ? { point: track.position, radius: vehicleRadius } : null),
    [driver, track, vehicleRadius],
  );

  const stop = useMemo(() => {
    const m = recall(memory, rideKey);

    /** The camera of a ride with a driver. */
    const following = (scene: RidePhase): TripCamera | null => {
      const middle = accepted ? { point: accepted, radius: vehicleRadius } : vehicle;
      // The driver's position is gone: the map stays where it was.
      if (!middle && m.camera) return m.camera;
      const wanted = pins.filter((pin) => (scene === 'approach' || scene === 'pickup'
        ? pin.id === 'pickup'
        : pin.id !== 'pickup' && !done.has(pin.id) && (scene === 'trip' || pin.id === 'dropoff')));
      const line = accepted ? [] : corners(scene === 'approach' ? ahead(approach, track) : scene === 'trip' ? ahead(trip, track) : []);
      const items = (zoom: number): FrameItem[] => {
        const offsets = spreadPins(middle, pins, zoom);
        const side = middle && label ? labelSide(m.side, label, middle, pins, offsets, zoom) : m.side;
        return [
          ...(middle ? [{ point: middle.point, box: vehicleBox(vehicleRadius, label, side) }] : []),
          ...wanted.map((pin) => ({ point: pin.point, box: pinBox(pin, offsets[pin.id]) })),
          ...line,
        ];
      };
      return nextCamera(m.camera, items, size, cover, middle ? MAX_ZOOM[scene] : WAITING_ZOOM);
    };

    /** The camera while a driver is looked for: the pickup's streets, not the whole trip. */
    const searching = (vehicles: readonly FrameItem[]): TripCamera | null => {
      const pin = pins.find(({ id }) => id === 'pickup');
      if (!pin) return null;
      const pickup = { point: pin.point, box: pinBox(pin) };
      const near = nearestThatFit(pickup, vehicles, size, cover, SEARCH_ZOOM.farthest, VEHICLES_IN_FRAME);
      return nextCamera(m.camera, [pickup, ...near], size, cover, SEARCH_ZOOM.closest);
    };

    const scene = accepted ? 'approach' : phase;
    const camera = scene ? following(scene) : around ? searching(around) : null;
    if (!scene && !around) return null;
    if (camera && camera !== m.camera) {
      const animate = settled && !reducedMotion;
      m.stop = {
        centerCoordinate: camera.center,
        zoomLevel: camera.zoom,
        // Flat and north-up: names can be read, and the way there does not turn with every corner.
        pitch: 0,
        heading: 0,
        padding: NO_PADDING,
        animationDuration: animate ? (m.camera ? easeMs(m.camera, camera) : 1_200) : 0,
        animationMode: animate ? 'easeTo' : 'none',
      };
      m.camera = camera;
    }
    return m.stop;
    // `settled` and `reducedMotion` say how to move, not when: they do not move the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, rideKey, accepted, around, vehicle, track, pins, done, trip, approach, vehicleRadius, label, size, cover]);

  const zoom = (stop && !paused ? memory.current.camera?.zoom : null) ?? seenZoom ?? memory.current.camera?.zoom ?? FIXED_ZOOM;
  const { offsets, side } = useMemo(() => {
    const m = recall(memory, rideKey);
    const spread = spreadPins(vehicle, pins, zoom);
    if (!sameOffsets(m.offsets, spread)) m.offsets = spread;
    if (vehicle && label) m.side = labelSide(m.side, label, vehicle, pins, spread, zoom);
    return { offsets: m.offsets, side: m.side };
  }, [vehicle, pins, label, zoom, rideKey]);

  return { track: vehicle ? track : null, stop, offsets, side, zoom };
}
