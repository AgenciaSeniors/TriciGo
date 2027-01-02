// ============================================================
// The pins of the web's maps (TG-8), one look on the four of them.
//
// Pickup: the black disc with a white dot, the other way round in dark.
// Destination: the orange drop of the brand. A stop: its number in black on
// orange. The person: a neutral dot, so it never reads as a vehicle. Home and
// work: the neutral disc with their icon. No blue and no green.
//
// Elements for mapboxgl.Marker, built without HTML from outside: a name typed
// by the person only ever goes in as text. The look is in map.css and the
// colours come from theme.ts.
// ============================================================

import { DROPOFF_PIN_SVG } from './dropoffPin';

/** `label` is what a screen reader says: Mapbox says "Map marker", in English, without one. */
function mark(className: string, label: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  labelMarker(el, label);
  return el;
}

export function labelMarker(el: HTMLElement, label: string): void {
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', label);
}

/** Centred on its point. */
export function pickupMarker(label: string): HTMLDivElement {
  return mark('map-pickup', label);
}

/** Its tip is on the point: anchor it by the bottom. */
export function dropoffMarker(label: string): HTMLDivElement {
  const el = mark('map-dropoff', label);
  el.innerHTML = DROPOFF_PIN_SVG;
  return el;
}

/** Diameter of a stop, in points. */
export const STOP_MARKER_SIZE = 30;

/** Centred on its point. `number` counts the stops of the trip from 1. */
export function stopMarker(number: number, label: string): HTMLDivElement {
  const el = mark('map-stop', label);
  el.textContent = String(number);
  return el;
}

/** Centred on its point. */
export function selfMarker(label: string): HTMLDivElement {
  return mark('map-self', label);
}

const PLACE_ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  work: '<rect x="3" y="7.5" width="18" height="12.5" rx="1.5"/><path d="M8.5 7.5V5a1.5 1.5 0 0 1 1.5-1.5h4A1.5 1.5 0 0 1 15.5 5v2.5M3 13h18"/>',
} as const;

export type PlaceKind = keyof typeof PLACE_ICONS | 'other';

/** A saved place, that opens its popup. Its point is the tip: anchor it by the bottom. */
export function placeMarker(kind: PlaceKind, name: string, selected: boolean): HTMLDivElement {
  const el = mark(`map-place${selected ? ' map-place--selected' : ''}`, name);
  el.setAttribute('role', 'button');
  const face = document.createElement('span');
  face.className = 'map-place-face';
  face.setAttribute('aria-hidden', 'true');
  if (kind === 'other') face.textContent = Array.from(name.trim())[0]?.toUpperCase() ?? '';
  else face.innerHTML = `<svg viewBox="0 0 24 24" focusable="false">${PLACE_ICONS[kind]}</svg>`;
  el.appendChild(face);
  return el;
}
