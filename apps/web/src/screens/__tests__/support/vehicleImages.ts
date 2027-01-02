// jsdom does not download images and has no canvas. This answers for the PNGs of
// the vehicles (96 × 96), when the test says so, with a drawing 80 px long in the
// middle of the file.

import { act } from 'react';
import { vi } from 'vitest';

export const FILE_PX = 96;
export const DRAWING_PX = 80;

export const downloads: { url: string; done: () => void; fail: () => void }[] = [];

class FakeImage {
  naturalWidth = FILE_PX;
  naturalHeight = FILE_PX;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(url: string) {
    downloads.push({ url, done: () => this.onload?.(), fail: () => this.onerror?.() });
  }
}

/** Before each test that needs the drawings. Undone by vi.unstubAllGlobals and vi.restoreAllMocks. */
export function stubVehicleImages(): void {
  // A page downloads each drawing once: one left halfway would never come for the next test.
  for (const { fail } of downloads.splice(0)) fail();
  vi.stubGlobal('Image', FakeImage);
  const top = (FILE_PX - DRAWING_PX) / 2;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return {
      drawImage: () => undefined,
      getImageData: (_x: number, _y: number, width: number, height: number) => {
        const data = new Uint8ClampedArray(width * height * 4);
        // The whole file is asked for to measure it; a cut of it, to draw it.
        if (width === FILE_PX && height === FILE_PX) {
          for (let y = top; y < top + DRAWING_PX; y++) for (let x = 32; x < 64; x++) data[(y * width + x) * 4 + 3] = 255;
        }
        return { width, height, data };
      },
    } as never;
  });
}

/** Every download that is waiting ends. */
export const finishDownloads = (how: 'done' | 'fail' = 'done') => act(async () => {
  for (const download of downloads.splice(0)) download[how]();
});
