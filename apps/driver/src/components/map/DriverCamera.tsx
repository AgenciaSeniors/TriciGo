// The camera of the driver's map (TG-8). See mapCamera.ts for where it looks.

import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { GeoPoint } from '@tricigo/utils';
import { loadNativeMapbox } from '@/lib/nativeMapbox';
import { STEP_CHANGE_MS, followStop, frameStop, viewPadding, type CameraPadding, type CameraStop } from './mapCamera';
import { toPosition } from './mapLayers';
import type { Vehicle } from './vehicleOnRoute';

const MapboxGL: any = loadNativeMapbox();

/** The home map without a position: the whole city, not a street that is not theirs. */
const HAVANA: CameraStop = { centerCoordinate: [-82.3666, 23.1136], zoomLevel: 11.5 };
const HOME_ZOOM = 15;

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

/** Where the map opens and the order the camera has now, null when it has none. */
export function useCameraStop({ status, follow, vehicle, glideMs, lastVehicle, padding, width, height, points }: DriverCameraProps) {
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
  const [hold, setHold] = useState<{ held: boolean; status: string | null; padding: CameraPadding | null }>({ held, status, padding: null });
  if (hold.held !== held) setHold({ held, status, padding: held ? padding : null });
  // From the first time the sheet moves, every height of it counts, the first one too.
  else if (hold.padding && !samePadding(hold.padding, padding)) setHold({ ...hold, padding: null });

  const stop = useMemo((): CameraStop | null => {
    if (held) {
      if (hold.padding) return null;
      // The sheet moved: what the driver was looking at moves with it.
      return { padding: viewPadding(hold.status, padding, height), animationMode: 'easeTo', animationDuration: 300 };
    }
    if (!vehicle) return frameStop(points, padding, { width, height });
    return status ? followStop({ status, vehicle, glideMs, changing: step.changing, padding, height }) : null;
  }, [held, hold, vehicle, points, padding, status, glideMs, step.changing, width, height]);

  // Where the map opens, with no journey from somewhere else.
  const [opening] = useState((): CameraStop => {
    const here = vehicle ?? lastVehicle;
    const { animationMode: _mode, animationDuration: _duration, ...view }: CameraStop = !here
      ? frameStop(points, padding, { width, height }) ?? { ...HAVANA, padding }
      : status
        ? followStop({ status, vehicle: here, glideMs, changing: true, padding, height })
        : { centerCoordinate: toPosition(here.coordinate), zoomLevel: HOME_ZOOM, padding };
    return view;
  });

  return { opening, stop };
}

/** The order that takes the camera to a place, or null during a trip: there it already goes to the vehicle. */
export function goToStop(status: string | null, place: GeoPoint, padding: CameraPadding, zoomLevel = HOME_ZOOM): CameraStop | null {
  if (status) return null;
  return { centerCoordinate: toPosition(place), zoomLevel, padding, animationMode: 'easeTo', animationDuration: 800 };
}

export const DriverCamera = forwardRef<DriverCameraRef, DriverCameraProps>(function DriverCamera(props, ref) {
  const camera = useRef<{ setCamera: (stop: CameraStop) => void } | null>(null);
  const { opening, stop } = useCameraStop(props);
  const { status, padding } = props;
  useImperativeHandle(ref, () => ({
    goTo(place, zoomLevel) {
      const order = goToStop(status, place, padding, zoomLevel);
      if (order) camera.current?.setCamera(order);
    },
  }), [status, padding]);
  return <MapboxGL.Camera ref={camera} defaultSettings={opening} {...stop} />;
});

function samePadding(a: CameraPadding, b: CameraPadding): boolean {
  return a.paddingTop === b.paddingTop && a.paddingBottom === b.paddingBottom
    && a.paddingLeft === b.paddingLeft && a.paddingRight === b.paddingRight;
}
