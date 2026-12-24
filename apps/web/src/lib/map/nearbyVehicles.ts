// ============================================================
// The vehicles near the pickup, on the booking and while a driver is searched
// (TG-8): the vehicle itself, seen from above, 28 points long and turned the
// way it goes. A symbol layer, so thirty of them move with the map as one.
// ============================================================

import type mapboxgl from 'mapbox-gl';
import type { SymbolLayerSpecification } from 'mapbox-gl';
import { usablePosition, VEHICLE_MARKER_LENGTH } from '@tricigo/utils';
import { artForLayer, loadVehicleArt, vehicleOf, vehicleTurns } from './vehicleArt';

export const NEARBY_SOURCE = 'nearby-vehicles';
export const NEARBY_LAYER = 'nearby-vehicles-layer';

export interface NearbyVehicleOnMap {
  latitude: number;
  longitude: number;
  heading?: number | null;
  vehicle_type?: string | null;
}

const imageId = (vehicle: string) => `nearby-${vehicle}`;

export const NEARBY_VEHICLES_LAYER: SymbolLayerSpecification = {
  id: NEARBY_LAYER,
  type: 'symbol',
  source: NEARBY_SOURCE,
  layout: {
    'icon-image': ['get', 'image'],
    // Turned with the map, and always upright on the screen: aligned with the map
    // it lay down when someone tilted it.
    'icon-rotate': ['get', 'heading'],
    'icon-rotation-alignment': 'map',
    'icon-pitch-alignment': 'viewport',
    'icon-allow-overlap': true,
    'icon-ignore-placement': true,
  },
};

export function nearbyFeatures(vehicles: readonly NearbyVehicleOnMap[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: vehicles.flatMap(({ latitude, longitude, heading, vehicle_type }) => {
      const at = usablePosition(latitude, longitude);
      if (!at) return [];
      return [{
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [at.longitude, at.latitude] },
        properties: {
          image: imageId(vehicleOf(vehicle_type)),
          heading: vehicleTurns(vehicle_type) && Number.isFinite(heading) ? heading! : 0,
        },
      }];
    }),
  };
}

type NearbyMap = Pick<
  mapboxgl.Map,
  'getSource' | 'addSource' | 'getLayer' | 'addLayer' | 'hasImage' | 'addImage'
>;

/**
 * Shows the vehicles, once the drawing of each of their types is there: a layer
 * that names an image the map does not have draws nothing and complains.
 * `ready` says whether the map still takes changes when that download ends.
 */
export async function showNearbyVehicles(
  map: NearbyMap,
  vehicles: readonly NearbyVehicleOnMap[],
  ready: () => boolean,
  setData: (id: string, data: GeoJSON.FeatureCollection) => void,
): Promise<void> {
  const types = [...new Set(vehicles.map((v) => vehicleOf(v.vehicle_type)))];
  const arts = await Promise.all(types.map(async (type) => {
    try {
      return { type, art: await loadVehicleArt(type) };
    } catch {
      return { type, art: null }; // no connection: this type waits for the next answer
    }
  }));
  if (!ready()) return;
  for (const { type, art } of arts) {
    if (!art || map.hasImage(imageId(type))) continue;
    const drawing = artForLayer(art, VEHICLE_MARKER_LENGTH.nearby);
    if (drawing) map.addImage(imageId(type), drawing.image, { pixelRatio: drawing.pixelRatio });
  }
  const { features } = nearbyFeatures(vehicles);
  const data: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: features.filter((f) => map.hasImage(f.properties!.image as string)),
  };
  if (map.getSource(NEARBY_SOURCE)) {
    setData(NEARBY_SOURCE, data);
    return;
  }
  if (data.features.length === 0) return;
  map.addSource(NEARBY_SOURCE, { type: 'geojson', data });
  if (!map.getLayer(NEARBY_LAYER)) map.addLayer(NEARBY_VEHICLES_LAYER);
}
