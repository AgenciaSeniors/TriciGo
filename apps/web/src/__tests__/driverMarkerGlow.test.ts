// TG-66: the web tracking maps draw the Moto Deportiva as the moto alone,
// plus an orange glow layer under the street labels. A marker image that
// is not in public/ shows a broken image; a glow layer placed above the
// labels would cover the street names and the route.
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAP_STYLE_FIRST_LABEL_LAYER_ID, rideDriverMarkerType, VEHICLE_MARKER_LENGTH } from '@tricigo/utils';
import { vehicleImageUrl, vehicleOf } from '../lib/map/vehicleArt';
import {
  DRIVER_GLOW_IMAGE_ID,
  DRIVER_GLOW_IMAGE_URL,
  DRIVER_GLOW_LAYER_ID,
  DRIVER_GLOW_PIXEL_RATIO,
  DRIVER_GLOW_SOURCE_ID,
  addDriverGlow,
  driverGlowFeature,
  driverGlowLayer,
  removeDriverGlow,
  setDriverGlowPosition,
  type GlowMap,
} from '../lib/driverMarkerGlow';

const PUBLIC = join(__dirname, '..', '..', 'public');
const publicFile = (url: string) => join(PUBLIC, ...url.split('/').filter(Boolean));

describe('web driver marker images', () => {
  it('ships the vehicle of every marker type the tracking pages pass', () => {
    for (const vehicle of ['triciclo', 'moto', 'auto', 'confort']) {
      for (const service of ['moto_standard', 'moto_deportiva', 'auto_standard', 'triciclo_basico']) {
        const type = rideDriverMarkerType(service, vehicle);
        if (!type) continue;
        const url = vehicleImageUrl(vehicleOf(type));
        expect(existsSync(publicFile(url)), `${service} + ${vehicle} → ${url}`).toBe(true);
      }
    }
  });

  it('draws the Moto Deportiva with the moto image and ships its glow', () => {
    expect(vehicleOf(rideDriverMarkerType('moto_deportiva', 'moto'))).toBe('moto');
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
    // Upright with the moto on a tilted map.
    expect(layer.layout?.['icon-pitch-alignment']).toBe('viewport');
  });

  it('is still added when the style has no such layer (mapbox-gl skips a layer with an unknown beforeId)', () => {
    expect(driverGlowLayer('moto_deportiva', false).beforeId).toBeUndefined();
  });

  it('keeps its proportion to the moto it sits under, whatever its file measures', () => {
    // The moto of the ride is 44 points long, and the Moto Deportiva 10 % more (TG-66).
    const moto = VEHICLE_MARKER_LENGTH.trip * 1.1;
    const side = readFileSync(publicFile(DRIVER_GLOW_IMAGE_URL)).readUInt32BE(16) / DRIVER_GLOW_PIXEL_RATIO;
    const size = driverGlowLayer('moto_deportiva', true).layer.layout?.['icon-size'] as number;
    // BOX_TO_MOTO_LENGTH of scripts/generate-moto-deportiva-glow.js; the file is rounded to whole pixels.
    const proportion = 1.4 / (37 / 48);
    expect(Math.abs((side * size) / moto / proportion - 1)).toBeLessThan(0.05);
  });

  it('follows the marker position and rotation', () => {
    expect(driverGlowFeature(-82.36, 23.13, 72)).toEqual({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [-82.36, 23.13] },
      properties: { heading: 72 },
    });
  });
});

/** A map with only the calls the glow makes, recording what it was asked. */
function fakeMap(opts: { labelLayer?: boolean; styleLoaded?: boolean; imageError?: boolean } = {}) {
  const sources = new Map<string, { data: unknown; setData: (d: unknown) => void }>();
  const layers: Array<{ id: string; beforeId?: string }> = [];
  const images = new Set<string>();
  let pendingLoad: (() => void) | null = null;
  const notLoaded = () => { if (opts.styleLoaded === false) throw new Error('Style is not done loading'); };
  const map = {
    getSource: (id: string) => sources.get(id),
    addSource: (id: string) => {
      notLoaded();
      const source = { data: null as unknown, setData(d: unknown) { source.data = d; } };
      sources.set(id, source);
    },
    removeSource: (id: string) => { sources.delete(id); },
    getLayer: (id: string) => (id === MAP_STYLE_FIRST_LABEL_LAYER_ID ? (opts.labelLayer ?? true) || undefined : layers.find((l) => l.id === id)),
    addLayer: (layer: { id: string }, beforeId?: string) => { notLoaded(); layers.push({ id: layer.id, beforeId }); },
    removeLayer: (id: string) => { layers.splice(layers.findIndex((l) => l.id === id), 1); },
    hasImage: (id: string) => images.has(id),
    addImage: (id: string, _image: unknown, options: { pixelRatio: number }) => { expect(options.pixelRatio).toBe(2); images.add(id); },
    loadImage: (url: string, cb: (error: Error | null, image?: unknown) => void) => {
      expect(url).toBe(DRIVER_GLOW_IMAGE_URL);
      pendingLoad = () => (opts.imageError ? cb(new Error('404')) : cb(null, { width: 140, height: 140 }));
    },
  };
  return {
    map: map as unknown as GlowMap,
    sources,
    layers,
    images,
    finishImageLoad: () => pendingLoad?.(),
  };
}

describe('adding and removing the glow on a map', () => {
  it('adds the source, then the layer under the labels once the PNG loads', () => {
    const f = fakeMap();
    addDriverGlow(f.map, 'moto_deportiva', vi.fn());
    expect(f.sources.has(DRIVER_GLOW_SOURCE_ID)).toBe(true);
    expect(f.layers).toEqual([]);
    f.finishImageLoad();
    expect(f.images.has(DRIVER_GLOW_IMAGE_ID)).toBe(true);
    expect(f.layers).toEqual([{ id: DRIVER_GLOW_LAYER_ID, beforeId: MAP_STYLE_FIRST_LABEL_LAYER_ID }]);
  });

  it('adds the layer on top when the style has no label layer', () => {
    const f = fakeMap({ labelLayer: false });
    addDriverGlow(f.map, 'moto_deportiva', vi.fn());
    f.finishImageLoad();
    expect(f.layers).toEqual([{ id: DRIVER_GLOW_LAYER_ID, beforeId: undefined }]);
  });

  it('does not add the layer after it was canceled (unmount mid-load)', () => {
    const f = fakeMap();
    const cancel = addDriverGlow(f.map, 'moto_deportiva', vi.fn());
    cancel();
    f.finishImageLoad();
    expect(f.layers).toEqual([]);
  });

  it('never throws into the page: a missing PNG or a style not ready only warns', () => {
    const warn = vi.fn();
    const missing = fakeMap({ imageError: true });
    addDriverGlow(missing.map, 'moto_deportiva', warn);
    expect(() => missing.finishImageLoad()).not.toThrow();
    expect(missing.layers).toEqual([]);

    const notReady = fakeMap({ styleLoaded: false });
    expect(() => addDriverGlow(notReady.map, 'moto_deportiva', warn)).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('moves with the marker, hides with null, and comes off the map', () => {
    const f = fakeMap();
    addDriverGlow(f.map, 'moto_deportiva', vi.fn());
    f.finishImageLoad();
    setDriverGlowPosition(f.map, { lng: -82.38, lat: 23.14, rotation: 90 });
    expect(f.sources.get(DRIVER_GLOW_SOURCE_ID)?.data).toEqual(driverGlowFeature(-82.38, 23.14, 90));
    setDriverGlowPosition(f.map, null);
    expect(f.sources.get(DRIVER_GLOW_SOURCE_ID)?.data).toEqual({ type: 'FeatureCollection', features: [] });
    removeDriverGlow(f.map, vi.fn());
    expect(f.layers).toEqual([]);
    expect(f.sources.has(DRIVER_GLOW_SOURCE_ID)).toBe(false);
    expect(() => removeDriverGlow(f.map, vi.fn())).not.toThrow();
  });
});
