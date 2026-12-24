// The square of a photo that becomes the avatar (TG-17), without a DOM.
//
// One unit is the short side of the photo, which fills the frame at zoom 1. So
// nothing here depends on how many pixels the frame has on this screen.

export interface PhotoSize { w: number; h: number }

export interface CropView {
  /** How far the middle of the frame is from the middle of the photo. */
  x: number;
  y: number;
  zoom: number;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 3;
export const WHOLE_PHOTO: CropView = { x: 0, y: 0, zoom: MIN_ZOOM };

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
/** `+ 0` turns a -0 into 0. */
const within = (value: number, limit: number) => clamp(value, -limit, limit) + 0;

/** The view with nothing but photo inside the frame. */
export function insidePhoto(photo: PhotoSize, view: CropView): CropView {
  const short = Math.min(photo.w, photo.h);
  const zoom = clamp(view.zoom, MIN_ZOOM, MAX_ZOOM);
  return {
    x: within(view.x, (photo.w / short - 1 / zoom) / 2),
    y: within(view.y, (photo.h / short - 1 / zoom) / 2),
    zoom,
  };
}

/**
 * Moves the photo by a part of the frame (0.1 is a tenth of its side) and scales
 * the zoom. `from` is where it was held, from the middle of the frame: what is
 * under the fingers stays under them.
 */
export function movePhoto(photo: PhotoSize, view: CropView, by: { x: number; y: number }, scale = 1, from = { x: 0, y: 0 }): CropView {
  const zoom = clamp(view.zoom * scale, MIN_ZOOM, MAX_ZOOM);
  return insidePhoto(photo, {
    x: view.x + from.x / view.zoom - (from.x + by.x) / zoom,
    y: view.y + from.y / view.zoom - (from.y + by.y) / zoom,
    zoom,
  });
}

/** Where the photo goes, in parts of the frame. */
export function photoBox(photo: PhotoSize, view: CropView) {
  const short = Math.min(photo.w, photo.h);
  const width = (photo.w / short) * view.zoom;
  const height = (photo.h / short) * view.zoom;
  return {
    width,
    height,
    left: 0.5 - width / 2 - view.x * view.zoom,
    top: 0.5 - height / 2 - view.y * view.zoom,
  };
}

/** The square inside the frame, in the photo's own pixels. */
export function cropSquare(photo: PhotoSize, view: CropView) {
  const short = Math.min(photo.w, photo.h);
  const side = short / view.zoom;
  return {
    x: clamp(photo.w / 2 + view.x * short - side / 2, 0, photo.w - side),
    y: clamp(photo.h / 2 + view.y * short - side / 2, 0, photo.h - side),
    side,
  };
}
