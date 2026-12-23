// ============================================================
// What a screen reader says of a map (TG-8).
//
// Mapbox names its own parts in English, once, when they are added. These are
// the texts of the page, put again when the language changes.
// ============================================================

import type mapboxgl from 'mapbox-gl';

type Translate = (key: string, options: { defaultValue: string }) => string;

export function mapControlNames(t: Translate) {
  return {
    zoomIn: t('web:map.zoom_in', { defaultValue: 'Acercar el mapa' }),
    zoomOut: t('web:map.zoom_out', { defaultValue: 'Alejar el mapa' }),
  };
}

/** Names the map and its zoom buttons. `name` is what this map shows. */
export function nameMap(map: Pick<mapboxgl.Map, 'getCanvas' | 'getContainer'>, name: string, t: Translate): void {
  const canvas = map.getCanvas();
  canvas.setAttribute('role', 'region');
  canvas.setAttribute('aria-label', name);
  const { zoomIn, zoomOut } = mapControlNames(t);
  for (const [button, label] of [['.mapboxgl-ctrl-zoom-in', zoomIn], ['.mapboxgl-ctrl-zoom-out', zoomOut]] as const) {
    const el = map.getContainer().querySelector<HTMLElement>(button);
    if (!el) continue;
    el.setAttribute('aria-label', label);
    const icon = el.querySelector('.mapboxgl-ctrl-icon');
    if (icon) {
      icon.setAttribute('title', label);
      icon.setAttribute('aria-hidden', 'true');
    }
  }
}
