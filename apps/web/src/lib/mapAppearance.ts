// ============================================================
// The maps follow the theme and the language of the page (TG-125), and wear the
// brand's colours (TG-8).
//
// The base is Mapbox's light-v11 or dark-v11, painted again with mapBasePaint
// every time a style loads: the first one and the one of a new theme. The style
// stays Mapbox's own, so no Studio account is needed.
//
// The Mapbox styles label places with name_en, so "Havana" showed in a page in
// Spanish, and the maps stayed light in the dark theme. Changing the style of a
// live map drops what we drew on it (the route, the nearby vehicles): those
// sources and layers are kept and drawn again on the new style.
// ============================================================

import type mapboxgl from 'mapbox-gl';
import { i18n } from '@tricigo/i18n';
import { mapBasePaint, mapStyleFor, type MapThemeName } from '@tricigo/utils';
import { resolveTheme, subscribeToTheme } from './webTheme';

/** The theme of the maps is the one on screen. */
export function pageMapTheme(): MapThemeName {
  return resolveTheme();
}

/** The style every map of the web starts with. */
export function pageMapStyle(): string {
  return mapStyleFor(pageMapTheme());
}

type PaintMap = Pick<mapboxgl.Map, 'getLayer' | 'setPaintProperty'>;
type PaintName = Parameters<mapboxgl.Map['setPaintProperty']>[1];
type PaintValue = Parameters<mapboxgl.Map['setPaintProperty']>[2];

/** The brand's base colours over the layers the style already has. */
export function paintBaseMap(map: PaintMap, theme: MapThemeName): void {
  for (const { id, paint } of mapBasePaint(theme)) {
    // Mapbox can drop or rename a layer in its styles: the rest still gets its colour.
    if (!map.getLayer(id)) continue;
    for (const [name, value] of Object.entries(paint)) {
      // Without this, the map opens in Mapbox's greys and fades to ours.
      map.setPaintProperty(id, `${name}-transition` as PaintName, { duration: 0, delay: 0 } as PaintValue);
      map.setPaintProperty(id, name as PaintName, value as PaintValue);
    }
  }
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
  /** The sources this map adds itself; their layers come back with them. */
  ownSources?: string[];
  /**
   * The style of another theme is loaded and our sources are back on it, in the
   * colours they had: the map paints its own layers for `theme`.
   */
  onStyleChanged?: (theme: MapThemeName) => void;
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
  /** Asks again for the style of the theme on screen, after its download failed. */
  retry: () => void;
  stop: () => void;
}

/** Call it right after `new mapboxgl.Map({ style: pageMapStyle() })`, and stop() before remove(). */
export function followPageAppearance(
  map: mapboxgl.Map,
  { ownSources = [], onStyleChanged }: FollowOptions = {},
): MapAppearance {
  let shown = pageMapTheme();
  let loaded = false;
  let kept: { sources: [string, mapboxgl.SourceSpecification][]; layers: mapboxgl.LayerSpecification[] } | null = null;

  const onStyleLoad = () => {
    loaded = true;
    paintBaseMap(map, shown);
    localizeLabels(map);
    if (!kept) return;
    const { sources, layers } = kept;
    kept = null;
    for (const [id, source] of sources) if (!map.getSource(id)) map.addSource(id, source);
    for (const layer of layers) if (!map.getLayer(layer.id)) map.addLayer(layer);
    onStyleChanged?.(shown);
  };

  const download = () => {
    // diff: false, so 'style.load' always fires. Mapbox fills in the fonts, which
    // its type asks for.
    map.setStyle(mapStyleFor(shown), { diff: false } as Parameters<mapboxgl.Map['setStyle']>[1]);
  };

  const onTheme = () => {
    const next = pageMapTheme();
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
    download();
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
    retry: download,
    stop: () => {
      map.off('style.load', onStyleLoad);
      unsubscribe();
      i18n.off('languageChanged', onLanguage);
    },
  };
}
