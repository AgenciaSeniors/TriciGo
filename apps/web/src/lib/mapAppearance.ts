// ============================================================
// The maps follow the theme and the language of the page (TG-125).
//
// The Mapbox styles label places with name_en, so "Havana" showed in a page in
// Spanish, and the maps stayed light in the dark theme. Changing the style of a
// live map drops what we drew on it (the route, the nearby vehicles): those
// sources and layers are kept and drawn again on the new style.
// ============================================================

import type mapboxgl from 'mapbox-gl';
import { i18n } from '@tricigo/i18n';
import { MAP_STYLE_DARK, MAP_STYLE_LIGHT } from '@tricigo/utils';
import { resolveTheme, subscribeToTheme } from './webTheme';

/** The style for the theme on screen; `light` is what this map uses in light. */
export function pageMapStyle(light: string = MAP_STYLE_LIGHT): string {
  return resolveTheme() === 'dark' ? MAP_STYLE_DARK : light;
}

function labelLanguage(): 'es' | 'en' | 'pt' {
  if (i18n.language?.startsWith('en')) return 'en';
  if (i18n.language?.startsWith('pt')) return 'pt';
  return 'es';
}

/**
 * A text-field that reads `name_<lang>` where the style reads `name_en`. The
 * styles wrap it in a coalesce with the local `name`, so a place without a
 * translation keeps its Cuban name.
 */
export function localizeTextField(field: unknown, lang: string): unknown {
  if (!Array.isArray(field)) return field;
  if (field.length === 2 && field[0] === 'get' && /^name_(en|es|pt)$/.test(String(field[1]))) {
    return ['get', `name_${lang}`];
  }
  return field.map((part) => localizeTextField(part, lang));
}

function localizeLabels(map: mapboxgl.Map) {
  const lang = labelLanguage();
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.type !== 'symbol') continue;
    const field: unknown = layer.layout?.['text-field'];
    const localized = localizeTextField(field, lang);
    if (JSON.stringify(localized) !== JSON.stringify(field)) {
      map.setLayoutProperty(layer.id, 'text-field', localized as string);
    }
  }
}

interface FollowOptions {
  /** The style of this map in the light theme. */
  light?: string;
  /** The sources this map adds itself; their layers come back with them. */
  ownSources?: string[];
  /** The new style is loaded and our sources are back on it. */
  onStyleChanged?: () => void;
}

type GeoJsonData = Parameters<mapboxgl.GeoJSONSource['setData']>[0];

export interface MapAppearance {
  /** True while a new style downloads: nothing can be added to the map then. */
  isChanging: () => boolean;
  /**
   * Sets the data of one of `ownSources`. The map has no sources while a new
   * style downloads: what arrives then, or is cleared, comes back with the style.
   */
  setSourceData: (id: string, data: GeoJsonData) => void;
  stop: () => void;
}

/** Call it right after `new mapboxgl.Map({ style: pageMapStyle() })`, and stop() before remove(). */
export function followPageAppearance(
  map: mapboxgl.Map,
  { light = MAP_STYLE_LIGHT, ownSources = [], onStyleChanged }: FollowOptions = {},
): MapAppearance {
  let shown = pageMapStyle(light);
  let loaded = false;
  let kept: { sources: [string, mapboxgl.SourceSpecification][]; layers: mapboxgl.LayerSpecification[] } | null = null;

  const onStyleLoad = () => {
    loaded = true;
    localizeLabels(map);
    if (!kept) return;
    const { sources, layers } = kept;
    kept = null;
    for (const [id, source] of sources) if (!map.getSource(id)) map.addSource(id, source);
    for (const layer of layers) if (!map.getLayer(layer.id)) map.addLayer(layer);
    onStyleChanged?.();
  };

  const onTheme = () => {
    const next = pageMapStyle(light);
    if (next === shown) return;
    shown = next;
    // A second change before the first style loaded keeps the first copy: the
    // map has nothing of ours at that moment.
    if (loaded && !kept) {
      const style = map.getStyle();
      kept = {
        sources: Object.entries(style?.sources ?? {}).filter(([id]) => ownSources.includes(id)),
        layers: (style?.layers ?? []).filter((l) => typeof l.source === 'string' && ownSources.includes(l.source)),
      };
    }
    // diff: false, so 'style.load' always fires. Mapbox fills in the fonts, which
    // its type asks for.
    map.setStyle(next, { diff: false } as Parameters<mapboxgl.Map['setStyle']>[1]);
  };

  const onLanguage = () => {
    if (loaded && !kept) localizeLabels(map);
  };

  map.on('style.load', onStyleLoad);
  const unsubscribe = subscribeToTheme(onTheme);
  i18n.on('languageChanged', onLanguage);

  return {
    isChanging: () => kept !== null,
    setSourceData: (id, data) => {
      if (!kept) {
        map.getSource<mapboxgl.GeoJSONSource>(id)?.setData(data);
        return;
      }
      const entry = kept.sources.find(([keptId]) => keptId === id);
      if (entry) entry[1] = { ...entry[1], data } as mapboxgl.SourceSpecification;
    },
    stop: () => {
      map.off('style.load', onStyleLoad);
      unsubscribe();
      i18n.off('languageChanged', onLanguage);
    },
  };
}
