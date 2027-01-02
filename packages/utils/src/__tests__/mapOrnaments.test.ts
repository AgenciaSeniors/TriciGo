import { describe, expect, it, vi } from 'vitest';
import { MAPBOX_LOGO_WIDTH, MAP_ORNAMENT_MARGIN, mapboxOrnaments, mapboxWebOrnaments } from '../mapOrnaments';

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

  it('one corner for each, when the page lifts both by its own CSS (the web)', () => {
    const web = mapboxWebOrnaments({ logo: 'bottom-left', attribution: 'bottom-right' });
    expect(web.options).toEqual({ attributionControl: false, logoPosition: 'bottom-left' });
    const addControl = vi.fn();
    web.addTo({ addControl }, { AttributionControl: class { constructor(public options: { compact: boolean }) {} } });
    expect(addControl.mock.calls.map(([, corner]) => corner)).toEqual(['bottom-right']);
  });

  it('defaults to the bottom-left corner, like the phone', () => {
    expect(mapboxWebOrnaments().options.logoPosition).toBe('bottom-left');
  });
});
