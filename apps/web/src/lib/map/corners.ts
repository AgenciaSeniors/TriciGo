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

/**
 * The "i" is under the zoom buttons. In a strip with no room for both it goes beside the logo, and the
 * buttons stay while they fit. Worked out from the sizes: where the corners are may still be moving.
 */
export function fitCorners(map: HTMLElement): void {
  const px = (el: HTMLElement | null, name: string) => parseFloat(el?.style.getPropertyValue(name) ?? '') || 0;
  const high = (corner: string) => map.querySelector<HTMLElement>(`.mapboxgl-ctrl-${corner}`)?.offsetHeight ?? 0;
  const frame = map.parentElement;
  const room = map.clientHeight - px(frame, '--map-covered-top') - Math.max(px(frame, '--map-covered-bottom'), px(map, '--map-past-view'));
  const buttons = high('top-right');
  map.toggleAttribute('data-credits-by-logo', room < buttons + high('bottom-right'));
  map.toggleAttribute('data-no-buttons', room < buttons);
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
