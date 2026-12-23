import { describe, expect, it, vi } from 'vitest';
import { MAPBOX_LOGO_WIDTH, MAP_ORNAMENT_MARGIN, mapboxOrnaments, mapboxWebOrnaments, overlayFitsOverMap } from '../mapOrnaments';

describe('mapboxOrnaments (TG-8)', () => {
  it('turns the logo and the attribution on, bottom-left, side by side', () => {
    expect(mapboxOrnaments()).toEqual({
      logoEnabled: true,
      attributionEnabled: true,
      logoPosition: { bottom: MAP_ORNAMENT_MARGIN, left: MAP_ORNAMENT_MARGIN },
      attributionPosition: { bottom: MAP_ORNAMENT_MARGIN, left: MAP_ORNAMENT_MARGIN + MAPBOX_LOGO_WIDTH },
    });
  });

  it('sits just above what covers the bottom of the map', () => {
    const o = mapboxOrnaments(212.5);
    expect(o.logoPosition.bottom).toBe(220.5);
    expect(o.attributionPosition.bottom).toBe(220.5);
  });

  it('treats a missing or negative height as nothing covering the map', () => {
    expect(mapboxOrnaments(Number.NaN).logoPosition.bottom).toBe(MAP_ORNAMENT_MARGIN);
    expect(mapboxOrnaments(-40).logoPosition.bottom).toBe(MAP_ORNAMENT_MARGIN);
  });
});

describe('mapboxWebOrnaments (TG-8)', () => {
  it('moves the logo and adds one compact attribution in the same corner', () => {
    const web = mapboxWebOrnaments('bottom-left');
    // The default control is turned off because ours replaces it, in the logo's corner.
    expect(web.options.attributionControl).toBe(false);
    expect(web.options.logoPosition).toBe('bottom-left');
    const addControl = vi.fn();
    class AttributionControl { constructor(public options: { compact: boolean }) {} }
    web.addTo({ addControl }, { AttributionControl });
    expect(addControl).toHaveBeenCalledTimes(1);
    const [control, corner] = addControl.mock.calls[0]!;
    expect(control).toBeInstanceOf(AttributionControl);
    expect((control as AttributionControl).options).toEqual({ compact: true });
    expect(corner).toBe('bottom-left');
  });

  it('defaults to the top-left corner', () => {
    expect(mapboxWebOrnaments().options.logoPosition).toBe('top-left');
  });
});

describe('overlayFitsOverMap (TG8-04)', () => {
  it('a banner fits over the map only while it leaves the strip and the control’s room', () => {
    // A 256 pt map with "Recentrar" (14 + 44 pt) over the banner.
    expect(overlayFitsOverMap(256, 193, 58)).toBe(true);
    expect(overlayFitsOverMap(256, 199, 58)).toBe(false);
    expect(overlayFitsOverMap(256, 241, 58)).toBe(false);
    // Without a control the strip is the need.
    expect(overlayFitsOverMap(256, 212)).toBe(true);
    expect(overlayFitsOverMap(256, 213)).toBe(false);
    // Not measured: it stays where it is.
    expect(overlayFitsOverMap(null, 300)).toBe(true);
    expect(overlayFitsOverMap(0, 300)).toBe(true);
  });
});
