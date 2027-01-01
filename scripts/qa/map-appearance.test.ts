// TG-8 D21 design samples from #1568 at f0acc669. No map SDK or tile requests.
import { describe, expect, it } from 'vitest';
import { blend, contrast } from '../../apps/client/src/__tests__/contrast';
import { colors } from '../../packages/theme/src/colors';

const { black, white, orange } = colors.brand;
const legacyOpacity = 0.75; // ROUTE.main at 757db753, retained as a negative control
const routeOpacity = 1;

const themes = [
  {
    name: 'light',
    surfaces: {
      land: '#F4F4F2',
      water: '#D5DADF',
      building: '#EAEAE7',
      park: '#E6E8E1',
      roadEdge: '#DCDCD8',
      street: '#FFFFFF',
      arterial: '#FFFFFF',
    },
    sampleLabel: '#737373',
    label: colors.neutral[600],
    casing: colors.primary[900],
    pickup: black,
    dotAndRim: white,
  },
  {
    name: 'dark',
    surfaces: {
      land: '#14141F',
      water: '#0B0B14',
      building: '#1B1B2A',
      park: '#181826',
      roadEdge: '#0D0D1A',
      street: '#2A2A3D',
      arterial: '#34344A',
    },
    sampleLabel: '#8A8A9A',
    label: colors.neutral[400],
    casing: colors.primary[950],
    pickup: white,
    dotAndRim: black,
  },
];

for (const theme of themes) {
  const { surfaces, label, casing, pickup, dotAndRim } = theme;
  const core = blend(orange, routeOpacity, casing);
  const backgrounds = Object.entries(surfaces);
  describe(`Base A · ${theme.name}`, () => {
    it('reproduces label failures in the proposal and the risk of a color-only route swap', () => {
      const worstLabelSurface = theme.name === 'light' ? surfaces.water : surfaces.arterial;
      expect(contrast(theme.sampleLabel, worstLabelSurface)).toBeLessThan(4.5);
      const faded = blend(orange, legacyOpacity, surfaces.street);
      expect(contrast(faded, surfaces.street)).toBeLessThan(3);
    });

    it.each(backgrounds)('keeps small labels legible on %s', (_, surface) => {
      expect(contrast(label, surface)).toBeGreaterThanOrEqual(4.5);
    });

    it('keeps the solid route and the orange dashes distinct from their casing', () => {
      expect(contrast(core, casing)).toBeGreaterThanOrEqual(3);
    });

    it.each(backgrounds)('keeps the route silhouette visible on %s', (_, surface) => {
      // The light map needs the dark edge. The dark map needs the bright center.
      const signal = theme.name === 'light' ? casing : core;
      expect(contrast(signal, surface)).toBeGreaterThanOrEqual(3);
    });

    it('keeps the pickup dot and rim distinct from the disc', () => {
      expect(contrast(dotAndRim, pickup)).toBeGreaterThanOrEqual(3);
    });

    it.each(backgrounds)('keeps the pickup disc visible on %s', (_, surface) => {
      expect(contrast(pickup, surface)).toBeGreaterThanOrEqual(3);
    });

    it('separates pickup from the two route layers at a junction', () => {
      expect(contrast(pickup, core)).toBeGreaterThanOrEqual(3);
      // The black disc relies on the white rim where it crosses a dark casing.
      const boundary = theme.name === 'light' ? dotAndRim : pickup;
      expect(contrast(boundary, casing)).toBeGreaterThanOrEqual(3);
    });
  });
}
