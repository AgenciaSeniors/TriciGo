// ============================================================
// The drawing inside each vehicle PNG (TG-8).
//
// The size of a vehicle on the map is the size of its drawing, nose to tail,
// not of the PNG around it. The margins differ from one file to another (the
// car of the web is 24.5 px of drawing in a 48 px file, the tricycle 39), so
// they are measured in the browser: the same number then gives the same length
// for every vehicle, also after a PNG is replaced.
// ============================================================

import { driverMarkerLook, VEHICLE_ARTWORK_LENGTH } from '@tricigo/utils';

const FOLDER = '/images/vehicles/markers';
/** The web ships its markers at @2x. */
const FILE_PIXEL_RATIO = 2;
/** The vehicles that have a PNG on the web. */
const DRAWN = new Set(['triciclo', 'moto', 'auto', 'confort', 'bicicleta', 'mensajeria']);
const DEFAULT_VEHICLE = 'auto';
/** A box has no front: it is not turned. */
const WITHOUT_FRONT = new Set(['mensajeria']);

/** The vehicle drawn for a marker type (`moto_deportiva` is a moto over its glow). */
export function vehicleOf(markerType: string | null | undefined): string {
  const { vehicle } = driverMarkerLook(markerType, DEFAULT_VEHICLE);
  return DRAWN.has(vehicle) ? vehicle : DEFAULT_VEHICLE;
}

export function vehicleTurns(markerType: string | null | undefined): boolean {
  return !WITHOUT_FRONT.has(vehicleOf(markerType));
}

export function vehicleImageUrl(vehicle: string): string {
  return `${FOLDER}/${vehicle}@${FILE_PIXEL_RATIO}x.png`;
}

export interface VehicleArt {
  url: string;
  image: HTMLImageElement;
  /** Size of the file and of the drawing inside it, in pixels of the file. */
  file: { width: number; height: number };
  ink: { x: number; y: number; width: number; height: number };
}

type Box = VehicleArt['ink'];

/** The smallest box with everything that is drawn. Fainter than this is a shadow's edge. */
const DRAWN_ALPHA = 24;

export function inkBox(rgba: ArrayLike<number>, width: number, height: number): Box | null {
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3]! < DRAWN_ALPHA) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** What mapBrand.ts says of the file, for a browser that does not let us read a canvas. */
function expectedInk(vehicle: string, width: number, height: number): Box {
  const length = Math.min(height, (VEHICLE_ARTWORK_LENGTH[vehicle] ?? height / FILE_PIXEL_RATIO) * FILE_PIXEL_RATIO);
  return { x: 0, y: (height - length) / 2, width, height: length };
}

function measure(vehicle: string, image: HTMLImageElement): Box {
  const { naturalWidth: width, naturalHeight: height } = image;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context?.drawImage(image, 0, 0);
    const box = context && inkBox(context.getImageData(0, 0, width, height).data, width, height);
    // Firefox against fingerprinting answers with noise all over the canvas.
    if (box && (box.width < width || box.height < height)) return box;
  } catch {
    // No canvas: the known size.
  }
  return expectedInk(vehicle, width, height);
}

const loading = new Map<string, Promise<VehicleArt>>();

/** Downloads and measures a vehicle once per page. A failed download is tried again next time. */
export function loadVehicleArt(vehicle: string): Promise<VehicleArt> {
  const known = loading.get(vehicle);
  if (known) return known;
  const art = new Promise<VehicleArt>((resolve, reject) => {
    const image = new Image();
    const url = vehicleImageUrl(vehicle);
    image.onload = () => resolve({
      url,
      image,
      file: { width: image.naturalWidth, height: image.naturalHeight },
      ink: measure(vehicle, image),
    });
    image.onerror = () => {
      loading.delete(vehicle);
      reject(new Error(`${url} did not load`));
    };
    image.src = url;
  });
  loading.set(vehicle, art);
  return art;
}

/** The drawing alone, `lengthPx` long, centred in its element: it turns around its own middle. */
export function paintArt(el: HTMLElement, { url, file, ink }: VehicleArt, lengthPx: number): void {
  const scale = lengthPx / ink.height;
  const px = (n: number) => `${Math.round(n * scale * 100) / 100}px`;
  el.style.width = px(ink.width);
  el.style.height = px(ink.height);
  el.style.backgroundImage = `url("${url}")`;
  el.style.backgroundSize = `${px(file.width)} ${px(file.height)}`;
  el.style.backgroundPosition = `${px(-ink.x)} ${px(-ink.y)}`;
}

/** The drawing alone as an image for a map layer, and the ratio that makes it `lengthPx` long. */
export function artForLayer({ image, ink }: VehicleArt, lengthPx: number): { image: ImageData; pixelRatio: number } | null {
  const width = Math.round(ink.width);
  const height = Math.round(ink.height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, ink.x, ink.y, ink.width, ink.height, 0, 0, width, height);
  return { image: context.getImageData(0, 0, width, height), pixelRatio: height / lengthPx };
}
