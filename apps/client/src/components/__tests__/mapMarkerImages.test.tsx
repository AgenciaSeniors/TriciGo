// A Mapbox SymbolLayer that names an image the map never registered draws
// nothing and logs nothing. These checks keep every marker the rider's map
// can ask for in MAP_MARKER_IMAGES. `.test.tsx` on purpose: the screens
// project is the one that turns `require('….png')` into an asset object.
import { describe, expect, it } from 'vitest';
import type { ServiceTypeSlug, VehicleType } from '@tricigo/types';
import { driverMarkerLook, rideDriverMarkerType, serviceMarkerType } from '@tricigo/utils';
import { MAP_MARKER_IMAGES, MOTO_DEPORTIVA_GLOW_IMAGE, markerVehicleImage } from '../mapMarkerImages';

const SERVICES: ServiceTypeSlug[] = [
  'triciclo_basico',
  'triciclo_premium',
  'triciclo_cargo',
  'moto_standard',
  'moto_deportiva',
  'auto_standard',
  'auto_confort',
  'mensajeria',
];
const VEHICLES: VehicleType[] = ['triciclo', 'moto', 'auto', 'confort'];

describe('rider map marker images (TG-66)', () => {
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
