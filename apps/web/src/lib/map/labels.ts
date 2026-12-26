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
    credits: t('web:map.credits', { defaultValue: 'Créditos del mapa' }),
  };
}

/** What Mapbox says over a map that shares the scroll of its page: it only knows English. */
function gestureNotices(t: Translate): [string, string][] {
  const mac = /(Mac|iPad)/i.test(navigator.userAgent);
  return [
    ['.mapboxgl-touch-pan-blocker', t('web:map.two_fingers', { defaultValue: 'Usa dos dedos para mover el mapa' })],
    ['.mapboxgl-scroll-zoom-blocker', mac
      ? t('web:map.wheel_cmd', { defaultValue: 'Usa ⌘ y la rueda para acercar el mapa' })
      : t('web:map.wheel_ctrl', { defaultValue: 'Usa Ctrl y la rueda para acercar el mapa' })],
  ];
}

/** Names the map and its buttons. `name` is what this map shows. */
export function nameMap(map: Pick<mapboxgl.Map, 'getCanvas' | 'getContainer'>, name: string, t: Translate): void {
  const canvas = map.getCanvas();
  canvas.setAttribute('role', 'region');
  canvas.setAttribute('aria-label', name);
  const { zoomIn, zoomOut, credits } = mapControlNames(t);
  for (const [notice, text] of gestureNotices(t)) {
    const el = map.getContainer().querySelector(notice);
    if (el) el.textContent = text;
  }
  for (const [button, label] of [
    ['.mapboxgl-ctrl-zoom-in', zoomIn], ['.mapboxgl-ctrl-zoom-out', zoomOut], ['.mapboxgl-ctrl-attrib-button', credits],
  ] as const) {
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
