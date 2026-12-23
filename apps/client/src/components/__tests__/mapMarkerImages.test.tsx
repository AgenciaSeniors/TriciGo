// A Mapbox SymbolLayer that names an image the map never registered draws
// nothing and logs nothing. These checks keep MAP_MARKER_IMAGES in step with the
// one list of vehicles in @tricigo/utils, and every marker the rider's map can
// ask for inside it. vehicleMarkersOnMap.test.tsx renders the map itself.
// `.test.tsx` on purpose: the screens project is the one that turns
// `require('….png')` into an asset object.
import { describe, expect, it } from 'vitest';
import type { ServiceTypeSlug, VehicleType } from '@tricigo/types';
import { MAP_VEHICLES, driverMarkerLook, rideDriverMarkerType, serviceMarkerType, vehicleMarkerImage } from '@tricigo/utils';
import { MAP_MARKER_IMAGES, MOTO_DEPORTIVA_GLOW_IMAGE, markerVehicleImage } from '../mapMarkerImages';

// Records, so a service or a vehicle added to the catalogue has to be here too.
const SERVICES = Object.keys({
  triciclo_basico: true,
  triciclo_premium: true,
  triciclo_cargo: true,
  moto_standard: true,
  moto_deportiva: true,
  auto_standard: true,
  auto_confort: true,
  bicicleta_envio: true,
  mensajeria: true,
} satisfies Record<ServiceTypeSlug, true>) as ServiceTypeSlug[];
const VEHICLES = Object.keys({
  triciclo: true,
  moto: true,
  auto: true,
  confort: true,
  bicicleta: true,
} satisfies Record<VehicleType, true>) as VehicleType[];

/** The asset behind an image name: `{ uri: '../../assets/…' }` in a test. */
const uriOf = (image: keyof typeof MAP_MARKER_IMAGES) => (MAP_MARKER_IMAGES[image] as unknown as { uri: string }).uri;

describe('rider map marker images (TG-66, TG-8)', () => {
  it('registers every vehicle of the shared list and the glow, and nothing else', () => {
    expect(Object.keys(MAP_MARKER_IMAGES).sort()).toEqual(
      [...MAP_VEHICLES.map(vehicleMarkerImage), MOTO_DEPORTIVA_GLOW_IMAGE].sort(),
    );
  });

  it('registers each name with its own vehicle, and the auto with the almendrón (BUG-218)', () => {
    for (const vehicle of MAP_VEHICLES) {
      const png = vehicle === 'auto' ? 'auto_clasico' : vehicle;
      expect(uriOf(vehicleMarkerImage(vehicle))).toMatch(new RegExp(`/vehicles/markers/${png}\\.png$`));
    }
    expect(uriOf(MOTO_DEPORTIVA_GLOW_IMAGE)).toMatch(/\/vehicles\/markers\/moto_deportiva_glow\.png$/);
  });

  it('registers the vehicle of every active-ride marker', () => {
    for (const service of SERVICES) {
      const image = markerVehicleImage(serviceMarkerType(service));
      expect(MAP_MARKER_IMAGES[image], `${service} → ${image}`).toBeTruthy();
    }
  });

  it('registers the vehicle of every searching and accepted driver', () => {
    for (const service of SERVICES) {
      for (const vehicle of VEHICLES) {
        const image = markerVehicleImage(rideDriverMarkerType(service, vehicle));
        expect(MAP_MARKER_IMAGES[image], `${service} + ${vehicle} → ${image}`).toBeTruthy();
      }
    }
  });

  it('draws a type this version does not know as the almendrón, not as nothing', () => {
    for (const type of ['camion', 'auto_clasico', '', null, undefined]) {
      expect(markerVehicleImage(type), String(type)).toBe('marker-auto');
    }
  });

  it('draws the Moto Deportiva as the moto over the registered glow', () => {
    const type = serviceMarkerType('moto_deportiva');
    expect(driverMarkerLook(type).glow).toBe(true);
    expect(markerVehicleImage(type)).toBe('marker-moto');
    expect(MAP_MARKER_IMAGES[MOTO_DEPORTIVA_GLOW_IMAGE]).toBeTruthy();
  });

  it('keeps the plain moto without the glow', () => {
    expect(driverMarkerLook(serviceMarkerType('moto_standard')).glow).toBe(false);
    expect(driverMarkerLook(rideDriverMarkerType('moto_standard', 'moto')).glow).toBe(false);
  });
});
