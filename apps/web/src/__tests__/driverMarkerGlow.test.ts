// TG-66: the web tracking maps draw the Moto Deportiva as the moto alone,
// plus an orange glow layer under the street labels. A marker image that
// is not in public/ shows a broken image; a glow layer placed above the
// labels would cover the street names and the route.
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { MAP_STYLE_FIRST_LABEL_LAYER_ID, rideDriverMarkerType } from '@tricigo/utils';
import {
  DRIVER_GLOW_IMAGE_URL,
  DRIVER_GLOW_SOURCE_ID,
  driverGlowFeature,
  driverGlowLayer,
  driverMarkerImageUrl,
  glowingVehiclePx,
} from '../lib/driverMarkerGlow';

const PUBLIC = join(__dirname, '..', '..', 'public');
const publicFile = (url: string) => join(PUBLIC, ...url.split('/').filter(Boolean));

describe('web driver marker images', () => {
  it('ships the vehicle of every marker type the tracking pages pass', () => {
    for (const vehicle of ['triciclo', 'moto', 'auto', 'confort']) {
      for (const service of ['moto_standard', 'moto_deportiva', 'auto_standard', 'triciclo_basico']) {
        const type = rideDriverMarkerType(service, vehicle);
        if (!type) continue;
        const url = driverMarkerImageUrl(type);
        expect(existsSync(publicFile(url)), `${service} + ${vehicle} → ${url}`).toBe(true);
      }
    }
  });

  it('draws the Moto Deportiva with the moto image and ships its glow', () => {
    expect(driverMarkerImageUrl(rideDriverMarkerType('moto_deportiva', 'moto')!)).toBe(driverMarkerImageUrl('moto'));
    expect(existsSync(publicFile(DRIVER_GLOW_IMAGE_URL))).toBe(true);
  });
});

describe('Moto Deportiva glow layer', () => {
  it('goes under the lowest label layer when the style has it', () => {
    const { layer, beforeId } = driverGlowLayer('moto_deportiva', true);
    expect(beforeId).toBe(MAP_STYLE_FIRST_LABEL_LAYER_ID);
    expect(layer.source).toBe(DRIVER_GLOW_SOURCE_ID);
    expect(layer.layout?.['icon-ignore-placement']).toBe(true);
    expect(layer.layout?.['icon-rotate']).toEqual(['get', 'heading']);
  });

  it('is still added when the style has no such layer (mapbox-gl throws on an unknown beforeId)', () => {
    expect(driverGlowLayer('moto_deportiva', false).beforeId).toBeUndefined();
  });

  it('is sized against the moto it sits under', () => {
    // The glow PNG is measured against a 48 px moto canvas.
    expect(driverGlowLayer('moto_deportiva', true).layer.layout?.['icon-size']).toBeCloseTo(glowingVehiclePx('moto_deportiva') / 48);
    expect(glowingVehiclePx('moto_deportiva')).toBe(44);
  });

  it('follows the marker position and rotation', () => {
    expect(driverGlowFeature(-82.36, 23.13, 72)).toEqual({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [-82.36, 23.13] },
      properties: { heading: 72 },
    });
  });
});
