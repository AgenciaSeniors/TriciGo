// ============================================================
// The vehicle markers as files (TG-8): every surface has every vehicle, and
// every PNG is the drawing of design/vehicle-markers at the size the code says.
//
// `vehicleIconSize()` turns points on screen into an `iconSize` with
// VEHICLE_ARTWORK_LENGTH. If a PNG gets an empty margin back, or is replaced
// by another drawing, a vehicle comes out small on the map and nothing fails.
// ============================================================

import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ServiceTypeSlug, VehicleType } from '@tricigo/types';
import { VEHICLE_ARTWORK_LENGTH } from '../mapBrand';
import {
  MAP_VEHICLES,
  driverMarkerLook,
  isMapVehicle,
  rideDriverMarkerType,
  serviceMarkerType,
  vehicleMarkerImage,
  type MapVehicle,
} from '../markers';
import { emptySides, findDrawing, renderMarker, type MarkerPixels } from '../../../../scripts/lib/vehicle-markers.mjs';

// Drawing takes no time on its own, and more than the usual 5 s on a CI runner busy with the other
// packages.
vi.setConfig({ testTimeout: 60_000 });

const ROOT = new URL('../../../../', import.meta.url);
const file = (path: string) => fileURLToPath(new URL(path, ROOT));
/** The SVG of a vehicle, or its PNG if that is what the family is drawn in. */
const drawing = (name: string) => findDrawing(file('design/vehicle-markers'), name);

// Records, so a service or a vehicle type added to the catalogue does not
// compile until it is listed here, and then has to have its marker.
const SERVICES: Record<ServiceTypeSlug, true> = {
  triciclo_basico: true,
  triciclo_premium: true,
  triciclo_cargo: true,
  moto_standard: true,
  moto_deportiva: true,
  auto_standard: true,
  auto_confort: true,
  bicicleta_envio: true,
  mensajeria: true,
};
const VEHICLE_TYPES: Record<VehicleType, true> = {
  triciclo: true,
  moto: true,
  auto: true,
  confort: true,
  bicicleta: true,
};
const services = Object.keys(SERVICES) as ServiceTypeSlug[];
const vehicleTypes = Object.keys(VEHICLE_TYPES) as VehicleType[];

// ------------------------------------------------------------
// The files
// ------------------------------------------------------------

interface MarkerFile {
  path: string;
  /** Key in VEHICLE_ARTWORK_LENGTH. */
  name: string;
  /** The drawing it is exported from. */
  drawing: MapVehicle;
  density: 1 | 2 | 3;
}

const DENSITIES = [['', 1], ['@2x', 2], ['@3x', 3]] as const;

/** In the apps the almendrón is `auto_clasico` (BUG-218), and `auto` is the same drawing. */
const APP_NAMES: [string, MapVehicle][] = [...MAP_VEHICLES.map((v): [string, MapVehicle] => [v, v]), ['auto_clasico', 'auto']];
const WEB_NAMES: [string, MapVehicle][] = MAP_VEHICLES.map((v) => [v, v]);

const inDirectory = (directory: string, names: [string, MapVehicle][]): MarkerFile[] =>
  names.flatMap(([name, source]) =>
    DENSITIES.map(([suffix, density]) => ({ path: `${directory}/${name}${suffix}.png`, name, drawing: source, density })));

const SURFACES: Record<string, { directory: string; files: MarkerFile[] }> = {
  'rider app': {
    directory: 'apps/client/assets/vehicles/markers',
    files: inDirectory('apps/client/assets/vehicles/markers', APP_NAMES),
  },
  'driver app': {
    directory: 'apps/driver/assets/vehicles/markers',
    files: inDirectory('apps/driver/assets/vehicles/markers', APP_NAMES),
  },
  web: {
    directory: 'apps/web/public/images/vehicles/markers',
    files: inDirectory('apps/web/public/images/vehicles/markers', WEB_NAMES),
  },
  // One file per vehicle, the 2x one, for a badge of 30 px or less. Its map
  // knows vehicle types only, never a service.
  panel: {
    directory: 'apps/admin/public/vehicles',
    files: vehicleTypes.map((v) => ({ path: `apps/admin/public/vehicles/${v}.png`, name: v, drawing: v, density: 2 })),
  },
};
const FILES = Object.values(SURFACES).flatMap((surface) => surface.files);

async function pixels(input: string | Buffer, density?: number): Promise<MarkerPixels> {
  const image = density === undefined ? sharp(input) : sharp(input, { density });
  const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** Empty rows and columns around the drawing. */
function margins({ data, width, height }: MarkerPixels) {
  let top = height;
  let bottom = -1;
  let left = width;
  let right = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!data[(y * width + x) * 4 + 3]) continue;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  return { top, bottom: height - 1 - bottom, left, right: width - 1 - right };
}

/** Mean difference per channel, 0 to 255, with the colour weighed by its alpha. */
function difference(a: MarkerPixels, b: MarkerPixels): number {
  let sum = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const alphaA = a.data[i + 3]!;
    const alphaB = b.data[i + 3]!;
    sum += Math.abs(alphaA - alphaB);
    for (let c = 0; c < 3; c += 1) sum += Math.abs((a.data[i + c]! * alphaA - b.data[i + c]! * alphaB) / 255);
  }
  return sum / a.data.length;
}

// ------------------------------------------------------------
// The list
// ------------------------------------------------------------

describe('the vehicles a map can draw', () => {
  it('has the marker of every service in the catalogue', () => {
    for (const service of services) {
      const { vehicle } = driverMarkerLook(serviceMarkerType(service));
      expect(isMapVehicle(vehicle), `${service} → ${vehicle}`).toBe(true);
    }
  });

  it('has the marker of every vehicle a driver can register, whatever the service', () => {
    for (const type of vehicleTypes) {
      expect(isMapVehicle(type), type).toBe(true);
      for (const service of services) {
        const { vehicle } = driverMarkerLook(rideDriverMarkerType(service, type));
        expect(isMapVehicle(vehicle), `${service} + ${type} → ${vehicle}`).toBe(true);
      }
    }
  });

  it('says how long the drawing of each one is', () => {
    for (const vehicle of MAP_VEHICLES) expect(VEHICLE_ARTWORK_LENGTH[vehicle], vehicle).toBeGreaterThan(0);
  });

  it('names the images the way the layers ask for them', () => {
    expect(MAP_VEHICLES.map(vehicleMarkerImage)).toEqual(MAP_VEHICLES.map((vehicle) => `marker-${vehicle}`));
  });

  it('does not take an unknown or missing type for a vehicle', () => {
    for (const type of ['', 'auto_clasico', 'moto_deportiva', 'camion', 'constructor', null, undefined]) {
      expect(isMapVehicle(type), String(type)).toBe(false);
    }
  });
});

// ------------------------------------------------------------
// The PNGs
// ------------------------------------------------------------

describe('the marker of each vehicle', () => {
  // A missing file fails in the test right below, not in every one of them.
  const onDisk = FILES.filter(({ path }) => existsSync(file(path)));

  for (const [surface, { directory, files }] of Object.entries(SURFACES)) {
    it(`${surface}: every vehicle has its files, and there is no other vehicle`, () => {
      const glow = /^moto_deportiva_glow(@\dx)?\.png$/;
      const found = readdirSync(file(directory)).filter((name) => !glow.test(name));
      expect(found.sort()).toEqual(files.map(({ path }) => path.slice(directory.length + 1)).sort());
    });
  }

  it('has no empty margin on any side', async () => {
    const withMargin: string[] = [];
    for (const { path } of onDisk) {
      const { top, right, bottom, left } = margins(await pixels(file(path)));
      if (top || right || bottom || left) withMargin.push(`${path}: ${top} top, ${right} right, ${bottom} bottom, ${left} left`);
    }
    expect(withMargin).toEqual([]);
  });

  it('is drawn as long as VEHICLE_ARTWORK_LENGTH says', async () => {
    const wrong: string[] = [];
    for (const { path, name, density } of onDisk) {
      const image = await pixels(file(path));
      const { top, bottom } = margins(image);
      const drawn = (image.height - top - bottom) / density;
      const declared = VEHICLE_ARTWORK_LENGTH[name]!;
      if (Math.abs(drawn - declared) > 0.5) wrong.push(`${path}: ${drawn} long, declared ${declared}`);
    }
    expect(wrong).toEqual([]);
  });

  it('is its drawing at that size: the three sizes come from one source', async () => {
    const different: string[] = [];
    for (const { path, drawing: source, density } of onDisk) {
      const png = await pixels(file(path));
      const fresh = await renderMarker(drawing(source), density);
      if (png.width !== fresh.width || png.height !== fresh.height) {
        different.push(`${path}: ${png.width}x${png.height}, and its drawing is ${fresh.width}x${fresh.height}`);
      } else if (difference(png, fresh) > 1) {
        different.push(`${path}: ${difference(png, fresh).toFixed(1)} per channel away from its drawing`);
      }
    }
    expect(different).toEqual([]);
  });
});

// ------------------------------------------------------------
// North
// ------------------------------------------------------------

describe('the drawings point north', () => {
  // The maps rotate a marker by its heading, so 0° has to be the nose up. Each
  // SVG marks its headlights with id="front"; the parcel has no front and the
  // maps never turn it. A PNG has no mark: look at it in the sheet.
  const inSvg = (vehicle: MapVehicle) => drawing(vehicle).endsWith('.svg');
  const turning = MAP_VEHICLES.filter((vehicle) => vehicle !== 'mensajeria');

  for (const vehicle of turning) {
    it.skipIf(!inSvg(vehicle))(`${vehicle}: the headlights are at the top, in the middle`, async () => {
      const svg = readFileSync(drawing(vehicle), 'utf8');
      const front = /<g id="front"[^>]*>[\s\S]*?<\/g>/.exec(svg)?.[0];
      const root = /<svg[^>]*>/.exec(svg)?.[0];
      expect(front, 'id="front"').toBeTruthy();
      const { data, width, height } = await pixels(Buffer.from(`${root}${front}</svg>`), 72 * 4);
      let mass = 0;
      let x = 0;
      let y = 0;
      for (let i = 0; i < width * height; i += 1) {
        const alpha = data[i * 4 + 3]!;
        mass += alpha;
        x += alpha * ((i % width) + 0.5);
        y += alpha * (Math.floor(i / width) + 0.5);
      }
      expect(mass).toBeGreaterThan(0);
      expect(y / mass / height).toBeLessThan(1 / 3);
      expect(x / mass / width).toBeCloseTo(0.5, 2);
    });
  }

  it.skipIf(!inSvg('mensajeria'))('the parcel has no front', () => {
    expect(readFileSync(drawing('mensajeria'), 'utf8')).not.toContain('id="front"');
  });
});

// ------------------------------------------------------------
// The approved style (TG-456)
// ------------------------------------------------------------

describe('the drawings are flat', () => {
  for (const vehicle of MAP_VEHICLES.filter((name) => drawing(name).endsWith('.svg'))) {
    it(`${vehicle}: plain fills only, and the outline in Trici Black`, () => {
      const svg = readFileSync(drawing(vehicle), 'utf8');
      expect(svg).not.toMatch(/gradient|<filter|<image|opacity|rgba?\(/i);
      expect(svg).toContain('#111111');
    });
  }
});

// ------------------------------------------------------------
// Another version of the drawings
// ------------------------------------------------------------

describe('a drawing somebody else made', () => {
  // The script takes any drawing with a transparent background, so the family
  // can change without touching code. This one is 300 x 600, off centre in a
  // canvas of 1024, black, with no rim.
  let folder = '';
  const shape = (extra = '') =>
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">${extra}<rect x="120" y="60" width="300" height="600" rx="40" fill="#111111"/></svg>`);

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'vehicle-markers-'));
    writeFileSync(join(folder, 'moto.png'), await sharp(shape()).png().toBuffer());
    writeFileSync(join(folder, 'auto.svg'), shape());
    writeFileSync(join(folder, 'confort.png'), await sharp(shape()).resize(200).png().toBuffer());
    writeFileSync(join(folder, 'triciclo.png'), await sharp(shape('<rect width="1024" height="1024" fill="#FFFFFF"/>')).png().toBuffer());
    writeFileSync(join(folder, 'bicicleta.png'), await sharp(shape()).png().toBuffer());
    writeFileSync(join(folder, 'bicicleta.svg'), shape());
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  for (const vehicle of ['moto', 'auto']) {
    it(`${vehicle === 'moto' ? 'a PNG' : 'an SVG'} comes out as long as the rest, centred, with no margin and with the white rim`, async () => {
      for (const density of [1, 2, 3]) {
        const marker = await renderMarker(findDrawing(folder, vehicle), density);
        expect(marker.height, `@${density}x`).toBe(48 * density);
        // Half as wide as long before the rim of 1.75 on every side: 22.25 + 3.5.
        expect(marker.width, `@${density}x`).toBe(26 * density);
        expect(emptySides(marker), `@${density}x`).toEqual([]);
        const { data, width, height } = marker;
        const at = (x: number, y: number) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
        expect(at(width / 2, height / 2), 'the middle').toEqual([17, 17, 17, 255]);
        const [red, green, blue] = at(width / 2, density - 1);
        expect(Math.min(red!, green!, blue!), 'the rim ahead').toBeGreaterThan(240);
        expect(at(0, 0)[3], 'the corner').toBeLessThan(128);
      }
    });
  }

  it('is refused, with the reason, when it cannot be a marker', async () => {
    expect(() => findDrawing(folder, 'mensajeria')).toThrow(/no mensajeria\.svg or mensajeria\.png/);
    expect(() => findDrawing(folder, 'bicicleta')).toThrow(/an SVG and a PNG/);
    await expect(renderMarker(join(folder, 'confort.png'), 3)).rejects.toThrow(/117 px long and needs 300/);
    await expect(renderMarker(join(folder, 'triciclo.png'), 3)).rejects.toThrow(/no transparent background/);
  });
});

// ------------------------------------------------------------
// The Moto Deportiva's glow
// ------------------------------------------------------------

describe('the glow of the Moto Deportiva (TG-66)', () => {
  // Drawn under the moto with the moto's icon size, so its proportion to the
  // moto is in the files. In the approved mockup the moto was 37 long and the
  // glow 70 across.
  const glows = [
    ...DENSITIES.map(([suffix]) => ['apps/client/assets/vehicles/markers', suffix] as const),
    ['apps/web/public/images/vehicles/markers', '@2x'] as const,
  ];

  for (const [directory, suffix] of glows) {
    it(`${directory}: moto_deportiva_glow${suffix}.png keeps the mockup's proportion to the moto`, async () => {
      const glow = await pixels(file(`${directory}/moto_deportiva_glow${suffix}.png`));
      const moto = await pixels(file(`${directory}/moto${suffix}.png`));
      const { top, bottom } = margins(moto);
      expect(glow.width).toBe(glow.height);
      expect(glow.width / (moto.height - top - bottom)).toBeGreaterThan(1.8);
      expect(glow.width / (moto.height - top - bottom)).toBeLessThan(2);
      // Strongest in the middle and gone at the edge: no border, no circle.
      const alphaAt = (x: number, y: number) => glow.data[(y * glow.width + x) * 4 + 3];
      expect(alphaAt(glow.width / 2, glow.height / 2)).toBeGreaterThan(95);
      expect(alphaAt(0, glow.height / 2)).toBe(0);
    });
  }
});
