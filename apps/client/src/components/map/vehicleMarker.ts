// ============================================================
// How a vehicle is drawn on the rider's maps (TG-8): which image, at which size, and
// whether it turns. One place, so the vehicle that accepts is the size of the one that
// was looking at the ride, and every type is as long as the others on the screen.
// ============================================================

import {
  driverMarkerLook, vehicleIconSize, vehicleMarkerRotationOffset, VEHICLE_ARTWORK_LENGTH, VEHICLE_MARKER_LENGTH,
} from '@tricigo/utils';
import { MAP_MARKER_IMAGES, markerVehicleImage } from '../mapMarkerImages';

export interface VehicleMarker {
  image: string;
  /** `iconSize` that draws it as long as it has to be. */
  iconSize: number;
  /** Half its length on the screen, in points: the circle nothing else can enter. */
  radius: number;
  /** Degrees its drawing is turned; null for a box, which has no front. */
  turnBy: number | null;
  /** The Moto Deportiva: the soft orange glow instead of the halo (TG-66). */
  glow: boolean;
}

/** `marker-auto` is the almendrón (BUG-218), so its drawing is the almendrón's. */
const ARTWORK: Record<string, string> = { auto: 'auto_clasico' };
const FALLBACK = 'auto';

export function vehicleMarker(type: string | null | undefined, where: keyof typeof VEHICLE_MARKER_LENGTH): VehicleMarker {
  const look = driverMarkerLook(type);
  // A layer that names an image nobody registered draws nothing, with no error.
  const named = markerVehicleImage(type);
  const image = named in MAP_MARKER_IMAGES ? named : `marker-${FALLBACK}`;
  const vehicle = image.slice('marker-'.length);
  const length = VEHICLE_MARKER_LENGTH[where] * look.scale;
  return {
    image,
    iconSize: vehicleIconSize(length, VEHICLE_ARTWORK_LENGTH[ARTWORK[vehicle] ?? vehicle] ?? 0),
    radius: length / 2,
    turnBy: vehicle === 'mensajeria' ? null : vehicleMarkerRotationOffset(vehicle),
    glow: look.glow,
  };
}

/** The layout of every vehicle layer: always its whole length, looking along its street. */
export const VEHICLE_ICON_LAYOUT = {
  iconAnchor: 'center',
  // Always drawn. A street name in its way fades out, instead of showing half of itself.
  iconAllowOverlap: true,
  // Turned with the map, so it stays on its street when the rider turns the map...
  iconRotationAlignment: 'map',
  // ...but standing up to the eye. Lying on the map, a tilt of 45° took 29 % of its length
  // (cos 45° = 0.71): 44 points were 31.
  iconPitchAlignment: 'viewport',
} as const;
