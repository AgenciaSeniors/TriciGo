// ============================================================
// The two bottom corners of a map: the Mapbox logo and the "i" with the credits
// (TG-8). Mapbox's terms want both in view.
//
// A map that is a box in a long page (the booking on a phone) goes under the edge
// of the window, and under what the page pins there: its button, the cookie
// notice. The corners stay over it while the page moves (map.css).
// ============================================================

import { coveredHeight, onCoveredChange } from '@/lib/coveredEdges';

/** A corner's control and the margin Mapbox leaves under it. */
const CORNER_PX = 34;

/** Mapbox leaves this over each group of buttons. */
const GROUP_MARGIN_PX = 10;

/**
 * The buttons are over the "i": the zoom, and "Centrar" once the rider moves the map. In a short strip, in
 * this order: "Centrar" goes beside the zoom, the "i" beside the logo, and what still does not fit is hidden,
 * the zoom first. Worked out from the sizes: where the corners are may still be moving.
 */
export function fitCorners(map: HTMLElement): void {
  const px = (el: HTMLElement | null, name: string) => parseFloat(el?.style.getPropertyValue(name) ?? '') || 0;
  const high = (selector: string) => map.querySelector<HTMLElement>(selector)?.offsetHeight ?? 0;
  const group = (selector: string) => { const height = high(selector); return height && height + GROUP_MARGIN_PX; };
  const frame = map.parentElement;
  const room = map.clientHeight - px(frame, '--map-covered-top') - Math.max(px(frame, '--map-covered-bottom'), px(map, '--map-past-view'));
  const zoom = group('.mapboxgl-ctrl-top-right .mapboxgl-ctrl-group:not(.map-recenter)');
  const recenter = group('.map-recenter');
  const beside = recenter > 0 && room < zoom + recenter;
  map.toggleAttribute('data-recenter-beside', beside);
  map.toggleAttribute('data-credits-by-logo', room < (beside ? zoom : zoom + recenter) + high('.mapboxgl-ctrl-bottom-right'));
  map.toggleAttribute('data-no-zoom', room < zoom);
  map.toggleAttribute('data-no-recenter', room < recenter);
}

/** Keeps the corners in the part of the map that shows. Returns how to stop. */
export function followView(map: HTMLElement): () => void {
  let frame = 0;
  const place = () => {
    frame = 0;
    const { bottom, height } = map.getBoundingClientRect();
    const past = bottom - (window.innerHeight - coveredHeight('bottom'));
    map.style.setProperty('--map-past-view', `${Math.round(Math.max(0, Math.min(past, height - CORNER_PX)))}px`);
    fitCorners(map);
  };
  const later = () => { frame ||= requestAnimationFrame(place); };
  place();
  // Capture: a map can also be in a box that scrolls.
  const scroll = { capture: true, passive: true };
  window.addEventListener('scroll', later, scroll);
  window.addEventListener('resize', later);
  const stopCovers = onCoveredChange(later);
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later);
  sizes?.observe(map);
  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('scroll', later, scroll);
    window.removeEventListener('resize', later);
    stopCovers();
    sizes?.disconnect();
  };
}
