// ============================================================
// The ride in words (TG-8), for whoever does not see the map: how much is left
// and where the driver is. No address is looked up for it: that is a paid
// request, and the way from the pickup is already in the two points.
// ============================================================

import { bearingBetween, formatDistance, type GeoPoint } from '@tricigo/utils';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** From north, clockwise, every 45 degrees. */
const WAYS = [
  { wayKey: 'web:map.way_n', defaultWay: 'al norte' },
  { wayKey: 'web:map.way_ne', defaultWay: 'al noreste' },
  { wayKey: 'web:map.way_e', defaultWay: 'al este' },
  { wayKey: 'web:map.way_se', defaultWay: 'al sureste' },
  { wayKey: 'web:map.way_s', defaultWay: 'al sur' },
  { wayKey: 'web:map.way_sw', defaultWay: 'al suroeste' },
  { wayKey: 'web:map.way_w', defaultWay: 'al oeste' },
  { wayKey: 'web:map.way_nw', defaultWay: 'al noroeste' },
];

export interface RideInWords {
  scene: 'waiting' | 'approach' | 'at_pickup' | 'trip' | 'at_dropoff';
  driver: GeoPoint | null;
  pickup: GeoPoint;
  /** Metres left to the pickup, or to the destination once on the way. */
  leftM: number;
  minutes: number | null;
}

/** "850 m", "1.2 km": near enough, and it does not change with every step. */
function about(meters: number): string {
  return formatDistance(meters < 1000 ? Math.max(50, Math.round(meters / 50) * 50) : meters);
}

export function rideInWords({ scene, driver, pickup, leftM, minutes }: RideInWords, t: Translate): string {
  if (scene === 'at_pickup') return t('web:map.driver_at_pickup', { defaultValue: 'El conductor está en la recogida.' });
  if (scene === 'at_dropoff') return t('web:map.driver_at_dropoff', { defaultValue: 'El vehículo está en el destino.' });
  if (scene === 'waiting' || !driver) {
    return t('web:track.waiting_driver_location', { defaultValue: 'Esperando la ubicación del conductor...' });
  }
  const distance = about(leftM);
  if (scene === 'trip') {
    return minutes == null
      ? t('web:map.to_dropoff', { distance, defaultValue: 'Faltan {{distance}} para llegar al destino.' })
      : t('web:map.to_dropoff_in', { distance, min: minutes, defaultValue: 'Faltan {{distance}} para llegar al destino, unos {{min}} min.' });
  }
  const { wayKey, defaultWay } = WAYS[Math.round(bearingBetween(pickup, driver) / 45) % 8]!;
  const way = t(wayKey, { defaultValue: defaultWay });
  return minutes == null
    ? t('web:map.driver_to_pickup', { distance, way, defaultValue: 'El conductor está a {{distance}} de la recogida, {{way}}.' })
    : t('web:map.driver_to_pickup_in', { distance, way, min: minutes, defaultValue: 'El conductor está a {{distance}} de la recogida, {{way}}. Llega en unos {{min}} min.' });
}
