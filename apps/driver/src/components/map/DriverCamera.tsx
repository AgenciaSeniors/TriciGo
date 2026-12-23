// The camera of the driver's map (TG-8). See mapCamera.ts for where it looks.

import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { GeoPoint } from '@tricigo/utils';
import { loadNativeMapbox } from '@/lib/nativeMapbox';
import { STEP_CHANGE_MS, boundsStop, followStop, type CameraPadding, type CameraStop } from './mapCamera';
import { toPosition } from './mapLayers';
import type { Vehicle } from './vehicleOnRoute';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const MapboxGL: any = loadNativeMapbox();

/** Without a position the driver sees the whole city, not a street that is not theirs. */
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
  vehicle: Vehicle | null;
  glideMs: number;
  padding: CameraPadding;
  height: number;
  /** What has to be in view when there is no vehicle to follow. */
  points: readonly (GeoPoint | null | undefined)[];
}

/** Where the map opens and the order the camera has now, null when it has none. */
export function useCameraStop({ status, follow, vehicle, glideMs, padding, height, points }: DriverCameraProps) {
  // A step begins, or the driver gives the map back: the view eases to its new place once.
  const [step, setStep] = useState({ status, follow, changing: true });
  if (step.status !== status || step.follow !== follow) setStep({ status, follow, changing: true });
  useEffect(() => {
    if (!step.changing) return undefined;
    const timer = setTimeout(() => setStep((now) => ({ ...now, changing: false })), STEP_CHANGE_MS);
    return () => clearTimeout(timer);
  }, [step]);

  // What was free when the driver took the map. An order to the camera while a finger is on the
  // map takes it away from them, even one that only repeats the margins.
  const [taken, setTaken] = useState<{ follow: boolean; padding: CameraPadding | null }>({ follow, padding: null });
  if (taken.follow !== follow) setTaken({ follow, padding: follow ? null : padding });

  const stop = useMemo((): CameraStop | null => {
    if (!vehicle) return boundsStop(points, padding);
    if (!status) return null;
    if (follow) return followStop({ status, vehicle, glideMs, changing: step.changing, padding, height });
    // The sheet moved: what the driver was looking at moves with it.
    return taken.padding && samePadding(taken.padding, padding) ? null : { padding, animationMode: 'easeTo', animationDuration: 300 };
  }, [vehicle, points, padding, status, follow, glideMs, step.changing, height, taken.padding]);

  // Where the map opens, with no journey from somewhere else.
  const [opening] = useState((): CameraStop => {
    if (!vehicle) return { ...HAVANA, padding };
    const { animationMode: _mode, animationDuration: _duration, ...view } = status
      ? followStop({ status, vehicle, glideMs, changing: true, padding, height })
      : { centerCoordinate: toPosition(vehicle.coordinate), zoomLevel: HOME_ZOOM, padding };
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
