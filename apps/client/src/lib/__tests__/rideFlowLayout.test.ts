import { describe, expect, it } from 'vitest';
import { RIDE_PANEL_END_MARGIN, rideFlowContentEndPadding, rideFlowScreenEdges } from '../rideFlowLayout';

// TG-71: "Listo" at the end of the ride showed cut in half, with a 34 pt band of
// background under it: the Screen reserved the home indicator and the list
// stopped above it.
describe('ride flow layout', () => {
  it('leaves the bottom edge to the content of the active and completed ride', () => {
    for (const step of ['active', 'completed']) {
      const edges = rideFlowScreenEdges(step);
      expect(edges).toBeDefined();
      expect(edges).not.toContain('bottom');
      expect(edges).toEqual(expect.arrayContaining(['top', 'left', 'right']));
    }
  });

  it('keeps all four edges for the other flow steps', () => {
    for (const step of ['idle', 'selecting', 'reviewing', 'searching']) {
      expect(rideFlowScreenEdges(step)).toBeUndefined();
    }
  });

  it('ends the content with the home indicator inset plus a margin', () => {
    expect(rideFlowContentEndPadding(34)).toBe(34 + RIDE_PANEL_END_MARGIN);
    expect(rideFlowContentEndPadding(0)).toBe(RIDE_PANEL_END_MARGIN);
    expect(rideFlowContentEndPadding(Number.NaN)).toBe(RIDE_PANEL_END_MARGIN);
    expect(rideFlowContentEndPadding(-5)).toBe(RIDE_PANEL_END_MARGIN);
  });
});
