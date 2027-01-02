// ============================================================
// TriciGo — Vehicle markers: which ones there are, and how they turn
//
// Convention: ALL marker PNGs are drawn with the front of the vehicle
// pointing UP (north / 0°). Code then applies `rotate: bearingDeg` to
// align the nose with direction of travel. No per-vehicle offsets are
// needed for the standard fleet (`triciclo`, `auto_clasico`, `moto`,
// `confort`).
//
// History (BUG-295 → resolved): `triciclo.png` was originally drawn
// pointing east (90°), which broke the convention and caused a visible
// "marker faces wrong way" bug during in-progress trips. The PNG asset
// was re-exported pointing north (rotated 90° CCW) and the prior
// `triciclo: 180` offset entry removed in this same change. Future
// non-standard assets can be compensated by adding an entry here.
//
// Mensajería is excluded from rotation entirely via the consumer-side
// `NON_ROTATING_MARKERS` set; it doesn't need an offset because it's
// never rotated.
// ============================================================

// ── The vehicles a map can draw (TG-8) ───────────────────────

/**
 * Every vehicle with a drawing (design/vehicle-markers/<vehicle>.svg), and
 * with it a PNG in the two apps, the web and the panel. This is the only list:
 * both apps' image registries (components/mapMarkerImages.ts) are typed and
 * tested against it, because a Mapbox layer that names an image nobody
 * registered draws nothing and says nothing.
 */
export const MAP_VEHICLES = ['triciclo', 'moto', 'auto', 'confort', 'mensajeria', 'bicicleta'] as const;

export type MapVehicle = (typeof MAP_VEHICLES)[number];

/** Name the maps register a vehicle's image with, and their layers draw it by. */
export type VehicleMarkerImage = `marker-${MapVehicle}`;

export function vehicleMarkerImage(vehicle: MapVehicle): VehicleMarkerImage {
  return `marker-${vehicle}`;
}

/** Whether a vehicle type, as it comes from the server, is one the maps can draw. */
export function isMapVehicle(type: string | null | undefined): type is MapVehicle {
  return (MAP_VEHICLES as readonly string[]).includes(type ?? '');
}

// ── Rotation ─────────────────────────────────────────────────

/**
 * Per vehicle-type rotation offset in degrees. Empty by default —
 * all stock fleet assets follow the "point UP" convention.
 *
 * Add an entry here ONLY if a new asset is delivered in a non-standard
 * orientation AND can't be re-exported. Adding offsets is technical
 * debt; prefer fixing the asset itself.
 */
export const VEHICLE_MARKER_ROTATION_OFFSET_DEG: Record<string, number> = {};

/**
 * Returns the rotation offset (in degrees) to apply for a given
 * vehicle type. Returns 0 for unknown types or types that don't
 * need compensation.
 *
 * Usage:
 *   const offset = vehicleMarkerRotationOffset(vehicleType);
 *   const finalRotation = (bearingDeg + offset) % 360;
 *   <View style={{ transform: [{ rotate: `${finalRotation}deg` }] }} />
 */
export function vehicleMarkerRotationOffset(
  vehicleType: string | undefined | null,
): number {
  if (!vehicleType) return 0;
  return VEHICLE_MARKER_ROTATION_OFFSET_DEG[vehicleType] ?? 0;
}

// ============================================================
// Which marker a ride's driver gets on the rider's map (TG-66)
//
// The marker types are the PNG names under assets/vehicles/markers
// (`triciclo`, `moto`, `auto`, `confort`, `mensajeria`), plus
// `moto_deportiva`, which is not a PNG: it is the moto drawn a little
// larger over a soft orange glow (option A of the 2026-12-05 mockup).
// ============================================================

/** Marker type of the Moto Deportiva (service `moto_deportiva`, 00679). */
export const MOTO_DEPORTIVA_MARKER = 'moto_deportiva';

/**
 * Marker type for a service type slug, for maps that only know the ride's
 * service (the rider's active ride). The pilot of a Moto Deportiva rides a
 * moto, but the ride gets its own marker.
 */
export function serviceMarkerType(serviceType: string | null | undefined): string {
  const slug = serviceType ?? '';
  if (slug === 'moto_deportiva') return MOTO_DEPORTIVA_MARKER;
  if (slug.startsWith('auto_confort')) return 'confort';
  if (slug.startsWith('auto_')) return 'auto';
  if (slug.startsWith('moto_')) return 'moto';
  if (slug.startsWith('triciclo_')) return 'triciclo';
  // TG-4: a bicycle delivery is drawn as a bicycle, not as the default auto.
  if (slug.startsWith('bicicleta')) return 'bicicleta';
  return 'auto';
}

/**
 * Marker type for a ride's driver on maps that know the driver's vehicle
 * type (`vehicles.type`): the Moto Deportiva marker on a Moto Deportiva
 * ride, the vehicle's own marker on any other.
 */
export function rideDriverMarkerType(
  serviceType: string | null | undefined,
  vehicleType: string | null | undefined,
): string | undefined {
  if (serviceType === 'moto_deportiva') return MOTO_DEPORTIVA_MARKER;
  return vehicleType ?? undefined;
}

/** How a map draws a driver marker type. */
export interface DriverMarkerLook {
  /** The vehicle PNG (a name under assets/vehicles/markers). */
  vehicle: string;
  /** Whether the soft orange glow (`moto_deportiva_glow.png`) is drawn under
   *  the vehicle, below the street labels and the route. */
  glow: boolean;
  /** Multiplier on the map's normal size for a driver marker. The glow PNG is
   *  measured against the vehicle PNG, so it is drawn with the same size. */
  scale: number;
  /** Whether the map's usual pulse ring is drawn. The glow takes its place. */
  pulse: boolean;
}

/**
 * Look of a driver marker type. Unknown and missing types keep the
 * caller's default vehicle (`fallback`), with no glow.
 */
export function driverMarkerLook(
  markerType: string | null | undefined,
  fallback = 'auto',
): DriverMarkerLook {
  if (markerType === MOTO_DEPORTIVA_MARKER) {
    // The mockup draws the moto at 80 px where today's moto is 72 px.
    return { vehicle: 'moto', glow: true, scale: 1.1, pulse: false };
  }
  return { vehicle: markerType || fallback, glow: false, scale: 1, pulse: true };
}
