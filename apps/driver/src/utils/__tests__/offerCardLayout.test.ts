import { describe, expect, it } from 'vitest';
import { stackOfferActions } from '../offerCardLayout';

describe('stackOfferActions (TG-109)', () => {
  it('never at the normal text size, whatever the phone', () => {
    for (const width of [280, 320, 360, 393, 412, 600]) expect(stackOfferActions(width, 1), `${width}`).toBe(false);
  });

  // «No me sirve» does not shrink: side by side it left «Aceptar viaje» what remained, 50 dp at
  // 360 dp and 200 %. The widths are Inter's, measured in Chromium.
  it.each([
    [320, 1.15, true], [320, 1.3, true], [360, 1.15, false], [360, 1.3, true], [360, 1.5, true], [360, 2, true],
    [393, 1.3, false], [393, 1.5, true], [393, 2, true], [600, 2, false],
  ])('%s dp at %s: %s', (width, fontScale, stacked) => {
    expect(stackOfferActions(width, fontScale)).toBe(stacked);
  });
});
