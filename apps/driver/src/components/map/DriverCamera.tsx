// The camera of the driver's map (TG-8). See mapCamera.ts for where it looks.

import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from 'react';
import { CUBA_CENTER, cubaZoomFor, type GeoPoint } from '@tricigo/utils';
import { loadNativeMapbox } from '@/lib/nativeMapbox';
import { STEP_CHANGE_MS, followStop, frameStop, viewPadding, type CameraPadding, type CameraStop } from './mapCamera';
import { toPosition } from './mapLayers';
import type { Vehicle } from './vehicleOnRoute';

const MapboxGL: any = loadNativeMapbox();

const HOME_ZOOM = 15;
const GO_TO_MS = 800;

export interface DriverCameraRef {
  goTo: (place: GeoPoint, zoomLevel?: number) => void;
}

export interface DriverCameraProps {
  /** Step of the trip on the road; null on the home map and in the detail of a ride. */
  status: string | null;
  /** The camera goes with the vehicle. False while the driver looks around. */
  follow: boolean;
  /** Null while there is no position. */
  vehicle: Vehicle | null;
  glideMs: number;
  /** The last one there was: a camera that followed it stays there when the GPS is lost. */
  lastVehicle: Vehicle | null;
  padding: CameraPadding;
  width: number;
  height: number;
  /** What has to be in view when there has been no vehicle to follow. */
  points: readonly (GeoPoint | null | undefined)[];
}

/**
 * What the map shows. The screen keeps it, because another theme is another map: that one opens
 * where the driver was looking.
 */
export interface SeenView {
  /** Where the last order of the camera, or a finger after it, left the map. */
  view: CameraStop;
  /** That order. */
  told: string | null;
}

/** The place of an order, without how to get there. */
function viewOf({ animationMode: _mode, animationDuration: _duration, ...view }: CameraStop): CameraStop {
  return view;
}

/** Where the map opens and the order the camera has now, null when it has none. */
export function useCameraStop(
  { status, follow, vehicle, glideMs, lastVehicle, padding, width, height, points }: DriverCameraProps,
  seen: RefObject<SeenView | null>,
) {
  // A step begins, or the driver gives the map back: the view eases to its new place once.
  const [step, setStep] = useState({ status, follow, changing: true });
  if (step.status !== status || step.follow !== follow) setStep({ status, follow, changing: true });
  useEffect(() => {
    if (!step.changing) return undefined;
    const timer = setTimeout(() => setStep((now) => ({ ...now, changing: false })), STEP_CHANGE_MS);
    return () => clearTimeout(timer);
  }, [step]);

  // In a trip the view stays as it is while the driver looks around, and while the GPS that the
  // camera followed is lost: showing the whole trip then took the street away from the driver.
  // An order to the camera while a finger is on the map does too, even one that only repeats the
  // margins, so this is what was free when the view stopped, and in which step.
  const held = status !== null && (!follow || (!vehicle && lastVehicle !== null));
  const [hold, setHold] = useState<{ held: boolean; status: string | null; padding: CameraPadding | null }>(
    // A map that opens where another one was has nothing to be told until the sheet moves.
    () => ({ held, status, padding: held && seen.current ? padding : null }),
  );
  if (hold.held !== held) setHold({ held, status, padding: held ? padding : null });
  // From the first time the sheet moves, every height of it counts, the first one too.
  else if (hold.padding && !samePadding(hold.padding, padding)) setHold({ ...hold, padding: null });

  // On the home map nobody follows: it opens with the sheet as it is then, and from the first time
  // the sheet moves, what the driver was looking at moves with it (TG-110).
  // A journey still under way goes on to its place: Mapbox does each order at once and takes what the
  // order leaves out from where the map is, so the margins alone would stop it half way.
  const [journey, setJourney] = useState<CameraStop | null>(null);
  const [sheet, setSheet] = useState<{ padding: CameraPadding; moved: boolean; toward: CameraStop | null }>({ padding, moved: false, toward: null });
  if (!samePadding(sheet.padding, padding)) setSheet({ padding, moved: true, toward: journey });
  useEffect(() => {
    if (!journey) return undefined;
    const timer = setTimeout(() => setJourney(null), GO_TO_MS);
    return () => clearTimeout(timer);
  }, [journey, sheet]);

  // The same order while it frames the same: given again it would take the map from a finger.
  const frame = useMemo(() => frameStop(points, padding, { width, height }), [points, padding, width, height]);
  const stop = useMemo((): CameraStop | null => {
    if (held) {
      if (hold.padding) return null;
      // The sheet moved: what the driver was looking at moves with it.
      return { padding: viewPadding(hold.status, padding, height), animationMode: 'easeTo', animationDuration: 300 };
    }
    if (status && vehicle) return followStop({ status, vehicle, glideMs, changing: step.changing, padding, height });
    if (!vehicle && frame) return frame;
    return status || !sheet.moved ? null : { ...sheet.toward, padding, animationMode: 'easeTo', animationDuration: 300 };
  }, [held, hold, sheet, vehicle, frame, padding, status, glideMs, step.changing, height]);

  // Where the map opens, with no journey from somewhere else.
  const [opening] = useState((): CameraStop => {
    if (seen.current) return seen.current.view;
    const here = vehicle ?? lastVehicle;
    // Without a position, the whole island: the driver can be in any province (TG-33).
    if (!here) return viewOf(frame ?? { centerCoordinate: toPosition(CUBA_CENTER), zoomLevel: cubaZoomFor(width), padding });
    if (status) return viewOf(followStop({ status, vehicle: here, glideMs, changing: true, padding, height }));
    return { centerCoordinate: toPosition(here.coordinate), zoomLevel: HOME_ZOOM, padding };
  });
  // An order the map before this one had is in what this one opens on, with what the driver did with
  // their finger after it. Given again it would take that away.
  const [obeyed] = useState(() => (stop && seen.current?.told === JSON.stringify(viewOf(stop)) ? stop : null));
  const order = stop === obeyed ? null : stop;

  useEffect(() => { seen.current = { told: null, ...seen.current, view: opening }; }, [seen, opening]);
  const keep = useCallback((next: CameraStop) => {
    const view = viewOf(next);
    seen.current = { view: { ...seen.current?.view, ...view }, told: JSON.stringify(view) };
  }, [seen]);
  // Once per order. A position of the driver makes it again with the same content: kept again it would
  // cover what a finger did since, with a place the map already left.
  const given = useRef<string | null>(null);
  useEffect(() => {
    const told = order && JSON.stringify(viewOf(order));
    if (told === given.current) return;
    given.current = told;
    if (order) keep(order);
  }, [order, keep]);

  /** The order that takes the camera to a place, or null during a trip: there it already goes to the vehicle. */
  const goTo = useCallback((place: GeoPoint, zoomLevel = HOME_ZOOM): CameraStop | null => {
    if (status) return null;
    const toward: CameraStop = { centerCoordinate: toPosition(place), zoomLevel };
    const order: CameraStop = { ...toward, padding, animationMode: 'easeTo', animationDuration: GO_TO_MS };
    keep(order);
    setJourney(toward);
    return order;
  }, [status, padding, keep]);

  return { opening, stop: order, goTo };
}

export const DriverCamera = forwardRef<DriverCameraRef, DriverCameraProps & { seen: RefObject<SeenView | null> }>(function DriverCamera({ seen, ...props }, ref) {
  const camera = useRef<{ setCamera: (stop: CameraStop) => void } | null>(null);
  const { opening, stop, goTo } = useCameraStop(props, seen);
  useImperativeHandle(ref, () => ({
    goTo(place, zoomLevel) {
      const order = goTo(place, zoomLevel);
      if (order) camera.current?.setCamera(order);
    },
  }), [goTo]);
  return <MapboxGL.Camera ref={camera} defaultSettings={opening} {...stop} />;
});

function samePadding(a: CameraPadding, b: CameraPadding): boolean {
  return a.paddingTop === b.paddingTop && a.paddingBottom === b.paddingBottom
    && a.paddingLeft === b.paddingLeft && a.paddingRight === b.paddingRight;
}
