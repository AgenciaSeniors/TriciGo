import { describe, expect, it } from 'vitest';
import { cropSquare, insidePhoto, movePhoto, photoBox, WHOLE_PHOTO } from '@/lib/photoCrop';

const WIDE = { w: 4000, h: 2000 };
const TALL = { w: 900, h: 1600 };

describe('the square of the photo', () => {
  it('starts in the middle, with the short side filling the frame', () => {
    expect(cropSquare(WIDE, WHOLE_PHOTO)).toEqual({ x: 1000, y: 0, side: 2000 });
    expect(cropSquare(TALL, WHOLE_PHOTO)).toEqual({ x: 0, y: 350, side: 900 });
    expect(photoBox(WIDE, WHOLE_PHOTO)).toEqual({ width: 2, height: 1, left: -0.5, top: 0 });
  });

  it('dragging the photo to the right shows what is at its left', () => {
    const view = movePhoto(WIDE, WHOLE_PHOTO, { x: 0.25, y: 0 });
    expect(photoBox(WIDE, view).left).toBeCloseTo(-0.25);
    expect(cropSquare(WIDE, view)).toEqual({ x: 500, y: 0, side: 2000 });
  });

  it('never shows something that is not the photo', () => {
    for (const photo of [WIDE, TALL, { w: 500, h: 500 }]) {
      for (const zoom of [1, 1.7, 3]) {
        for (const by of [{ x: 9, y: 9 }, { x: -9, y: -9 }, { x: 9, y: -9 }]) {
          const view = movePhoto(photo, { x: 0, y: 0, zoom }, by);
          const box = photoBox(photo, view);
          expect(box.left).toBeLessThanOrEqual(1e-9);
          expect(box.top).toBeLessThanOrEqual(1e-9);
          expect(box.left + box.width).toBeGreaterThanOrEqual(1 - 1e-9);
          expect(box.top + box.height).toBeGreaterThanOrEqual(1 - 1e-9);
          const { x, y, side } = cropSquare(photo, view);
          expect(x).toBeGreaterThanOrEqual(0);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(x + side).toBeLessThanOrEqual(photo.w + 1e-9);
          expect(y + side).toBeLessThanOrEqual(photo.h + 1e-9);
        }
      }
    }
  });

  it('what is in the middle stays in the middle when the zoom changes', () => {
    const middle = (view: typeof WHOLE_PHOTO) => {
      const { x, y, side } = cropSquare(WIDE, view);
      return [x + side / 2, y + side / 2];
    };
    const near = movePhoto(WIDE, { x: 0, y: 0, zoom: 2 }, { x: 0.5, y: 0.2 });
    const far = insidePhoto(WIDE, { ...near, zoom: 3 });
    expect(middle(far)[0]).toBeCloseTo(middle(near)[0]!);
    expect(middle(far)[1]).toBeCloseTo(middle(near)[1]!);
  });

  it('zooming out brings back a photo that was at its edge', () => {
    const corner = movePhoto(WIDE, { x: 0, y: 0, zoom: 3 }, { x: 9, y: 9 });
    expect(cropSquare(WIDE, insidePhoto(WIDE, { ...corner, zoom: 1 }))).toEqual({ x: 0, y: 0, side: 2000 });
  });

  it('a pinch cannot pass the ends of the zoom', () => {
    expect(movePhoto(WIDE, WHOLE_PHOTO, { x: 0, y: 0 }, 40).zoom).toBe(3);
    expect(movePhoto(WIDE, { x: 0, y: 0, zoom: 2 }, { x: 0, y: 0 }, 0.01).zoom).toBe(1);
  });
});
