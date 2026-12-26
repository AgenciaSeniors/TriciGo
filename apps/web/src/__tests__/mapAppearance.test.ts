// The maps follow the theme and the language of the page (TG-125).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type mapboxgl from 'mapbox-gl';
import { i18n } from '@tricigo/i18n';
import { MAP_STYLE_DARK, MAP_STYLE_LIGHT, MAP_THEME, mapBasePaint, type MapThemeName } from '@tricigo/utils';
import { followPageAppearance, localizeTextField, pageMapStyle, paintBaseMap } from '@/lib/mapAppearance';
import { setThemePreference } from '@/lib/webTheme';

// The text-field of light-v11 and dark-v11 (settlements and airports).
const NAME = ['coalesce', ['get', 'name_en'], ['get', 'name']];
const AIRPORT = ['step', ['get', 'sizerank'], ['case', ['has', 'ref'], ['concat', ['get', 'ref'], ' -\n', NAME], NAME], 15, ['get', 'ref']];

type Layer = { id: string; type: string; source?: string; layout?: Record<string, unknown>; paint?: Record<string, unknown> };

/** What followPageAppearance uses of a map: a style that loads when the test says so. */
function fakeMap() {
  const handlers = new Set<() => void>();
  let sources: Record<string, unknown> = {};
  let layers: Layer[] = [];
  const map = {
    on: (_: string, fn: () => void) => handlers.add(fn),
    off: (_: string, fn: () => void) => handlers.delete(fn),
    getStyle: () => ({ sources, layers }),
    getSource: (id: string) => sources[id],
    getLayer: (id: string) => layers.find((l) => l.id === id),
    addSource: (id: string, source: unknown) => { sources[id] = source; },
    addLayer: (layer: Layer) => { layers.push(layer); },
    setLayoutProperty: (id: string, key: string, value: unknown) => {
      const layer = layers.find((l) => l.id === id)!;
      layer.layout = { ...layer.layout, [key]: value };
    },
    setPaintProperty: (id: string, key: string, value: unknown) => {
      const layer = layers.find((l) => l.id === id);
      if (!layer) throw new Error(`The layer '${id}' does not exist in the map's style`);
      layer.paint = { ...layer.paint, [key]: value };
    },
    setStyle: vi.fn((_url: string) => { sources = {}; layers = []; }),
  };
  const loadStyle = () => {
    sources = { composite: {} };
    layers = [
      { id: 'land', type: 'background' },
      { id: 'road-simple', type: 'line', source: 'composite' },
      { id: 'settlement-major-label', type: 'symbol', source: 'composite', layout: { 'text-field': NAME } },
    ];
    handlers.forEach((fn) => fn());
  };
  return { map, loadStyle, handlers, as: map as unknown as mapboxgl.Map };
}

beforeEach(() => setThemePreference('light'));
afterEach(async () => {
  setThemePreference('system');
  await i18n.changeLanguage('es');
});

describe('labels', () => {
  it('reads the Spanish name, also nested, and keeps the local name as the fallback', () => {
    expect(localizeTextField(NAME, 'es')).toEqual(['coalesce', ['get', 'name_es'], ['get', 'name']]);
    expect(JSON.stringify(localizeTextField(AIRPORT, 'es'))).not.toContain('name_en');
    expect(localizeTextField(['get', 'ref'], 'es')).toEqual(['get', 'ref']);
  });

  it('follows the language of the page', async () => {
    const { map, loadStyle, as } = fakeMap();
    const appearance = followPageAppearance(as);
    loadStyle();
    const field = () => JSON.stringify(map.getLayer('settlement-major-label')!.layout!['text-field']);
    expect(field()).toContain('name_es');
    await i18n.changeLanguage('pt');
    expect(field()).toContain('name_pt');
    appearance.stop();
  });
});

describe('theme', () => {
  it('starts with the style of the theme', () => {
    expect(pageMapStyle()).toBe(MAP_STYLE_LIGHT);
    setThemePreference('dark');
    expect(pageMapStyle()).toBe(MAP_STYLE_DARK);
  });

  it('a change keeps the route, even when the theme changes twice before the style loads', () => {
    const { map, loadStyle, handlers, as } = fakeMap();
    const onStyleChanged = vi.fn();
    const appearance = followPageAppearance(as, { ownSources: ['route'], onStyleChanged });
    loadStyle();
    const route = { type: 'geojson', data: 'the route' };
    map.addSource('route', route);
    map.addLayer({ id: 'route-line', type: 'line', source: 'route' });

    setThemePreference('dark');
    expect(map.setStyle).toHaveBeenLastCalledWith(MAP_STYLE_DARK, { diff: false });
    expect(appearance.isChanging()).toBe(true);
    setThemePreference('light');
    setThemePreference('dark');
    expect(onStyleChanged).not.toHaveBeenCalled();

    loadStyle();
    expect(map.getSource('route')).toBe(route);
    expect(map.getLayer('route-line')).toBeDefined();
    expect(appearance.isChanging()).toBe(false);
    // The map paints its own layers for the theme that is on screen.
    expect(onStyleChanged.mock.calls).toEqual([['dark']]);

    const calls = map.setStyle.mock.calls.length;
    appearance.stop();
    setThemePreference('light');
    expect(map.setStyle).toHaveBeenCalledTimes(calls);
    expect(handlers.size).toBe(0);
  });

  it('data set while a style downloads replaces what the map had', () => {
    const { map, loadStyle, as } = fakeMap();
    const appearance = followPageAppearance(as, { ownSources: ['route', 'approach'] });
    loadStyle();
    map.addSource('route', { type: 'geojson', data: 'old route' });
    map.addSource('approach', { type: 'geojson', data: 'old approach' });
    const empty = { type: 'FeatureCollection' as const, features: [] };

    setThemePreference('dark');
    appearance.setSourceData('route', 'first');
    appearance.setSourceData('route', 'last');
    setThemePreference('light');
    appearance.setSourceData('approach', empty);
    loadStyle();
    expect(map.getSource('route')).toEqual({ type: 'geojson', data: 'last' });
    expect(map.getSource('approach')).toEqual({ type: 'geojson', data: empty });

    // With the style there, it goes straight to the map.
    const setData = vi.fn();
    map.addSource('route', { setData });
    appearance.setSourceData('route', 'now');
    expect(setData).toHaveBeenCalledWith('now');
    appearance.stop();
  });
});

describe('the base in the colours of the brand (TG-8)', () => {
  const baseOf = (map: ReturnType<typeof fakeMap>['map']) => ({
    land: map.getLayer('land')!.paint?.['background-color'],
    streets: map.getLayer('road-simple')!.paint?.['line-color'],
    names: map.getLayer('settlement-major-label')!.paint?.['text-color'],
  });
  const expected = (theme: MapThemeName) => {
    const paintOf = (id: string) => mapBasePaint(theme).find((l) => l.id === id)!.paint;
    return { land: MAP_THEME[theme].base.land, streets: paintOf('road-simple')['line-color'], names: MAP_THEME[theme].base.labelStrong };
  };

  it('is painted over the first style and over the one of a new theme', () => {
    const { map, loadStyle, as } = fakeMap();
    const appearance = followPageAppearance(as);
    loadStyle();
    expect(baseOf(map)).toEqual(expected('light'));
    setThemePreference('dark');
    loadStyle();
    expect(baseOf(map)).toEqual(expected('dark'));
    // Without a fade from Mapbox's greys.
    expect(map.getLayer('land')!.paint?.['background-color-transition']).toEqual({ duration: 0, delay: 0 });
    appearance.stop();
  });

  it('a layer that a style does not have is skipped, and the rest get their colour', () => {
    const { map, loadStyle } = fakeMap();
    loadStyle();
    expect(() => paintBaseMap(map as never, 'light')).not.toThrow();
    expect(map.getLayer('water')).toBeUndefined();
    expect(baseOf(map)).toEqual(expected('light'));
  });

  it('the download of a style that failed can be asked for again', () => {
    const { map, loadStyle, as } = fakeMap();
    const appearance = followPageAppearance(as);
    appearance.retry();
    expect(map.setStyle).toHaveBeenLastCalledWith(MAP_STYLE_LIGHT, { diff: false });
    loadStyle();
    expect(baseOf(map)).toEqual(expected('light'));
    appearance.stop();
  });
});
